import {AnnotationDraftSchema,type AnnotationDraft} from '../../shared/annotation-draft';
import {AnnotationFieldsSchema,type AnnotationApi,type AnnotationRecord,type SaveAnnotationRequest} from '../../shared/annotation-api';
import {SourceAnchorSchema} from '../../shared/evidence-api';
import type {WorkbenchUiSession} from '../workbench/WorkbenchUiSession';
import {LocalReadTimeout,withLocalReadDeadline} from '../async/local-read-deadline';
type State={items:readonly AnnotationRecord[];draft:AnnotationDraft|null;status:'loading'|'ready'|'draft'|'saving'|'error'|'conflict'|'read_only';busy:boolean;composing:boolean;message:string;current:AnnotationRecord|null};
const DISCARD_UNCONFIRMED='放弃草稿的写盘尚未确认，请在恢复提示中重试；不要关闭项目。';
const DISCARD_PENDING='正在确认放弃草稿的写盘；后续输入与已存批注保持。';
/** Workbench-owned. Unmounting the shelf never discards a draft or request. */
export class AnnotationSession{
 private state:State={items:[],draft:null,status:'loading',busy:false,composing:false,message:'',current:null};private listeners=new Set<()=>void>();private loading:Promise<void>|null=null;private running:Promise<boolean>|null=null;private owner:string|null=null;private listEpoch=0;
 private discardOperation=0;
 private listFailureMessage:string|null=null;
 private discardInFlight=0;
 private discardUnconfirmed=false;
 private discardRetry:Promise<boolean>|null=null;
 constructor(private api:AnnotationApi,private recovery:WorkbenchUiSession){}
 get=()=>this.state;subscribe=(f:()=>void)=>{this.listeners.add(f);return()=>{this.listeners.delete(f);};};private set(p:Partial<State>){this.state={...this.state,...p};for(const f of this.listeners)f();}
 start():Promise<void>{return this.loading??=(async()=>{await this.recovery.start();const ui=this.recovery.get();if(['read_only','error'].includes(ui.status)){this.set({status:'read_only',message:'批注恢复现场尚未完整读取，未用空白覆盖原稿。'});return;}const raw=ui.state.annotation_draft,draft=raw?AnnotationDraftSchema.parse(raw):null;this.set({draft});await this.refresh();if(draft&&this.state.status==='ready')this.set({status:'draft',message:draft.pendingRequest?'恢复了待确认批注，请重试原请求。':'恢复了未提交批注，可继续编辑。'});})();}
 async refresh(){
  if(this.state.busy)return;
  const epoch=++this.listEpoch;
  try{
   const result=await withLocalReadDeadline(()=>this.api.listAnnotations());
   if(epoch!==this.listEpoch)return;
   if(result.status==='ready'){
    const ownFailure=this.listFailureMessage!==null&&this.state.message===this.listFailureMessage;
    const preserveError=['conflict','error'].includes(this.state.status)&&!ownFailure;
    this.set({items:result.items,status:this.state.draft?(preserveError?this.state.status:'draft'):'ready',
      ...(ownFailure?{message:this.state.draft?'尚未提交；草稿在本机保留。':'批注列表已刷新。'}:{})});
    this.listFailureMessage=null;
   }else{this.listFailureMessage=null;this.set({status:result.status,message:result.message+'（'+result.code+'）'});}
  }catch(error){
   if(epoch!==this.listEpoch)return;
   const message=error instanceof LocalReadTimeout
    ?'批注列表读取超时，已有批注与原稿保持；请刷新重试。'
    :'批注列表尚未读取，已有批注与原稿保持；请重试。';
   this.listFailureMessage=message;this.set({status:'error',message});
  }
 }
 begin(anchor:unknown,kind:AnnotationDraft['kind']='comment'):boolean{if(this.owner||this.state.busy||this.state.draft||['loading','read_only'].includes(this.state.status))return false;const a=SourceAnchorSchema.safeParse(anchor);if(!a.success)return false;return this.replace({baseRevision:0,anchor:a.data,kind,color:'yellow',bodyText:'',tagText:'',pendingRequest:null});}
 edit(record:AnnotationRecord):boolean{if(this.owner||this.state.busy||this.state.draft||record.lifecycle!=='active'||['loading','read_only'].includes(this.state.status))return false;return this.replace({annotationId:record.id,baseRevision:record.revision,anchor:SourceAnchorSchema.parse(record.anchor),kind:record.kind,color:record.color,bodyText:record.body_text,tagText:record.tags.join('，'),pendingRequest:null});}
 private replace(draft:AnnotationDraft|null){if(!this.recovery.update({annotation_draft:draft})){this.set({status:'error',message:'批注草稿尚未进入保稿现场，请保留窗口并重试。'});return false;}this.set({draft,status:draft?'draft':'ready',current:null,message:draft?'尚未提交；草稿在本机保留。':'已清理批注草稿。'});return true;}
 update(p:Partial<Pick<AnnotationDraft,'kind'|'color'|'bodyText'|'tagText'>>){if(this.owner||this.state.busy||!this.state.draft||this.state.draft.pendingRequest||this.state.status==='read_only')return false;const origin=this.state.items.find(item=>item.id===this.state.draft?.annotationId)?.pdf_origin;if(origin&&(p.kind!==undefined&&p.kind!==origin.original_kind||p.color!==undefined&&p.color!==origin.original_color)){this.set({message:'原PDF标记的样式和颜色保持不变；可编辑本地评论、标签，或另外新建自己的批注。'});return false;}const draft=AnnotationDraftSchema.safeParse({...this.state.draft,...p});return draft.success&&this.replace(draft.data);}
 setComposing(composing:boolean){this.set({composing});}
 prepareLeave(allowStoredDraft=false){const ui=this.recovery.get();return !this.discardInFlight&&!this.discardUnconfirmed&&!this.discardRetry&&this.state.status!=='loading'&&!this.state.composing&&!this.state.busy&&(!this.state.draft||allowStoredDraft&&!ui.pending&&ui.status==='ready');}
 async prepareClose(){if(this.state.composing||this.state.busy)return false;await this.start();if(this.discardInFlight&&!await this.recovery.flush())return false;if(this.discardUnconfirmed&&!await this.retryDiscard())return false;if(!await this.recovery.retry())return false;return this.prepareLeave(true);}
 beginLeave(owner:string,allowStoredDraft=false){if(this.owner||!this.prepareLeave(allowStoredDraft))return false;this.owner=owner;this.set({});return true;}
 cancelLeave(owner:string){if(this.owner===owner){this.owner=null;this.set({});}}
 get leaving(){return Boolean(this.owner);}
 get discardNeedsRetry(){return this.discardUnconfirmed&&!this.discardInFlight;}
 get discardRetryBusy(){return Boolean(this.discardRetry);}
 async discard(expected?:AnnotationDraft){
  if(expected!==undefined&&this.state.draft!==expected)return false;
  if(this.owner||this.state.composing||this.state.busy||this.state.draft?.pendingRequest)return false;
  if(!this.replace(null))return false;
  const operation=++this.discardOperation;
  this.discardUnconfirmed=false;this.discardInFlight++;
  this.set({message:DISCARD_PENDING});
  let ok=false;
  try{ok=await this.recovery.flush();}catch{/* Keep the unconfirmed persistence state visible below. */}
  this.discardInFlight--;
  if(operation===this.discardOperation){
   this.discardUnconfirmed=!ok;
   if(!ok)this.set({status:'error',message:DISCARD_UNCONFIRMED});
   else if(this.state.message===DISCARD_PENDING)this.set({status:this.state.draft?'draft':'ready',message:this.state.draft?'当前批注草稿保持，尚未提交。':'已确认放弃这份未提交草稿，已存批注和原文保持。'});
   else this.set({});
  }else this.set({});
  return ok;
 }
 retryDiscard():Promise<boolean>{
  if(this.discardRetry)return this.discardRetry;
  if(!this.discardUnconfirmed||this.discardInFlight||this.owner||this.state.busy||this.state.composing)return Promise.resolve(false);
  const operation=this.discardOperation;
  this.discardRetry=Promise.resolve().then(async()=>{
   let ok=false;
   try{ok=await this.recovery.retry();}catch{/* Report the same unconfirmed operation below. */}
   if(operation===this.discardOperation){
    this.discardUnconfirmed=!ok;
    if(!ok)this.set({status:'error',message:DISCARD_UNCONFIRMED});
    else if(this.state.message===DISCARD_UNCONFIRMED)this.set({status:this.state.draft?'draft':'ready',message:this.state.draft?'放弃操作已确认，当前批注草稿保持，尚未提交。':'放弃操作已确认，已存批注和原文保持。'});
    else this.set({});
   }
   return ok;
  }).finally(()=>{this.discardRetry=null;this.set({});});
  this.set({});
  return this.discardRetry;
 }
 save():Promise<boolean>{if(this.running)return this.running;this.running=this.commit().finally(()=>{this.running=null;});return this.running;}
 private async commit(){await this.start();const draft=this.state.draft;if(!draft||this.owner||this.state.composing||this.state.status==='read_only')return false;
  const fields=AnnotationFieldsSchema.safeParse({kind:draft.kind,color:draft.color,bodyText:draft.bodyText,tags:draft.tagText.split(/[，,\n]/).map(s=>s.trim()).filter(Boolean)});
  if(!fields.success){this.set({status:'error',message:'评论需填写内容；标签用逗号分隔、不可重复，最多20个，每个最多50字。原稿保留。'});return false;}
  const request:SaveAnnotationRequest=draft.pendingRequest??{...(draft.annotationId?{annotationId:draft.annotationId}:{}),expectedRevision:draft.baseRevision,requestId:'annotation_'+crypto.randomUUID().replaceAll('-',''),anchor:structuredClone(draft.anchor),fields:fields.data};
  const pending={...draft,pendingRequest:request};if(!this.recovery.update({annotation_draft:pending}))return false;this.listEpoch++;this.set({draft:pending,busy:true,status:'saving',message:'正在保存批注…'});
  try{
   // The exact request reaches disk before a canonical commit. A lost ACK is
   // retried with the same ID, even after a new process loads this draft.
   if(!await this.recovery.retry()){this.set({status:'error',message:'批注原请求尚未确认写盘，未提交正文；请重试。'});return false;}
   const r=await this.api.saveAnnotation(structuredClone(request));
   if('record' in r){
    this.set({items:[...this.state.items.filter(v=>v.id!==r.record.id),r.record],message:r.record.revision>r.appliedRevision?'原请求已保存，列表显示后续最新修订；未覆盖后续改动。':'批注已保存。'});
    if(!this.recovery.update({annotation_draft:null})){this.set({status:'error',message:'正文已保存，草稿清理未确认，请重试原请求。'});return false;}
    this.set({draft:null,status:'ready'});if(!await this.recovery.flush()){this.set({status:'error',message:'批注已保存；恢复现场清理未确认，请重试界面保存。'});return false;}return true;
   }
   if(r.status==='conflict'){const local={...pending,pendingRequest:null};this.recovery.update({annotation_draft:local});this.set({draft:local,status:'conflict',current:r.current,message:r.message+' 请先复制本地稿，明确放弃或自行对照合并。'});await this.recovery.flush();return false;}
   this.set({status:r.status,message:r.message+'（'+r.code+'）'});return false;
  }catch{this.set({status:'error',message:'批注保存回执未确认。原稿和原请求保留，请重试，不要重新新建。'});return false;}
  finally{this.set({busy:false});}
 }
}

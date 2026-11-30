import type {EvidenceOutlineApi,EvidenceOutlineRequest} from '../../shared/evidence-outline-api';
import {OUTLINE_SOURCE_LIMIT} from '../../shared/evidence-outline-api';
import type {EvidenceRecord} from '../../shared/evidence-api';
import type {NoteRecord} from '../../shared/workspace-api';
import {isValidEntityId} from '../../shared/domain';
import {validateBody} from '../../domain/notes/NoteService';

type Snapshot={selected:EvidenceRecord[];pending:boolean;unconfirmed:boolean;leaving:boolean;message:string;savedNote:NoteRecord|null};
export const outlineEligible=(e:EvidenceRecord)=>e.entity_type==='evidence'&&e.lifecycle==='active'&&e.source_kind==='direct_excerpt'&&e.verification==='source_checked';
export class EvidenceOutlineSession {
 private request:EvidenceOutlineRequest|null=null;private owner:string|null=null;
 private state:Snapshot={selected:[],pending:false,unconfirmed:false,leaving:false,message:'',savedNote:null};
 private listeners=new Set<()=>void>();
 constructor(private readonly api:EvidenceOutlineApi){}
 subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn);};};getSnapshot=()=>this.state;
 private set(patch:Partial<Snapshot>){this.state={...this.state,...patch};for(const fn of this.listeners)fn();}
 prepareLeave(){return!this.state.pending&&!this.state.unconfirmed;}
 beginLeave(owner:string){if(this.owner||!this.prepareLeave())return false;this.owner=owner;this.set({leaving:true});return true;}
 cancelLeave(owner:string){if(this.owner!==owner)return;this.owner=null;this.set({leaving:false});}
 pendingRequestText=()=>this.request?JSON.stringify(this.request,null,2):'';
 /** Once canonical save is confirmed, postponing the view is safe and explicit. */
 keepSavedForLater(){if(this.state.pending||!this.state.savedNote)return false;this.request=null;this.set({selected:[],unconfirmed:false,message:'大纲已保留在笔记列表，可稍后再打开；没有重新创建。'});return true;}
 toggle(entry:EvidenceRecord){
  if(!this.prepareLeave()||this.state.leaving)return false;
  if(this.state.selected.some(e=>e.id===entry.id)){this.set({selected:this.state.selected.filter(e=>e.id!==entry.id),message:''});return true;}
  if(!outlineEligible(entry)){this.set({message:'这里只能整理已核对来源的原文摘录；未核验内容不能当作原文。'});return false;}
  if(this.state.selected.length>=OUTLINE_SOURCE_LIMIT){this.set({message:'每份大纲最多选择30条摘录，请分组整理。'});return false;}
  this.set({selected:[...this.state.selected,structuredClone(entry)],savedNote:null,message:''});return true;
 }
 move(id:string,delta:-1|1){if(!this.prepareLeave()||this.state.leaving)return;const rows=[...this.state.selected],i=rows.findIndex(e=>e.id===id),to=i+delta;if(i<0||to<0||to>=rows.length)return;[rows[i],rows[to]]=[rows[to],rows[i]];this.set({selected:rows});}
 clear(){if(this.prepareLeave()&&!this.state.leaving)this.set({selected:[],message:'',savedNote:null});}
 async create(available:readonly EvidenceRecord[],prepare:()=>Promise<boolean>,open:(note:NoteRecord)=>Promise<void>){
  if(!this.prepareLeave()||this.state.leaving||!this.state.selected.length)return false;
  const rows=this.state.selected;
  if(rows.some(e=>!available.some(now=>now.id===e.id&&outlineEligible(now)&&now.revision===e.revision&&JSON.stringify(now.anchor)===JSON.stringify(e.anchor)))){this.set({message:'所选来源已变化，请取消受影响的选择后重新勾选核对。'});return false;}
  this.set({pending:true,message:'正在核对来源与当前编辑…',savedNote:null});
  try{if(!await prepare()){this.set({message:'当前编辑或项目尚未就绪，未创建大纲；选择保留。'});return false;}}
  catch{this.set({message:'创建前检查未确认，未创建大纲；选择保留，请重试。'});return false;}
  finally{this.set({pending:false});}
  if(this.state.leaving)return false;
  this.request={requestId:'outline_'+crypto.randomUUID().replaceAll('-',''),title:'来源大纲 · '+rows.length+'条摘录',sources:rows.map(e=>({evidenceId:e.id,expectedEvidenceRevision:e.revision,paperVersionId:e.anchor.paper_version_id,assetSha256:e.anchor.asset_sha256}))};
  return this.execute(open);
 }
 async retry(open:(note:NoteRecord)=>Promise<void>){if(this.state.pending||this.state.leaving||!this.state.unconfirmed)return false;return this.execute(open);}
 private async execute(open:(note:NoteRecord)=>Promise<void>){
  const request=this.request;if(!request)return false;this.set({pending:true,message:this.state.savedNote?'正在重新打开已保存笔记…':'正在保存来源大纲…'});
  try{
   let saved=this.state.savedNote;
   if(!saved){
    const r=await this.api.createEvidenceOutline(structuredClone(request));
    if(r.status==='saved'||r.status==='already_saved'){
     const n=r.note;if(r.requestId!==request.requestId||!n||n.entity_type!=='note'||!isValidEntityId(n.id)||n.lifecycle!=='active'||!Number.isSafeInteger(n.revision)||n.revision<1||!validateBody(n.body).ok||r.status==='saved'&&(n.revision!==1||n.title!==request.title))throw Error('Outline acknowledgement mismatch');
     saved=structuredClone(n);this.set({savedNote:saved});
    }else if(r.status==='conflict'||r.status==='read_only'||r.status==='error'&&['OUTLINE_INVALID_REQUEST','OUTLINE_TEXT_LIMIT','OUTLINE_BODY_INVALID'].includes(r.code)){
     this.request=null;this.set({unconfirmed:false,message:r.message});return false;
    }else{this.set({unconfirmed:true,message:('message' in r&&r.message)||'保存回执未确认，请保留原请求重试。'});return false;}
   }
   try{await open(saved);}catch{this.set({unconfirmed:true,message:'大纲正文与出处已保存，但视图打开未确认。可重试打开，也可从笔记列表找到它；不会再建一份。'});return false;}
   this.request=null;this.set({selected:[],unconfirmed:false,message:'来源大纲已保存并打开，可修改小标题、写下理解，点击引用回看原文。'});return true;
  }catch{this.set({unconfirmed:true,message:'大纲回执未确认，原请求保留。请用原请求重试，避免重复创建。'});return false;}
  finally{this.set({pending:false});}
 }
}

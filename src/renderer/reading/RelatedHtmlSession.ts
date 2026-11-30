import{matchesReadingReturn}from'./reading-return-source';
import{HtmlMetadataSchema,type HtmlMetadata,type PaperHtmlApi}from'../../shared/html-artifact-api';import type{WorkspaceDocument}from'../../shared/workspace';
import{HtmlReadingReturnSchema,readingPosition,type ReadingPosition,type ReadingOrigin}from'../../shared/html-reading-return';import{readHtmlView}from'../artifacts/html-view';
export type{ReadingOrigin}from'../../shared/html-reading-return';
type State={phase:'idle'|'loading'|'ready'|'opening'|'error';items:HtmlMetadata[];message:string};
export interface RelatedHtmlHost{current:()=>WorkspaceDocument|null;prepare:(ids:string[])=>Promise<boolean>;open:(meta:HtmlMetadata)=>string|null;remember?:(id:string,origin:ReadingOrigin)=>boolean;flush:()=>Promise<void>;restore:(origin:ReadingOrigin)=>boolean|Promise<boolean>;validSource?:(origin:ReadingOrigin)=>boolean;notify:(message:string)=>void}
/** Same-paper navigation only. It stores return/view state, never another body. */
export class RelatedHtmlSession{
 private returning=false;
 private state:State={phase:'idle',items:[],message:''};private origin:ReadingOrigin|null=null;private epoch=0;private returns=new Map<string,ReadingOrigin>();private listeners=new Set<()=>void>();
 constructor(private api:Pick<PaperHtmlApi,'listPaperHtml'>,private host:RelatedHtmlHost){}
 get=()=>this.state;subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn);};};
 private set(p:Partial<State>){this.state={...this.state,...p};for(const fn of this.listeners)fn();}
 private matches(origin:ReadingOrigin){return matchesReadingReturn(this.host.current(),origin)&&(this.host.validSource?.(origin)??true);}
 async choose(input:{ownerId:string;sourceViewId:string;paperVersionId:string;assetSha256:string;readingPosition?:ReadingPosition;sourceNoteId?:string}){
  if(this.state.phase==='opening')return;const epoch=++this.epoch,doc=this.host.current(),owner=doc?.view_instances.find(v=>v.view_id===input.ownerId);this.origin=null;if(!doc||!owner||!owner.resource_refs.some(r=>(r.paper_version_id===input.paperVersionId||r.entity_type==='paper_version'&&r.entity_id===input.paperVersionId)&&(!r.asset_sha256||r.asset_sha256===input.assetSha256))){this.set({phase:'error',items:[],message:'来源阅读已变化或暂不可用，旧讲解列表已收起，原文和资料保留。'});return;}
  const mode=(owner.local_state as any).mode,parsed=HtmlReadingReturnSchema.safeParse({...input,version:1,ownerToolType:owner.tool_type,ownerToolVersion:owner.tool_version,ownerStateVersion:owner.state_version,workspaceId:doc.workspace_id,ownerRefs:JSON.stringify(owner.resource_refs),presentation:doc.presentation,focusViewId:doc.focus_view_id??null,viewport:{x:doc.viewport.x,y:doc.viewport.y,zoom:doc.viewport.zoom},readingPosition:input.readingPosition??readingPosition(doc.view_instances.find(v=>v.view_id===input.sourceViewId)?.local_state),...(typeof mode==='string'&&['original','skim','deep','canvas'].includes(mode)?{mode}:{})});if(!parsed.success){this.set({phase:'error',items:[],message:'来源阅读位置或身份未通过检查，未打开其他讲解。'});return;}const{version,...data}=parsed.data,origin=Object.freeze(data);this.origin=origin;this.set({phase:'loading',items:[],message:''});
  try{if(!await this.host.prepare([origin.ownerId]))throw Error('来源窗口还有未确认输入，请先保留草稿。');if(epoch!==this.epoch)return;if(!this.matches(origin))throw Error('来源窗口已变化，未打开其他论文的讲解。');const result=await this.api.listPaperHtml({paperVersionId:origin.paperVersionId,assetSha256:origin.assetSha256});if(epoch!==this.epoch)return;if(!this.matches(origin))throw Error('来源窗口已变化，未打开其他论文的讲解。');if(!('artifacts'in result))throw Error(result.message);const items=result.artifacts.flatMap(item=>{const p=HtmlMetadataSchema.safeParse(item);return p.success&&p.data.lifecycle==='active'&&p.data.paper_version_id===origin.paperVersionId&&p.data.asset_sha256===origin.assetSha256?[p.data]:[];});this.set({phase:'ready',items,message:items.length?'':'本篇尚无交互讲解。可由外部Agent制作后导入；当前阅读保持。'});
  }catch(e){if(epoch===this.epoch)this.set({phase:'error',message:(e as Error).message});}
 }

 // During opening, the only asynchronous pre-open stage is preparation.
 // Retiring its epoch stops the later view creation, not the underlying save.
 cancel(){this.epoch++;this.origin=null;this.set({phase:'idle',items:[],message:''});return true;}
 private openingNotice(message:string){try{this.host.notify(message);}catch{/* An unavailable notice sink cannot undo an existing view. */}}
 async open(id:string){
  const origin=this.origin,item=this.state.items.find(i=>i.id===id),epoch=this.epoch;
  if(!['ready','error'].includes(this.state.phase)||!origin||!item)return false;
  this.set({phase:'opening',message:''});let opened=false;
  try{
   if(!this.matches(origin)||!await this.host.prepare([origin.ownerId])||epoch!==this.epoch||!this.matches(origin))throw Error('来源阅读状态已变化或未确认，未切换讲解；可核对后重试。');
   const viewId=this.host.open(item);if(!viewId)throw Error('讲解窗口尚未打开，来源阅读保留；可再次选择本篇讲解重试。');
   opened=true;this.returns.set(viewId,origin);
   if(this.host.remember){
    let remembered=false;try{remembered=this.host.remember(viewId,origin);}catch{}
    if(!remembered)this.openingNotice('讲解已打开，但返回来源的关联尚未确认；请保留窗口核对布局保存，不要重复打开。');
   }
   this.origin=null;this.set({phase:'idle',items:[],message:''});
   try{await this.host.flush();}catch{this.openingNotice('讲解窗口已加入，但布局保存尚未确认。请保留窗口重试保存，不要重复打开。');}
   return true;
  }catch(e){
   if(opened){this.openingNotice('讲解窗口已加入，后续确认尚未完成；请保留窗口核对保存状态，不要重复打开。');return true;}
   if(epoch===this.epoch)this.set({phase:'error',message:e instanceof Error?e.message:'讲解尚未打开，来源阅读保留；请核对后重试。'});
   return false;
  }
 }

 private returnOrigin(id:string):ReadingOrigin|null{
  const view=this.host.current()?.view_instances.find(v=>v.view_id===id);if(!view)return null;
  const raw=(view.local_state as Record<string,unknown>).reading_return;let origin=this.returns.get(id)??null;
  if(raw!==undefined){const parsed=HtmlReadingReturnSchema.safeParse(raw);if(!parsed.success)return null;const{version,...saved}=parsed.data;origin=saved;}
  if(!origin)return null;
  const html=readHtmlView(view);if(html.status!=='ready'||html.request.paperVersionId!==origin.paperVersionId||html.request.assetSha256!==origin.assetSha256)return null;
  return origin;
 }
 canReturn(id:string){return this.returnOrigin(id)!==null;}
 async returnFrom(id:string){
  const notify=(message:string)=>{try{this.host.notify(message);}catch{/* A broken notice sink must not reject the return contract. */}};
  if(this.returning){notify('已有阅读返回正在确认，请保留当前讲解并等待结果。');return false;}
  this.returning=true;
  try{
   const origin=this.returnOrigin(id),signature=JSON.stringify(origin);
   if(!origin||!this.matches(origin)){notify('原阅读窗口或其绑定已经变化，讲解保留；未跳到另一份资料。');return false;}
   if(!await this.host.prepare([id,origin.ownerId])){notify('阅读位置或草稿尚未确认，暂未返回。');return false;}
   if(JSON.stringify(this.returnOrigin(id))!==signature||!this.matches(origin)){notify('来源阅读或讲解绑定已变化，未恢复旧位置；当前内容保留。');return false;}
   if(!await this.host.restore(origin)){notify('来源阅读返回尚未确认，讲解与原位置记录保留；请核对保存状态后重试。');return false;}
   return true;
  }catch{notify('来源阅读返回尚未确认，讲解与原位置记录保留；请核对来源和保存状态后重试。');return false;}
  finally{this.returning=false;}
 }
 observe(ids:readonly string[]){const alive=new Set(ids);for(const id of this.returns.keys())if(!alive.has(id))this.returns.delete(id);}
}

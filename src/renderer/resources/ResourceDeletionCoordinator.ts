import type {ResourceLifecycleApi,ResourceLifecycleConfirmation,ResourceLifecyclePreview,ResourceLifecycleResult} from '../../shared/resource-lifecycle-api';
import type {ReferenceResource,ResourceReferenceApi} from '../../shared/resource-reference-api';
import type {ToolViewInstance,WorkspaceDocument,ViewCommand} from '../../shared/workspace';
import type {DeletionRecoveryRecord} from '../../shared/deletion-recovery-api';
import {DeletionRecoverySession} from './DeletionRecoverySession';
type Preview=Extract<ResourceLifecyclePreview,{status:'preview'}>;
type Host={current:()=>WorkspaceDocument|null;close:(id:string,beforeRemove:(view:ToolViewInstance)=>Promise<boolean>)=>Promise<string>;command:(command:ViewCommand)=>boolean;flush:()=>Promise<void>;writable:()=>boolean;notify:(message:string)=>void};
const copy=<T,>(v:T):T=>structuredClone(v);
const scope=(p:Preview)=>[p.resource.id,...(p.relatedResources??[]).map(r=>r.id)];
const failure=(message:string)=>({status:'error' as const,code:'DELETION_RECOVERY_NOT_READY',message});
/** Coordinates the existing canvas and lifecycle CAS stores. The durable record
 * is written before removing a view or sending the user's confirmed request. */
export class ResourceDeletionCoordinator {
 private busy=false;
 constructor(private api:ResourceLifecycleApi&ResourceReferenceApi,readonly journal:DeletionRecoverySession,private host:Host){}
 prepareLeave(){return !this.busy&&this.journal.prepareLeave();}
 canPreparePreview(p:Preview){
  const r=this.record(p);return !!r&&p.targetLifecycle==='deleted'&&p.complete&&p.blockers.length>0&&p.blockers.every(b=>b.code==='RESOURCE_REFERENCED'&&b.use?.category==='view'&&r.views.some(v=>v.view_id===b.use!.ownerId))&&r.views.every(v=>['note','pdf','compare','image','html','web'].includes(v.tool_type));
 }
 async prepareForConfirmation(p:Preview):Promise<ResourceLifecyclePreview>{
  if(!this.canPreparePreview(p)||!await this.prepareDelete(p.resource))return failure('有窗口尚未确认保存，资料未回收。已关闭窗口的恢复记录保留。');
  const r=this.record(p),fresh=await this.api.previewResourceLifecycle({resourceId:p.resource.id,targetLifecycle:'deleted'});
  if(fresh.status!=='preview')return fresh;
  if(!r||fresh.resource.type!==r.resource_type||JSON.stringify(scope(fresh))!==JSON.stringify(r.resource_ids))return failure('保存后回收范围发生变化（例如笔记已成为用户修改内容）。资料未回收，请先恢复缺少的窗口，再重新检查新的影响范围。');
  if(fresh.resource.revision!==r.resource_revision&&!await this.journal.update(r.id,row=>({...row,resource_revision:fresh.resource.revision,title:fresh.resource.title.slice(0,300)||'未命名资料',updated_at:new Date().toISOString()})))return failure('已保存内容的版本发生变化，但恢复记录尚未确认；未提交回收。');
  return fresh;
 }
 private record(p:Preview){return this.journal.get().records.find(r=>r.resource_id===p.resource.id&&r.resource_revision===p.resource.revision&&['prepared','closed','pending'].includes(r.phase));}
 private async stage(p:Preview):Promise<DeletionRecoveryRecord|null>{
  if(!await this.journal.start()||this.journal.get().unconfirmed)return null;
  const doc=this.host.current();if(!doc||!this.host.writable())return null;const ids=scope(p),existing=this.record(p);
  if(existing?.pending_request||existing&&(existing.workspace_id!==doc.workspace_id||JSON.stringify(existing.resource_ids)!==JSON.stringify(ids)))return null;
  // The complete preview already contains the main process's whole reference
  // analysis for the batch. Do not reread/re-hash the entire vault once per item.
  const selected=new Set(ids),viewIds=new Set(p.blockers.filter(b=>b.code==='RESOURCE_REFERENCED'&&selected.has(b.resourceId)&&b.use?.category==='view').map(b=>b.use!.ownerId));
  for(const view of doc.view_instances)if(view.resource_refs.some(ref=>selected.has(ref.entity_id)))viewIds.add(view.view_id);
  if(this.host.current()?.workspace_id!==doc.workspace_id)return null;
  const latest=this.host.current()!,views=latest.view_instances.filter(v=>viewIds.has(v.view_id)),now=new Date().toISOString();
  if(existing){const merged=[...existing.views];for(const v of views){const index=merged.findIndex(s=>s.view_id===v.view_id);if(index<0)merged.push(copy(v));else if(!existing.closed_view_ids.includes(v.view_id))merged[index]=copy(v);}if(JSON.stringify(merged)===JSON.stringify(existing.views))return copy(existing);const next={...existing,views:merged,updated_at:now};return await this.journal.update(existing.id,()=>next)?next:null;}
  const record:DeletionRecoveryRecord={id:'deletion_'+crypto.randomUUID().replaceAll('-',''),resource_id:p.resource.id,resource_type:p.resource.type,resource_revision:p.resource.revision,title:p.resource.title.slice(0,300)||'未命名资料',workspace_id:doc.workspace_id,created_at:now,updated_at:now,phase:'prepared',resource_ids:ids,views:copy(views),closed_view_ids:[],resolved_view_ids:[],pending_request:null};
  return await this.journal.save([...this.journal.get().records,record])?record:null;
 }
 async preview(request:Parameters<ResourceLifecycleApi['previewResourceLifecycle']>[0]):Promise<ResourceLifecyclePreview>{
  if(this.busy)return failure('相关窗口正在保存与关闭，请稍后重新检查。');
  if(request.targetLifecycle==='deleted'){if(!this.host.writable())return failure('当前布局尚不可写，未关闭或回收资料。');try{await this.host.flush();}catch{return failure('当前窗口布局尚未确认保存，请先重试保存，再检查回收范围。');}}
  const p=await this.api.previewResourceLifecycle(request);if(p.status!=='preview'||p.targetLifecycle!=='deleted'||!p.complete)return p;
  if(this.busy)return failure('相关窗口正在保存与关闭，请稍后重新检查。');
  const record=await this.stage(p);if(!record)return failure(this.journal.get().message||'先处理先前的回收准备或待确认请求，再回收这份资料。');
  const fresh=await this.api.previewResourceLifecycle(request);if(fresh.status==='preview'&&(fresh.resource.revision!==record.resource_revision||JSON.stringify(scope(fresh))!==JSON.stringify(record.resource_ids)))return failure('准备期间资料范围发生变化，未关闭或回收新范围。请先恢复原窗口后重新检查。');
  return fresh;
 }
 async prepareDelete(resource:ReferenceResource){
  if(this.busy)return false;const p=await this.preview({resourceId:resource.id,targetLifecycle:'deleted'});if(p.status!=='preview'){this.host.notify(p.message);return false;}const record=this.record(p);if(!record)return false;this.busy=true;
  try{
   for(const saved of record.views){if(this.host.current()?.workspace_id!==record.workspace_id||!this.host.writable())throw Error('workspace');if(!this.host.current()?.view_instances.some(v=>v.view_id===saved.view_id))continue;
    const result=await this.host.close(saved.view_id,async view=>this.journal.update(record.id,r=>({...r,updated_at:new Date().toISOString(),views:r.views.map(v=>v.view_id===view.view_id?copy(view):v),closed_view_ids:[...new Set([...r.closed_view_ids,view.view_id])]})));
    if(!['closed','missing'].includes(result)){this.host.notify('有相关窗口尚未确认保存，原资料未回收；已关闭窗口可在“回收中断恢复”找回。');return false;}
   }
   await this.host.flush();return await this.journal.update(record.id,r=>({...r,phase:'closed',closed_view_ids:r.views.map(v=>v.view_id),updated_at:new Date().toISOString()}));
  }catch{this.host.notify('关闭窗口的布局尚未确认保存，资料未回收；恢复记录保留。');return false;}finally{this.busy=false;}
 }
 async beforeConfirm(p:Preview,request:ResourceLifecycleConfirmation){
  if(request.targetLifecycle!=='deleted')return true;const r=this.record(p),doc=this.host.current();if(this.busy||!r||!doc||!this.host.writable()||r.workspace_id!==doc.workspace_id||JSON.stringify(scope(p))!==JSON.stringify(r.resource_ids)||r.views.some(v=>doc.view_instances.some(open=>open.view_id===v.view_id)))return false;
  return this.journal.update(r.id,row=>({...row,phase:'pending',closed_view_ids:row.views.map(v=>v.view_id),pending_request:copy(request),updated_at:new Date().toISOString()}));
 }
 async settled(request:ResourceLifecycleConfirmation,applied:boolean){
  if(request.targetLifecycle!=='deleted')return;
  const r=this.journal.get().records.find(r=>r.pending_request?.requestId===request.requestId);if(r)await this.journal.update(r.id,row=>({...row,phase:applied?'applied':'not_applied',updated_at:new Date().toISOString()}));
 }
 canForgetRecord(id:string){
  const record=this.journal.getRecord(id),doc=this.host.current();if(!record||!doc||doc.workspace_id!==record.workspace_id||!this.host.writable()||this.busy||this.journal.get().unconfirmed)return false;
  if(record.phase==='restored')return true;
  if(record.phase!=='prepared'||record.closed_view_ids.length||record.pending_request)return false;
  return record.views.every(saved=>{const current=doc.view_instances.find(v=>v.view_id===saved.view_id);return current&&JSON.stringify([current.tool_type,current.tool_version,current.state_version,current.resource_refs])===JSON.stringify([saved.tool_type,saved.tool_version,saved.state_version,saved.resource_refs]);});
 }
 /** Explicit housekeeping, never automatic expiry. Pending, partially closed
  * and not-yet-restored snapshots cannot be discarded through this route. */
 async forgetRecord(id:string){
  if(!this.canForgetRecord(id))return false;this.busy=true;
  try{await this.host.flush();this.busy=false;if(!this.canForgetRecord(id))return false;this.busy=true;
   const done=await this.journal.save(this.journal.get().records.filter(r=>r.id!==id));if(done)this.host.notify('已清除此条窗口恢复记录；原件、正文、历史和当前窗口保留。');return done;
  }catch{this.host.notify('清理恢复记录尚未确认，原记录保留，请重试。');return false;}finally{this.busy=false;}
 }
 async restoreWindows(id:string){
  if(this.busy||!await this.journal.start())return false;const record=this.journal.getRecord(id),doc=this.host.current();if(!record||!doc||!this.host.writable()||doc.workspace_id!==record.workspace_id)return false;
  if(record.phase==='pending'){this.host.notify('请先使用原请求核对回收结果，再恢复窗口；不会自动继续删除。');return false;}
  this.busy=true;try{
   // Preflight the entire set before opening any view; never restore a window
   // whose resource is still in the trash or has changed type.
   const checked=new Map<string,Awaited<ReturnType<ResourceReferenceApi['inspectResourceUses']>>>();
   for(const saved of record.views)for(const ref of saved.resource_refs){let r=checked.get(ref.entity_id);if(!r){r=await this.api.inspectResourceUses({resourceId:ref.entity_id});checked.set(ref.entity_id,r);}if(r.status!=='ready'||r.resource.lifecycle==='deleted'||r.resource.type!==ref.entity_type){this.host.notify('相关资料仍在回收站或不可用，请先还原资料，再恢复这些窗口。');return false;}}
   for(const saved of record.views){const current=this.host.current();if(!current||current.workspace_id!==record.workspace_id||!this.host.writable())return false;
    // A surviving/new view with the same ID belongs to the user now. Preserve
    // it byte-for-byte instead of replacing its more recent reading position.
    if(!current.view_instances.some(v=>v.view_id===saved.view_id)&&!this.host.command({type:'OpenResourceView',view:copy(saved)}))return false;
    await this.host.flush();
   }
   const done=await this.journal.update(id,r=>({...r,phase:'restored',closed_view_ids:r.views.map(v=>v.view_id),resolved_view_ids:r.views.map(v=>v.view_id),updated_at:new Date().toISOString()}));if(done)this.host.notify('已找回缺少的窗口，保留当前已有窗口和阅读位置。');return done;
  }catch{this.host.notify('窗口恢复尚未全部保存，记录继续保留；再次恢复会跳过已有窗口。');return false;}finally{this.busy=false;}
 }
}

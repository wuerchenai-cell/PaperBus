import{ResourceLifecycleSession}from'./ResourceLifecycleSession';
import type{ResourceLifecycleApi,ResourceLifecycleConfirmation,ResourceLifecyclePreview}from'../../shared/resource-lifecycle-api';
type Preview=Extract<ResourceLifecyclePreview,{status:'preview'}>;
type Entry={id:string;type:string;target:'active'|'archived';revision:number;members:Array<[string,number]>;at:number};
/** A session-scoped inverse for a confirmed recycle, never for permanent deletion.
 * Re-check exact revisions and scope; the existing session owns CAS and lost ACKs. */
export class ResourceUndo{
 private entry:Entry|null=null;private pending:ResourceLifecycleSession|null=null;private busy=false;private listeners=new Set<()=>void>();private snapshot={available:false,at:0,message:''};
 constructor(private api:ResourceLifecycleApi,private makeSession=(api:ResourceLifecycleApi)=>new ResourceLifecycleSession(api)){}
 get=()=>this.snapshot;subscribe=(f:()=>void)=>{this.listeners.add(f);return()=>{this.listeners.delete(f);};};
 get resourceId(){return this.entry?.id??null;}
 private publish(message=''){this.snapshot={available:!!this.entry,at:this.entry?.at??0,message};for(const f of this.listeners)f();}
 remember(p:Preview|null,r:ResourceLifecycleConfirmation,applied:boolean){if(!applied||!p||r.targetLifecycle!=='deleted'||p.resource.lifecycle==='deleted')return;this.entry={id:r.resourceId,type:p.resource.type,target:p.resource.lifecycle,revision:r.expectedResourceRevision+1,members:(r.relatedResources??[]).map(x=>[x.id,x.revision+1]),at:Date.now()};this.pending=null;this.publish('资料已移入回收站，可撤销回收。');}
 async undo(){if(this.busy||!this.entry)return false;this.busy=true;const entry=this.entry;try{
  if(this.pending?.getSnapshot().phase==='uncertain'){await this.pending.retry();}
  else{this.pending=this.makeSession(this.api);await this.pending.preview(entry.id,entry.target);const checked=this.pending.getSnapshot(),p=checked.preview;
   if(checked.phase==='error'){
    this.pending=null;
    this.publish(checked.message||'还原检查尚未完成，尚未提交还原。请重试检查。');
    return false;
   }
   const members=(xs:Array<[string,number]>)=>JSON.stringify([...xs].sort((a,b)=>a[0].localeCompare(b[0])));
   if(!p||p.resource.id!==entry.id||p.resource.type!==entry.type||p.resource.lifecycle!=='deleted'||p.resource.revision!==entry.revision||members((p.relatedResources??[]).map(x=>[x.id,x.revision]))!==members(entry.members)||!this.pending.canConfirm()){this.pending=null;this.publish('资料或回收范围已变化，请在回收站核对后还原。');return false;}
   await this.pending.confirm();
  }
  const state=this.pending!.getSnapshot();if(state.phase!=='done'){this.publish(state.message||'恢复尚未确认，请保留原请求后重试。');return false;}if(this.entry!==entry)return false;this.entry=null;this.pending=null;this.publish('已撤销回收，原件与已有正文保留。');return true;
 }catch{this.publish('恢复尚未确认，原回收记录保留，请重试核对。');return false;}finally{this.busy=false;}}
}

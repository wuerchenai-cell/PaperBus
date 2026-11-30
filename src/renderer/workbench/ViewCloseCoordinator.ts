import type{ToolViewInstance,ViewCommand,WorkspaceDocument}from'../../shared/workspace';import{readHtmlView}from'../artifacts/html-view';
export interface HtmlSavedPositionOffer{viewId:string;token:string}
type Offer=HtmlSavedPositionOffer&{identity:string};
const identity=(doc:WorkspaceDocument,view:ToolViewInstance)=>JSON.stringify([doc.workspace_id,view.tool_type,view.tool_version,view.state_version,view.resource_refs]);
export class ViewCloseCoordinator{
 private busy=new Set<string>();private offers=new Map<string,Offer>();
 constructor(private host:{current:()=>WorkspaceDocument|null;prepare:(view:ToolViewInstance)=>Promise<boolean>;remove:(command:ViewCommand)=>boolean}){}
 private blocked(id:string,expected:string){const doc=this.host.current(),view=doc?.view_instances.find(v=>v.view_id===id);if(doc&&view&&identity(doc,view)===expected&&readHtmlView(view).status==='ready')this.offers.set(id,{viewId:id,identity:expected,token:'close_'+crypto.randomUUID().replaceAll('-','')});return'blocked' as const;}
 savedPositionOffer(id:string):HtmlSavedPositionOffer|null{const offer=this.offers.get(id),doc=this.host.current(),view=doc?.view_instances.find(v=>v.view_id===id);return offer&&doc&&view&&identity(doc,view)===offer.identity&&readHtmlView(view).status==='ready'?{viewId:id,token:offer.token}:null;}
 /** Explicit UI choice for immutable HTML only. It never bypasses note/map drafts. */
 closeUsingSavedPosition(offer:HtmlSavedPositionOffer):boolean{const known=this.offers.get(offer.viewId),valid=this.savedPositionOffer(offer.viewId);if(this.busy.has(offer.viewId)||!known||!valid||valid.token!==offer.token)return false;try{if(!this.host.remove({type:'RemoveView',view_id:offer.viewId}))return false;this.offers.delete(offer.viewId);return true;}catch{return false;}}
 async close(id:string,beforeRemove?:(view:ToolViewInstance)=>Promise<boolean>):Promise<'closed'|'blocked'|'missing'|'busy'|'changed'>{
  if(this.busy.has(id))return'busy';const doc=this.host.current(),view=doc?.view_instances.find(v=>v.view_id===id);if(!doc||!view)return'missing';this.busy.add(id);this.offers.delete(id);const expected=identity(doc,view);
  try{if(!await this.host.prepare(view))return this.blocked(id,expected);const current=this.host.current(),latest=current?.view_instances.find(v=>v.view_id===id);if(!current||!latest)return'missing';if(identity(current,latest)!==expected)return'changed';
   if(beforeRemove){const snapshot=JSON.stringify(latest);if(!await beforeRemove(structuredClone(latest)))return this.blocked(id,expected);const after=this.host.current(),again=after?.view_instances.find(v=>v.view_id===id);if(!after||after.workspace_id!==current.workspace_id||!again||JSON.stringify(again)!==snapshot)return'changed';}
   if(!this.host.remove({type:'RemoveView',view_id:id}))return this.blocked(id,expected);return'closed';}catch{return this.blocked(id,expected);}finally{this.busy.delete(id);}
 }
}

import type{ToolViewInstance}from'../../shared/workspace';
import{readComputeFormDraft}from'../../shared/compute-form-draft';
import{readProposalViewDraft}from'../../shared/proposal-view-draft';
import{readExperimentFormDraft}from'../../shared/experiment-form-draft';
export interface PersistedToolLeaveHandle{ready:()=>boolean;prepare:()=>Promise<boolean>}
/** Live handles own only their exact view. A stale unmount cannot unregister a
 * replacement. Inactive tools are checked against their saved bounded draft. */
export class ToolLeaveRegistry{
 private handles=new Map<string,PersistedToolLeaveHandle>();
 register(viewId:string,handle:PersistedToolLeaveHandle){if(!viewId)throw Error('View identity required');this.handles.set(viewId,handle);return()=>{if(this.handles.get(viewId)===handle)this.handles.delete(viewId);};}
 ready(){return[...this.handles.values()].every(h=>{try{return h.ready();}catch{return false;}});}
 async prepare(view:ToolViewInstance){
  const handle=this.handles.get(view.view_id);
  if(handle){try{return await handle.prepare()&&this.handles.get(view.view_id)===handle&&handle.ready();}catch{return false;}}
  const local=view.local_state as Record<string,unknown>;
  if(view.tool_type==='compute'){const draft=readComputeFormDraft(local.form_draft);return draft.status==='empty'||draft.status==='ready'&&!draft.draft.pending;}
  if(view.tool_type==='proposal')return readProposalViewDraft(local.review_draft).status!=='unavailable';
  if(view.tool_type==='experiment'){const draft=readExperimentFormDraft(local.form_draft);return draft.status==='empty'||draft.status==='ready'&&!draft.draft.pending;}
  return false;
 }
}

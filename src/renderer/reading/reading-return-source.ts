import type{WorkspaceDocument}from'../../shared/workspace';import type{ReadingOrigin}from'../../shared/html-reading-return';import{readingOwner}from'./reading-bindings';import{compareNoteOwner}from'../compare/note-bindings';
/** A reused embedded view ID is insufficient: its exact note and paper binding
 * must still belong to the original owner. No new source is guessed. */
export function matchesReadingReturn(doc:WorkspaceDocument|null,origin:ReadingOrigin):boolean{
 if(!doc||doc.workspace_id!==origin.workspaceId)return false;const owner=doc.view_instances.find(v=>v.view_id===origin.ownerId);
 if(!owner||owner.tool_type!==origin.ownerToolType||owner.tool_version!==origin.ownerToolVersion||owner.state_version!==origin.ownerStateVersion||JSON.stringify(owner.resource_refs)!==origin.ownerRefs)return false;
 if(origin.sourceViewId===origin.ownerId)return !origin.sourceNoteId||owner.resource_refs.some(r=>r.entity_type==='note'&&r.entity_id===origin.sourceNoteId);
 const reading=readingOwner(doc.view_instances,origin.sourceViewId);if(reading)return reading.owner.view_id===origin.ownerId&&reading.binding.note_id===origin.sourceNoteId&&reading.binding.paper_version_id===origin.paperVersionId&&reading.binding.asset_sha256===origin.assetSha256;
 const compare=compareNoteOwner(doc.view_instances,origin.sourceViewId),binding=compare?.binding as Record<string,unknown>|undefined;
 return !!compare&&compare.owner.view_id===origin.ownerId&&binding?.note_id===origin.sourceNoteId&&binding?.paper_version_id===origin.paperVersionId&&binding?.asset_sha256===origin.assetSha256;
}

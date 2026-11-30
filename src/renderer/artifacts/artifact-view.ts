import{PaperArtifactSchema,type PaperArtifactRecord}from'../../shared/paper-artifact-api';import type{NoteRecord}from'../../shared/workspace-api';import{ToolViewInstanceSchema}from'../../shared/workspace';import{createCanvasTool}from'../workbench/placement';
export function artifactNoteView(raw:PaperArtifactRecord,note:NoteRecord,point:{x:number;y:number}){
 const artifact=PaperArtifactSchema.parse(raw);if(artifact.lifecycle!=='active'||note.lifecycle!=='active'||note.note_scope!=='paper'||note.id!==artifact.note_id||note.paper_version_id!==artifact.paper_version_id)throw Error('ARTIFACT_NOTE_MISMATCH');
 const first={entity_id:note.id,entity_type:'note',binding:'live' as const,revision:note.revision,paper_version_id:artifact.paper_version_id,asset_sha256:artifact.asset_sha256},second={entity_id:artifact.id,entity_type:'paper_artifact',binding:'live' as const,revision:artifact.revision,paper_version_id:artifact.paper_version_id,asset_sha256:artifact.asset_sha256};
 return ToolViewInstanceSchema.parse({...createCanvasTool('note',point,first),resource_refs:[first,second]});
}

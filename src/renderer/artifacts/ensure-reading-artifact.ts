import{PaperArtifactSchema,type PaperArtifactApi,type PaperArtifactRecord,type ArtifactSource,type PaperArtifactList}from'../../shared/paper-artifact-api';import type{NoteRecord}from'../../shared/workspace-api';
function writable(catalog:PaperArtifactList){if(!('artifacts'in catalog)||catalog.status!=='ready'||catalog.unavailable.some(x=>['UNSUPPORTED_ARTIFACT_VERSION','INVALID_ARTIFACT_RECORD'].includes(x.reason)))throw Error('ARTIFACT_CATALOG_READ_ONLY');return catalog;}
/** Validate the resource catalog before the caller creates any canonical note. */
export async function ensureReadingArtifact(api:PaperArtifactApi,{source,kind,requestId,getNote,isCurrent}:{source:ArtifactSource;kind:PaperArtifactRecord['artifact_kind'];requestId:string;getNote:()=>Promise<NoteRecord|null>;isCurrent?:()=>boolean}){
 const current=()=>{if(isCurrent&&!isCurrent())throw Error('READING_SOURCE_CHANGED');};
 current();const initial=await api.listPaperArtifacts(source);current();writable(initial);
 const note=await getNote();current();if(!note||note.lifecycle!=='active'||note.note_scope!=='paper'||note.paper_version_id!==source.paperVersionId)throw Error('READING_NOTE_MISMATCH');
 // Creating a note changes the canonical commit. Read that revision instead
 // of retrying a stale catalog request with a changed CAS baseline.
 const listed=await api.listPaperArtifacts(source);current();const catalog=writable(listed);
 const result=await api.registerPaperArtifact({...source,kind,noteId:note.id,expectedRevision:catalog.revision,requestId});current();if(!('artifact'in result))throw Error('ARTIFACT_REGISTRATION_NOT_CONFIRMED');const artifact=PaperArtifactSchema.parse(result.artifact);
 if(artifact.lifecycle!=='active'||artifact.artifact_kind!==kind||artifact.note_id!==note.id||artifact.paper_version_id!==source.paperVersionId||artifact.asset_sha256!==source.assetSha256)throw Error('READING_ARTIFACT_MISMATCH');return{note,artifact};
}

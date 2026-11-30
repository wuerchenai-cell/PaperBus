import{assertPaperHtmlLinks}from'./PaperHtmlStore';
import{assertPaperMapLinks}from'./PaperMapStore';
import{PaperArtifactSchema}from'../../shared/paper-artifact-api';
/** Validate each committed snapshot, including history, before package export/restore. */
export function assertPaperArtifactLinks(entities:ReadonlyMap<string,Record<string,any>>):void{
 assertPaperMapLinks(entities);assertPaperHtmlLinks(entities);
 for(const entity of entities.values()){
  if(entity.entity_type!=='paper_artifact')continue;const artifact=PaperArtifactSchema.parse(entity),version=entities.get(artifact.paper_version_id),asset=version&&entities.get(version.asset_id),note=entities.get(artifact.note_id);
  if(!version||version.entity_type!=='paper_version'||!asset||asset.entity_type!=='asset'||asset.sha256!==artifact.asset_sha256||!note||note.entity_type!=='note'||note.note_scope!=='paper'||note.paper_version_id!==artifact.paper_version_id)throw Error('PACKAGE_ARTIFACT_REFERENCE_MISMATCH');
 }
}

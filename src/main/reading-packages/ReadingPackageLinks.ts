import {ReadingCatalogSchema,type ReadingPackageCatalogRecord} from '../../shared/reading-package-api';
import {assertJson} from '../../shared/workspace';
import type {Entity} from '../store/VaultStore';
function linkError():never{throw Object.assign(Error('package target does not match its declared role and source'),{code:'PACKAGE_RESOURCE_MISMATCH'});}
export function parseCatalogRecord(raw:unknown):ReadingPackageCatalogRecord{assertJson(raw);return ReadingCatalogSchema.parse(raw);}
export function assertCatalogLinks(p:ReadingPackageCatalogRecord,entities:Record<string,Entity>):void{
 if(p.lifecycle==='deleted')return;
 // A catalog retains stable identities for recycled members. Availability is a
 // library projection, not a reason to invalidate an otherwise intact package.
 for(const id of p.paper_version_ids){const v=entities[id];if(!v||v.entity_type!=='paper_version')linkError();}
 for(const item of p.items){
  if(!item.resource_ref)continue;
  const r=item.resource_ref,target=entities[r.entity_id];
  if(!target||target.entity_type!==r.entity_type||target.revision<r.revision)linkError();
  if(item.role==='original'&&(target.id!==item.paper_version_ids[0]||target.entity_type!=='paper_version'))linkError();
  if(['skim','deep'].includes(item.role)){
   const note=entities[target.note_id];
   if(target.artifact_kind!==item.role||target.paper_version_id!==item.paper_version_ids[0]||!note||note.entity_type!=='note'||note.note_scope!=='paper'||note.paper_version_id!==target.paper_version_id)linkError();
  }
  if(item.role==='interactive_html'&&target.paper_version_id!==item.paper_version_ids[0])linkError();
  if(item.role==='map'&&(!item.paper_version_ids.includes(target.paper_version_id)||(target.graph?.version===3&&(target.paper_bindings.length!==item.paper_version_ids.length||target.paper_bindings.some((p:any)=>!item.paper_version_ids.includes(p.paper_version_id)||entities[p.paper_version_id]?.asset_id===undefined||entities[entities[p.paper_version_id].asset_id]?.sha256!==p.asset_sha256)))))linkError();
  if(item.role==='comparison'&&target.note_scope!=='standalone')linkError();
  if(['skim','deep','map','interactive_html'].includes(item.role)){
   const version=entities[target.paper_version_id],asset=version&&entities[version.asset_id];
   if(!asset||target.asset_sha256!==asset.sha256)linkError();
  }
 }
}
/** Shared by the single writer and research-package validation. */
export function assertReadingPackageLinks(entities:Record<string,Entity>):void{
 for(const raw of Object.values(entities))if(raw.entity_type==='reading_package')assertCatalogLinks(parseCatalogRecord(raw),entities);
}

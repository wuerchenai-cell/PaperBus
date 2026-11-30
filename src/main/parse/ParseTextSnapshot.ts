/** Full, bounded parser output belongs to its immutable parse revision, not a second cache store. */
import {digest,encode,StoreError} from '../store/storage-io';
import type {Entity} from '../store/VaultStore';
export const PARSE_TEXT_SNAPSHOT_MAX_BYTES=4*1024*1024;
export const PARSE_RESULT_MAX_BYTES=6*1024*1024;
export interface ParseTextSnapshot{version:1;page_texts:string[]}
export function makeParseTextSnapshot(pageCount:number,texts:string[]):ParseTextSnapshot{
 if(!Number.isSafeInteger(pageCount)||pageCount<1||pageCount>100000||!Array.isArray(texts)||texts.length!==pageCount||texts.some(t=>typeof t!=='string'))throw new StoreError('PARSE_TEXT_SNAPSHOT_INVALID');
 const snapshot:ParseTextSnapshot={version:1,page_texts:[...texts]};
 if(texts.some(t=>t.length>200000)||Buffer.byteLength(encode(snapshot))>PARSE_TEXT_SNAPSHOT_MAX_BYTES)throw new StoreError('PARSE_TEXT_SNAPSHOT_LIMIT');
 return snapshot;
}
export function assertParseTextSnapshot(entity:Entity):void{
 if(entity.entity_type!=='parse_revision'||entity.text_snapshot===undefined)return; // Legacy revisions are not rewritten.
 const s=entity.text_snapshot;
 if(!s||typeof s!=='object'||Array.isArray(s)||Object.keys(s).sort().join(',')!=='page_texts,version'||s.version!==1||entity.parse_status!=='parsed'||entity.revision!==1)throw new StoreError('PARSE_TEXT_SNAPSHOT_INVALID');
 const valid=makeParseTextSnapshot(entity.page_count,s.page_texts);
 if(!Array.isArray(entity.page_text_sha256)||entity.page_text_sha256.length!==valid.page_texts.length||valid.page_texts.some((t,i)=>digest(t)!==entity.page_text_sha256[i]))throw new StoreError('PARSE_TEXT_SNAPSHOT_INVALID');
 if(Buffer.byteLength(encode(entity))>PARSE_RESULT_MAX_BYTES)throw new StoreError('PARSE_TEXT_SNAPSHOT_LIMIT');
}
/** Internal text hashes cannot establish source identity by themselves. */
export function assertParseRevisionLinks(entities:Record<string,Entity>):void{
 for(const parse of Object.values(entities)){
  if(parse.entity_type!=='parse_revision')continue;
  const version=entities[parse.paper_version_id],paper=entities[parse.paper_id],asset=version&&entities[version.asset_id];
  if(version?.entity_type!=='paper_version'||paper?.entity_type!=='paper'||asset?.entity_type!=='asset'||version.paper_id!==paper.id||asset.sha256!==parse.asset_sha256)throw new StoreError('PARSE_SOURCE_MISMATCH');
  if(parse.parent_parse_id!==null){const parent=entities[parse.parent_parse_id];if(parent?.entity_type!=='parse_revision'||parent.id===parse.id||parent.paper_version_id!==parse.paper_version_id||parent.paper_id!==parse.paper_id||parent.asset_sha256!==parse.asset_sha256)throw new StoreError('PARSE_SOURCE_MISMATCH');}
  assertParseTextSnapshot(parse);
 }
 for(const review of Object.values(entities)){
  if(review.entity_type!=='parse_pending_review')continue;
  if(entities[review.paper_version_id]?.entity_type!=='paper_version')throw new StoreError('PARSE_SOURCE_MISMATCH');
  if(review.trigger_parse_id!==null&&entities[review.trigger_parse_id]?.entity_type!=='parse_revision')throw new StoreError('PARSE_SOURCE_MISMATCH');
  if(entities[review.artifact_id]?.entity_type!==review.artifact_type)throw new StoreError('PARSE_SOURCE_MISMATCH');
  const ref=review.comparison_ref;
  if(ref){
   if(entities[ref.matrix_id]?.entity_type!=='comparison_matrix'||entities[ref.goal_id]?.entity_type!=='goal'||entities[ref.membership_id]?.entity_type!=='membership')throw new StoreError('PARSE_SOURCE_MISMATCH');
   if(ref.paper_version_id!==review.paper_version_id)throw new StoreError('PARSE_SOURCE_MISMATCH');
   // 关系校验只看创建时绑定的不变关系（ID 指向关系不会因矩阵后续编辑改变）；
   // dimension_ids 指向矩阵内嵌对象，会随矩阵编辑增删，故不参与当前关系校验，历史记录不因此失效。
   if(review.artifact_type==='comparison_matrix'&&ref.matrix_id!==review.artifact_id)throw new StoreError('PARSE_SOURCE_MISMATCH');
   const matrix=entities[ref.matrix_id],membership=entities[ref.membership_id];
   if(matrix.goal_id!==ref.goal_id||membership.goal_id!==ref.goal_id)throw new StoreError('PARSE_SOURCE_MISMATCH');
   if(membership.paper_version_id&&membership.paper_version_id!==ref.paper_version_id)throw new StoreError('PARSE_SOURCE_MISMATCH');
   if(ref.parse_revision_id!==null){
    const linked=entities[ref.parse_revision_id];
    if(linked?.entity_type!=='parse_revision'||linked.paper_version_id!==ref.paper_version_id)throw new StoreError('PARSE_SOURCE_MISMATCH');
    if(review.trigger_parse_id!==null&&ref.parse_revision_id!==review.trigger_parse_id)throw new StoreError('PARSE_SOURCE_MISMATCH');
   }
   for(const id of ref.evidence_ids){const ev=entities[id];if(ev?.entity_type!=='evidence'||ev.anchor?.paper_version_id!==ref.paper_version_id)throw new StoreError('PARSE_SOURCE_MISMATCH');}
  }
 }
}

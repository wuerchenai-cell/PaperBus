import{digest,encode}from'../store/storage-io';import{entityValidator}from'../store/EntityValidator';import schema from'../../shared/schemas/entities.schema.json';import{SourceAnchorSchema}from'../../shared/evidence-api';import{GenerateEvidenceMapSchema}from'../../shared/evidence-map-generation-api';import type{PaperMapRecord}from'../../shared/map-artifact-api';import{generatedEvidenceGraph}from'./map-generation-layout';
const valid=entityValidator(schema);
export function assertGenerationEvidence(e:any,paper:any,asset:any){if(!valid(e)||e.entity_type!=='evidence'||e.lifecycle!=='active'||e.source_kind!=='direct_excerpt'||!['source_checked','unreviewed'].includes(e.verification)||!SourceAnchorSchema.safeParse(e.anchor).success||e.anchor.paper_version_id!==paper?.id||e.anchor.asset_sha256!==asset?.sha256||!paper||paper.entity_type!=='paper_version'||paper.lifecycle!=='active'||!asset||asset.entity_type!=='asset'||asset.lifecycle!=='active'||!Number.isSafeInteger(paper.page_count)||e.anchor.page_index>=paper.page_count)throw Error('MAP_GENERATION_EVIDENCE_MISMATCH');}
type Read=(name:string)=>Promise<Buffer|undefined>;
async function assertNeverGenerated(map:PaperMapRecord,startId:string,read:Read){
 if(map.id.startsWith('pmg_')||map.id.startsWith('pmai_'))throw Error('MAP_GENERATION_PROVENANCE_MISSING');
 let id:string|null=startId,upper=Number.MAX_SAFE_INTEGER;const seen=new Set<string>();
 while(id){
  if(!/^c_[a-f0-9]{32}$/.test(id)||seen.has(id)||seen.size>=8192)throw Error('MAP_GENERATION_HISTORY_INVALID');seen.add(id);
  const bytes=await read('commits/'+id+'.json');if(!bytes)throw Error('MAP_GENERATION_HISTORY_MISSING');const c=JSON.parse(bytes.toString('utf8'));
  if(c.id!==id||c.format!==1||!Number.isSafeInteger(c.revision)||c.revision<1||c.revision>=upper||!c.objects)throw Error('MAP_GENERATION_HISTORY_INVALID');upper=c.revision;
  const ref=c.objects[map.id];if(ref){
   if(!/^[a-f0-9]{64}$/.test(ref.sha256)||ref.path!==`objects/${map.id}/r${ref.revision}-${ref.sha256}.json`)throw Error('MAP_GENERATION_HISTORY_SOURCE_MISMATCH');
   const data=await read(ref.path);if(!data||data.length!==ref.bytes||digest(data)!==ref.sha256)throw Error('MAP_GENERATION_HISTORY_SOURCE_MISMATCH');const old=JSON.parse(data.toString('utf8'));
   if(old.id!==map.id||old.revision!==ref.revision||old.generated_from)throw Error('MAP_GENERATION_HISTORY_SOURCE_MISMATCH');
   if(old.revision===1)return;
  }
  id=c.parent_id;
 }
 throw Error('MAP_GENERATION_HISTORY_SOURCE_MISMATCH');
}
export async function assertGeneratedMapHistory(map:PaperMapRecord,startId:string,read:Read){const from=map.generated_from;if(!from){await assertNeverGenerated(map,startId,read);return;}if(map.id!=='pmg_'+digest(map.creation_request_id).slice(0,32))throw Error('MAP_GENERATION_IDENTITY_MISMATCH');const request=GenerateEvidenceMapSchema.parse({paperVersionId:map.paper_version_id,assetSha256:map.asset_sha256,evidenceIds:from.evidence.map(e=>e.id),expectedRevision:from.source_store_revision,requestId:map.creation_request_id,confirmed:true}),initialGraph=generatedEvidenceGraph(map.creation_request_id,request.evidenceIds);
 if(digest(encode(request))!==from.request_sha256||digest(encode(initialGraph))!==from.initial_graph_sha256||map.registration_fingerprint!==digest(encode({requestSha:from.request_sha256,graphSha:from.initial_graph_sha256})))throw Error('MAP_GENERATION_PROVENANCE_MISMATCH');
 let id:string|null=startId,upper=Number.MAX_SAFE_INTEGER,foundCreation=false;const seen=new Set<string>();while(id){if(!/^c_[a-f0-9]{32}$/.test(id)||seen.has(id)||seen.size>=8192)throw Error('MAP_GENERATION_HISTORY_INVALID');seen.add(id);const raw=await read('commits/'+id+'.json');if(!raw)throw Error('MAP_GENERATION_HISTORY_MISSING');const c=JSON.parse(raw.toString('utf8'));if(c.id!==id||c.format!==1||!Number.isSafeInteger(c.revision)||c.revision<1||c.revision>=upper||!c.objects)throw Error('MAP_GENERATION_HISTORY_INVALID');upper=c.revision;
  async function entity(entityId:string){const ref=c.objects[entityId];if(!ref||!/^[A-Za-z][A-Za-z0-9_-]{0,95}$/.test(entityId)||!/^[a-f0-9]{64}$/.test(ref.sha256)||ref.path!==`objects/${entityId}/r${ref.revision}-${ref.sha256}.json`)throw Error('MAP_GENERATION_HISTORY_SOURCE_MISMATCH');const bytes=await read(ref.path);if(!bytes||bytes.length!==ref.bytes||digest(bytes)!==ref.sha256)throw Error('MAP_GENERATION_HISTORY_SOURCE_MISMATCH');const e=JSON.parse(bytes.toString('utf8'));if(e.id!==entityId||e.revision!==ref.revision)throw Error('MAP_GENERATION_HISTORY_SOURCE_MISMATCH');return e;}
  if(c.objects[map.id]){const historical=await entity(map.id);if(encode(historical.generated_from)!==encode(from)||historical.creation_request_id!==map.creation_request_id||historical.registration_fingerprint!==map.registration_fingerprint||historical.paper_version_id!==map.paper_version_id||historical.asset_sha256!==map.asset_sha256)throw Error('MAP_GENERATION_HISTORY_SOURCE_MISMATCH');if(historical.revision===1){if(digest(encode(historical.graph))!==from.initial_graph_sha256)throw Error('MAP_GENERATION_INITIAL_GRAPH_MISMATCH');if(c.parent_id===from.source_commit_id&&c.revision===from.source_store_revision+1)foundCreation=true;}}
  if(id===from.source_commit_id){if(c.revision!==from.source_store_revision||!foundCreation||c.objects[map.id])throw Error('MAP_GENERATION_HISTORY_SOURCE_MISMATCH');const paper=await entity(map.paper_version_id),asset=await entity(paper.asset_id);if(asset.sha256!==map.asset_sha256)throw Error('MAP_GENERATION_HISTORY_SOURCE_MISMATCH');for(const ref of from.evidence){const e=await entity(ref.id);if(e.revision!==ref.revision||c.objects[ref.id].sha256!==ref.object_sha256)throw Error('MAP_GENERATION_HISTORY_SOURCE_MISMATCH');assertGenerationEvidence(e,paper,asset);}return;}
  id=c.parent_id;
 }throw Error('MAP_GENERATION_HISTORY_SOURCE_MISMATCH');
}

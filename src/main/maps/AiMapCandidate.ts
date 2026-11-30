/** Pure, synchronous candidate staging. No filesystem writes, model calls or adoption. */
import {TextDecoder} from 'node:util';
import {isDeepStrictEqual} from 'node:util';
import type {z} from 'zod';
import {assertJson} from '../../shared/workspace';
import {AI_MAP_TASK_MAX_BYTES,AI_MAP_RESULT_MAX_BYTES,AiMapExportOptionsSchema,
 AiMapTaskSchema,AiMapResultSchema,AiMapCandidateSchema,
 type AiMapTask,type AiMapCandidate} from '../../shared/ai-map-exchange';
import {entityValidator} from '../store/EntityValidator';
import schema from '../../shared/schemas/entities.schema.json';
import type {Snapshot,Entity} from '../store/VaultStore';
import {digest,encode,StoreError} from '../store/storage-io';
import {assertGenerationEvidence} from './GeneratedMapProvenance';
import {checkedSourceProvenance} from '../workspace/SourceProvenance';

const validEntity=entityValidator(schema);
const fail=(code:string):never=>{throw new StoreError(code);};
function parsed<S extends z.ZodTypeAny>(value:unknown,s:S,code:string):z.infer<S>{
 try{assertJson(value);return s.parse(value);}catch{return fail(code);}
}
function decoded<S extends z.ZodTypeAny>(raw:Buffer,max:number,s:S,kind:'TASK'|'RESULT'):z.infer<S>{
 if(!Buffer.isBuffer(raw))return fail(`AI_MAP_${kind}_INVALID`);
 if(raw.length>max)return fail(`AI_MAP_${kind}_LIMIT`);
 try{return parsed(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)),s,`AI_MAP_${kind}_INVALID`);}
 catch{return fail(`AI_MAP_${kind}_INVALID`);}
}
export function decodeAiMapTask(raw:Buffer):AiMapTask{return decoded(raw,AI_MAP_TASK_MAX_BYTES,AiMapTaskSchema,'TASK');}
export function decodeAiMapResult(raw:Buffer){return decoded(raw,AI_MAP_RESULT_MAX_BYTES,AiMapResultSchema,'RESULT');}
function assertSnapshot(state:Snapshot){
 if(!state||state.recovered!==false||!/^c_[a-f0-9]{32}$/.test(state.commit_id)||
  !Number.isSafeInteger(state.revision)||state.revision<1||!state.objects||!state.entities||
  !state.commit||state.commit.format!==1||state.commit.id!==state.commit_id||state.commit.revision!==state.revision||
  !state.commit.objects||!Array.isArray(state.commit.assets))fail('AI_MAP_SNAPSHOT_INVALID');
}
/** Snapshot must come from VaultStore.readSnapshot, which verifies HEAD and raw files. */
function entity(state:Snapshot,id:string):Entity{
 const e=state.entities[id],ref=state.objects[id];
 if(!e||!ref||!isDeepStrictEqual(ref,state.commit.objects[id]))return fail('AI_MAP_SOURCE_MISMATCH');
 try{assertJson(e);}catch{return fail('AI_MAP_SOURCE_MISMATCH');}
 const raw=Buffer.from(encode(e));
 if(!validEntity(e)||e.id!==id||e.lifecycle!=='active'||ref.revision!==e.revision||
  ref.path!==`objects/${id}/r${ref.revision}-${ref.sha256}.json`||ref.bytes!==raw.length||ref.sha256!==digest(raw))return fail('AI_MAP_SOURCE_MISMATCH');
 return e;
}
function source(state:Snapshot,pdf:Buffer,paperId:string,assetSha:string){
 assertSnapshot(state);
 const paper=entity(state,paperId),asset=entity(state,paper.asset_id);
 if(paper.entity_type!=='paper_version'||asset.entity_type!=='asset'||asset.media_type!=='application/pdf'||
  asset.sha256!==assetSha||!Buffer.isBuffer(pdf)||pdf.length>50*1024*1024||asset.byte_size!==pdf.length||
  pdf.subarray(0,5).toString('ascii')!=='%PDF-'||digest(pdf)!==assetSha||
  !Number.isSafeInteger(paper.page_count)||paper.page_count<1||paper.page_count>100000)return fail('AI_MAP_SOURCE_MISMATCH');
 const declared=(a:Entity)=>state.commit.assets.some(d=>d.sha256===a.sha256&&d.byte_size===a.byte_size&&d.stored_path===a.stored_path);
 if(!declared(asset))return fail('AI_MAP_SOURCE_MISMATCH');
 let original=asset,fileName=paper.original_filename??asset.original_filename;
 if(Object.hasOwn(paper,'source_provenance')){
  try{const checked=checkedSourceProvenance(paper,state.entities);original=entity(state,checked.source.id);fileName=checked.provenance.original_filename;}
  catch{return fail('AI_MAP_SOURCE_MISMATCH');}
  if(!declared(original))return fail('AI_MAP_SOURCE_MISMATCH');
 }
 return {paper,asset,original,fileName};
}
function evidence(state:Snapshot,id:string,paper:Entity,asset:Entity){
 let e:Entity;try{e=entity(state,id);assertGenerationEvidence(e,paper,asset);}catch{return fail('AI_MAP_EVIDENCE_MISMATCH');}
 return {id,revision:e.revision,object_sha256:state.objects[id].sha256,anchor_sha256:digest(encode(e.anchor)),
  page_index:e.anchor.page_index,quote:Array.from(e.anchor.quote as string).slice(0,2000).join('')};
}
export function buildAiMapTask(state:Snapshot,sourcePdf:Buffer,rawOptions:unknown):{task:AiMapTask;bytes:Buffer;sha256:string}{
 const o=parsed(rawOptions,AiMapExportOptionsSchema,'AI_MAP_EXPORT_INVALID'),s=source(state,sourcePdf,o.paperVersionId,o.assetSha256);
 const task=parsed({format:'paperbus_ai_map_task',version:1,request_id:o.requestId,paper_version_id:o.paperVersionId,
  asset_sha256:o.assetSha256,original_sha256:s.original.sha256,source_commit_id:state.commit_id,source_store_revision:state.revision,
  created_at:o.createdAt,file_name:s.fileName,page_count:s.paper.page_count,source_pdf:'source.pdf',instruction:o.instruction,
  evidence:o.evidenceIds.map(id=>evidence(state,id,s.paper,s.asset))},AiMapTaskSchema,'AI_MAP_TASK_INVALID');
 const bytes=Buffer.from(encode(task));if(bytes.length>AI_MAP_TASK_MAX_BYTES)fail('AI_MAP_TASK_LIMIT');
 return {task,bytes,sha256:digest(bytes)};
}
export interface AiMapStageInput{
 taskBytes:Buffer;resultBytes:Buffer;
 /** From the trusted local export journal, never from the returned AI file. */
 registeredTaskSha256:string;
 snapshot:Snapshot;sourcePdf:Buffer;
}
export function stageAiMapCandidate(input:AiMapStageInput):AiMapCandidate{
 const task=decodeAiMapTask(input.taskBytes);
 if(!/^[a-f0-9]{64}$/.test(input.registeredTaskSha256)||digest(input.taskBytes)!==input.registeredTaskSha256)fail('AI_MAP_TASK_NOT_REGISTERED');
 assertSnapshot(input.snapshot);
 if(task.source_commit_id!==input.snapshot.commit_id||task.source_store_revision!==input.snapshot.revision)fail('AI_MAP_SOURCE_MISMATCH');
 const rebuilt=buildAiMapTask(input.snapshot,input.sourcePdf,{paperVersionId:task.paper_version_id,assetSha256:task.asset_sha256,
  evidenceIds:task.evidence.map(e=>e.id),requestId:task.request_id,instruction:task.instruction,createdAt:task.created_at}).task;
 if(!isDeepStrictEqual(task.evidence,rebuilt.evidence))fail('AI_MAP_EVIDENCE_MISMATCH');
 if(!isDeepStrictEqual(task,rebuilt))fail('AI_MAP_SOURCE_MISMATCH');
 const result=decodeAiMapResult(input.resultBytes);
 if(result.task_sha256!==input.registeredTaskSha256||result.request_id!==task.request_id||result.paper_version_id!==task.paper_version_id||result.asset_sha256!==task.asset_sha256)fail('AI_MAP_RESULT_SOURCE_MISMATCH');
 const allowed=new Set(task.evidence.map(e=>e.id));
 if(result.nodes.some(n=>!allowed.has(n.evidence_id)))fail('AI_MAP_RESULT_EVIDENCE_MISMATCH');
 const stable=(prefix:string,id:string)=>prefix+digest(encode([task.paper_version_id,task.request_id,id])).slice(0,32);
 const nodes=result.nodes.map((n,i)=>({id:stable('aimn_',n.id),evidence_id:n.evidence_id,label:n.label,
  x:48+(i%3)*372,y:48+Math.floor(i/3)*260,width:320,height:200}));
 const endpoints=new Map(result.nodes.map((n,i)=>[n.id,nodes[i]]));
 const edges=result.edges.map(e=>({...e,id:stable('aime_',e.id),source:endpoints.get(e.source)!.id,target:endpoints.get(e.target)!.id,
  source_evidence_ids:[endpoints.get(e.source)!.evidence_id,endpoints.get(e.target)!.evidence_id] as [string,string]}));
 const graph={version:2 as const,nodes,edges};
 return AiMapCandidateSchema.parse({id:stable('aimc_','candidate'),title:result.title,canonical_write_allowed:false,
  source_kind:'ai_candidate',verification:'unreviewed',graph,provenance:{version:1,kind:'ai_evidence_map_candidate',
   request_id:task.request_id,task_sha256:input.registeredTaskSha256,result_sha256:digest(input.resultBytes),
   paper_version_id:task.paper_version_id,asset_sha256:task.asset_sha256,original_sha256:task.original_sha256,
   source_commit_id:task.source_commit_id,source_store_revision:task.source_store_revision,
   evidence:task.evidence.map(({quote,...ref})=>ref),layout:'ai-evidence-grid@1',initial_graph_sha256:digest(encode(graph))}});
}
/** Identity check only. A future adoption journal must reserve this identity atomically. */
export function assertAiMapReplay(existing:AiMapCandidate,incoming:AiMapCandidate):'same'{
 const a=parsed(existing,AiMapCandidateSchema,'AI_MAP_REPLAY_MISMATCH'),b=parsed(incoming,AiMapCandidateSchema,'AI_MAP_REPLAY_MISMATCH');
 if(!isDeepStrictEqual(a,b)||digest(encode(a.graph))!==a.provenance.initial_graph_sha256||digest(encode(b.graph))!==b.provenance.initial_graph_sha256)fail('AI_MAP_REPLAY_MISMATCH');
 return 'same';
}

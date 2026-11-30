/** Read-only bridge between authenticated frozen exports and a still-current source. */
import {readBoundedFile} from '../store/bounded-file';
import {isDeepStrictEqual,TextDecoder} from 'node:util';
import {VaultStore,type Snapshot} from '../store/VaultStore';
import {digest,checkedPath,StoreError} from '../store/storage-io';
import {assertJson} from '../../shared/workspace';
import {decodeAiMapTask,decodeAiMapResult,stageAiMapCandidate} from './AiMapCandidate';
import {AI_MAP_TASK_MAX_BYTES,AI_MAP_RESULT_MAX_BYTES} from '../../shared/ai-map-exchange';

const validId=(v:unknown):v is string=>typeof v==='string'&&/^c_[a-f0-9]{32}$/.test(v);
const fail=(code:string):never=>{throw new StoreError(code);};
/** Internal capability: current must have been authenticated by VaultStore. */
export async function assertFrozenCommitAncestor(current:Snapshot,targetId:string,read:(id:string)=>Promise<Buffer>):Promise<void>{
 if(!validId(targetId))fail('AI_MAP_HISTORY_INVALID');
 const seen=new Set<string>();let c:any=current.commit,expectedRevision=current.revision;
 for(let count=0;count<8192;count++){
  if(!c||c.format!==1||!validId(c.id)||seen.has(c.id)||!Number.isSafeInteger(c.revision)||c.revision<1||c.revision!==expectedRevision||
   (c.parent_id!==null&&!validId(c.parent_id)))fail('AI_MAP_HISTORY_INVALID');
  seen.add(c.id);if(c.id===targetId)return;
  if(c.parent_id===null)fail('AI_MAP_SOURCE_NOT_ANCESTOR');
  if(typeof c.parent_sha256!=='string'||!/^[a-f0-9]{64}$/.test(c.parent_sha256))fail('AI_MAP_HISTORY_UNAUTHENTICATED');
  if(count===8191)fail('AI_MAP_HISTORY_LIMIT');
  expectedRevision=c.revision-1;
  const parentId=c.parent_id,parentSha256=c.parent_sha256;let raw:Buffer;
  try{raw=await read(parentId);}catch{return fail('AI_MAP_HISTORY_INVALID');}
  if(digest(raw)!==parentSha256)fail('AI_MAP_HISTORY_HASH_MISMATCH');
  try{if(raw.length>32*1024*1024)fail('AI_MAP_HISTORY_INVALID');c=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));assertJson(c);}
  catch{return fail('AI_MAP_HISTORY_INVALID');}
  if(c?.id!==parentId)fail('AI_MAP_HISTORY_INVALID');
 }
 fail('AI_MAP_HISTORY_LIMIT');
}
export interface AiMapHistoryInput{
 root:string;taskBytes:Buffer;resultBytes:Buffer;registeredTaskSha256:string;
 /** Digest recorded at export from the original commits/<id>.json raw bytes. */
 sourceCommitSha256:string;
}
export async function stageAiMapFromHistory(input:AiMapHistoryInput){
 // A caller can retain and mutate its Buffers/object while this function awaits I/O.
 // Keep one bounded byte snapshot and scalar identity for the entire operation.
 function heldBytes(raw:Buffer,max:number,kind:'TASK'|'RESULT'){
  if(!Buffer.isBuffer(raw))fail(`AI_MAP_${kind}_INVALID`);
  if(raw.length>max)fail(`AI_MAP_${kind}_LIMIT`);
  return Buffer.from(raw);
 }
 input=Object.freeze({root:input.root,registeredTaskSha256:input.registeredTaskSha256,sourceCommitSha256:input.sourceCommitSha256,
  taskBytes:heldBytes(input.taskBytes,AI_MAP_TASK_MAX_BYTES,'TASK'),resultBytes:heldBytes(input.resultBytes,AI_MAP_RESULT_MAX_BYTES,'RESULT')});
 const task=decodeAiMapTask(input.taskBytes);
 if(!/^[a-f0-9]{64}$/.test(input.registeredTaskSha256)||digest(input.taskBytes)!==input.registeredTaskSha256)fail('AI_MAP_TASK_NOT_REGISTERED');
 const result=decodeAiMapResult(input.resultBytes);
 if(result.task_sha256!==input.registeredTaskSha256||result.request_id!==task.request_id||result.paper_version_id!==task.paper_version_id||result.asset_sha256!==task.asset_sha256)fail('AI_MAP_RESULT_SOURCE_MISMATCH');
 const limits={readLimits:{commitBytes:32*1024*1024,objectBytes:32*1024*1024}};
 const current=await VaultStore.inspectExisting(input.root,limits);
 if(current.recovered)fail('AI_MAP_CURRENT_RECOVERED');
 const frozen=await VaultStore.readFrozenSnapshot(input.root,task.source_commit_id,input.sourceCommitSha256,limits);
 await assertFrozenCommitAncestor(current,task.source_commit_id,async id=>{
  const raw=await readBoundedFile(await checkedPath(input.root,`commits/${id}.json`),32*1024*1024);
  if(id===task.source_commit_id&&digest(raw)!==input.sourceCommitSha256)fail('MANIFEST_MISMATCH');
  return raw;
 });
 const paper=frozen.entities[task.paper_version_id];
 if(!paper||paper.entity_type!=='paper_version')fail('AI_MAP_SOURCE_MISMATCH');
 const sourceIds=[paper.id,paper.asset_id,...task.evidence.map(e=>e.id)];
 if(paper.source_provenance)sourceIds.push(paper.source_provenance.source_asset_id);
 for(const id of sourceIds)if(!frozen.objects[id]||!current.objects[id]||!isDeepStrictEqual(frozen.objects[id],current.objects[id]))fail('AI_MAP_SOURCE_ADVANCED');
 const asset=frozen.entities[paper.asset_id];if(!asset)fail('AI_MAP_SOURCE_MISMATCH');
 const pdf=await readBoundedFile(await checkedPath(input.root,asset.stored_path),50*1024*1024,asset.byte_size);
 const candidate=stageAiMapCandidate({taskBytes:input.taskBytes,resultBytes:input.resultBytes,registeredTaskSha256:input.registeredTaskSha256,snapshot:frozen,sourcePdf:pdf});
 return {candidate,currentCommitId:current.commit_id,currentRevision:current.revision,sourceCommitSha256:input.sourceCommitSha256};
}

import{z}from'zod';import{TextDecoder}from'node:util';
import{AI_MAP_TASK_MAX_BYTES,type AiMapTask}from'../../shared/ai-map-exchange';
import{AiMapExportOptionsSchema}from'../../shared/ai-map-exchange';
import{decodeAiMapTask}from'./AiMapCandidate';import{assertJson}from'../../shared/workspace';
import{digest,encode,StoreError}from'../store/storage-io';
export const AI_MAP_JOURNAL='ai/map-tasks.json';
export const AI_MAP_JOURNAL_MAX_BYTES=8*1024*1024;
export const AI_MAP_PDF_MAX_BYTES=50*1024*1024;
export const AI_MAP_READ_LIMITS={readLimits:{commitBytes:32*1024*1024,objectBytes:32*1024*1024}};
export const AiMapFileRequestSchema=AiMapExportOptionsSchema.omit({createdAt:true});
export type AiMapFileRequest=z.infer<typeof AiMapFileRequestSchema>;
const sha=z.string().regex(/^[a-f0-9]{64}$/);
const entry=z.object({request_id:z.string(),request_fingerprint:sha,task_base64:z.string().max(Math.ceil(AI_MAP_TASK_MAX_BYTES/3)*4),task_sha256:sha,source_commit_sha256:sha,template_version:z.literal(1),prompt_sha256:sha,response_format_sha256:sha}).strict();
const journal=z.object({format:z.literal('paperbus_ai_map_tasks'),version:z.literal(1),requests:z.array(entry).max(128)}).strict();
export type AiMapJournal=z.infer<typeof journal>;
export type AiMapRegistration=AiMapJournal['requests'][number];
export const emptyAiMapJournal=():AiMapJournal=>({format:'paperbus_ai_map_tasks',version:1,requests:[]});
export function requestFor(task:AiMapTask):AiMapFileRequest{return{paperVersionId:task.paper_version_id,assetSha256:task.asset_sha256,evidenceIds:task.evidence.map(e=>e.id),requestId:task.request_id,instruction:task.instruction};}
export function requestFingerprint(request:unknown){return digest(encode(AiMapFileRequestSchema.parse(request)));}
/** Version 1 is immutable: future wording changes need a new version and retained old renderer. */
export function mapTaskTemplates(task:AiMapTask,taskSha256:string){
 const prompt=Buffer.from(`# PaperBus 外部 Agent 证据图任务\n\n先读 source.pdf 和 task.json。任务：${task.instruction}\n仅使用 task.json 中登记的摘录与证据ID，输出与 response-format.json 同格式的 result.json。样例仅说明格式，不是真实分析。source.pdf 为阅读副本，asset_sha256 对应该副本；original_sha256 标记原始文件。\n每条关系说明理由，区分论文原述与推断，不编造证据、作者结论或核验状态。source_kind=ai_candidate、verification=unreviewed、origin=ai_candidate、review_status=unverified 必须保持。支持 related/supports/contradicts，不能返回脚本、命令或已验证标记。任务原字节SHA：${taskSha256}。\nPaperBus 只预览候选；本包不调用云API，不自动发送论文、不执行返回内容。\n`,'utf8');
 const example={format:'paperbus_ai_map_result',version:1,request_id:task.request_id,task_sha256:taskSha256,paper_version_id:task.paper_version_id,asset_sha256:task.asset_sha256,title:'格式示例：请根据原文填写候选图',source_kind:'ai_candidate',verification:'unreviewed',nodes:task.evidence.slice(0,2).map((e,i)=>({id:'node_'+i,evidence_id:e.id,label:'格式示例：填写摘录对应概念'})),edges:task.evidence.length>1?[{id:'edge_0',source:'node_0',target:'node_1',kind:'related',origin:'ai_candidate',review_status:'unverified',reason:'格式示例：请填写原文支持与尚未核验的推断'}]:[]};
 return{prompt,responseFormat:Buffer.from(encode(example))};
}
export function taskFromRegistration(r:AiMapRegistration){const bytes=Buffer.from(r.task_base64,'base64');if(bytes.toString('base64')!==r.task_base64||bytes.length>AI_MAP_TASK_MAX_BYTES||digest(bytes)!==r.task_sha256)throw new StoreError('AI_MAP_JOURNAL_INVALID');return{bytes,task:decodeAiMapTask(bytes)};}
export function parseAiMapJournal(raw:Buffer):AiMapJournal{
 if(!Buffer.isBuffer(raw)||raw.length>AI_MAP_JOURNAL_MAX_BYTES)throw new StoreError('AI_MAP_JOURNAL_LIMIT');
 try{const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));assertJson(value);if(value?.format==='paperbus_ai_map_tasks'&&value.version!==1)throw new StoreError('AI_MAP_JOURNAL_FUTURE');const parsed=journal.parse(value),seen=new Set<string>();
  for(const r of parsed.requests){const{task,bytes}=taskFromRegistration(r),templates=mapTaskTemplates(task,r.task_sha256);if(seen.has(r.request_id)||task.request_id!==r.request_id||r.request_fingerprint!==requestFingerprint(requestFor(task))||digest(templates.prompt)!==r.prompt_sha256||digest(templates.responseFormat)!==r.response_format_sha256||!Buffer.from(encode(task)).equals(bytes))throw new StoreError('AI_MAP_JOURNAL_INVALID');seen.add(r.request_id);}
  return parsed;
 }catch(e){if(e instanceof StoreError)throw e;throw new StoreError('AI_MAP_JOURNAL_INVALID');}
}

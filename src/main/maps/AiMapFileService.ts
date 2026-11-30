import{mkdir,lstat,open,rename,readdir}from'node:fs/promises';import path from'node:path';import{randomUUID}from'node:crypto';
import{isDeepStrictEqual}from'node:util';import{z}from'zod';
import{IdSchema}from'../../shared/workspace';import{AI_MAP_RESULT_MAX_BYTES}from'../../shared/ai-map-exchange';
import{VaultStore,type Snapshot}from'../store/VaultStore';import{atomic,checkedPath,digest,encode,StoreError}from'../store/storage-io';
import{readBoundedFile}from'../store/bounded-file';import{requirePlainParent}from'../exchange/ResearchPackageStore';
import{buildAiMapTask,decodeAiMapResult}from'./AiMapCandidate';import{stageAiMapFromHistory,assertFrozenCommitAncestor}from'./AiMapHistoricalSource';
import{AI_MAP_JOURNAL,AI_MAP_JOURNAL_MAX_BYTES,AI_MAP_PDF_MAX_BYTES,AI_MAP_READ_LIMITS,AiMapFileRequestSchema,emptyAiMapJournal,parseAiMapJournal,requestFingerprint,mapTaskTemplates,taskFromRegistration,type AiMapRegistration}from'./AiMapJournal';
type Stage='registered'|'pdf_half_written'|'pdf_written'|'published';
type Options={onStage?:(stage:Stage)=>void|Promise<void>};
const scopeSchema=z.object({paperVersionId:IdSchema,assetSha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
const fail=(code:string):never=>{throw new StoreError(code);};
/** Main-process file capability only; no IPC, cloud calls, code execution or canonical adoption. */
export class AiMapFileService{
 private readonly instanceId=randomUUID();
 private readonly previews=new Map<string,{staged:Awaited<ReturnType<typeof stageAiMapFromHistory>>;taskBytes:Buffer;resultBytes:Buffer;sourceCommitSha256:string;at:string}>();
 private constructor(private readonly vault:VaultStore,private readonly options:Options){}
 static async open(root:string,options:Options={}){await requirePlainParent(root);const vault=await VaultStore.openExisting(root,AI_MAP_READ_LIMITS);if((await vault.readSnapshot()).recovered)fail('AI_MAP_CURRENT_RECOVERED');const service=new AiMapFileService(vault,options);await service.journal();return service;}
 private async journal(){await requirePlainParent(this.vault.root);try{return parseAiMapJournal(await readBoundedFile(await checkedPath(this.vault.root,AI_MAP_JOURNAL),AI_MAP_JOURNAL_MAX_BYTES));}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return emptyAiMapJournal();throw e;}}
 private async current(){await requirePlainParent(this.vault.root);const state=await this.vault.readSnapshot();if(state.recovered)fail('AI_MAP_CURRENT_RECOVERED');return state;}
 private async frozen(registration:AiMapRegistration,current:Snapshot){
  const{task}=taskFromRegistration(registration),state=await VaultStore.readFrozenSnapshot(this.vault.root,task.source_commit_id,registration.source_commit_sha256,AI_MAP_READ_LIMITS);
  await assertFrozenCommitAncestor(current,task.source_commit_id,async id=>readBoundedFile(await checkedPath(this.vault.root,`commits/${id}.json`),AI_MAP_READ_LIMITS.readLimits.commitBytes));
  const paper=state.entities[task.paper_version_id];if(!paper)fail('AI_MAP_SOURCE_MISMATCH');const ids=[paper.id,paper.asset_id,...task.evidence.map(e=>e.id)];if(paper.source_provenance)ids.push(paper.source_provenance.source_asset_id);
  for(const id of ids)if(!state.objects[id]||!current.objects[id]||!isDeepStrictEqual(state.objects[id],current.objects[id]))fail('AI_MAP_SOURCE_ADVANCED');
  return state;
 }
 private async source(state:Snapshot,paperId:string){const paper=state.entities[paperId],asset=paper&&state.entities[paper.asset_id];if(!asset||asset.entity_type!=='asset'||asset.lifecycle!=='active')return fail('AI_MAP_SOURCE_MISMATCH');return readBoundedFile(await checkedPath(this.vault.root,asset.stored_path),AI_MAP_PDF_MAX_BYTES,asset.byte_size);}
 async exportTask(raw:unknown,parent:string){
  const request=AiMapFileRequestSchema.parse(raw),fingerprint=requestFingerprint(request),plain=await requirePlainParent(parent);
  const registration=await this.vault.withWriter(async()=>{
   const journal=await this.journal(),current=await this.current(),known=journal.requests.find(r=>r.request_id===request.requestId);
   if(known){if(known.request_fingerprint!==fingerprint)fail('AI_MAP_REQUEST_REUSE');await this.frozen(known,current);return known;}
   const built=buildAiMapTask(current,await this.source(current,request.paperVersionId),{...request,createdAt:new Date().toISOString()}),rawCommit=await readBoundedFile(await checkedPath(this.vault.root,`commits/${current.commit_id}.json`),AI_MAP_READ_LIMITS.readLimits.commitBytes);
   const pointer=JSON.parse((await readBoundedFile(await checkedPath(this.vault.root,'HEAD'),4096)).toString('utf8'));if(pointer.commit_id!==current.commit_id||pointer.sha256!==digest(rawCommit))fail('AI_MAP_SOURCE_MISMATCH');
   const templates=mapTaskTemplates(built.task,built.sha256),entry:AiMapRegistration={request_id:request.requestId,request_fingerprint:fingerprint,task_base64:built.bytes.toString('base64'),task_sha256:built.sha256,source_commit_sha256:digest(rawCommit),template_version:1,prompt_sha256:digest(templates.prompt),response_format_sha256:digest(templates.responseFormat)},bytes=Buffer.from(encode({...journal,requests:[...journal.requests,entry]}));parseAiMapJournal(bytes);await atomic(this.vault.root,AI_MAP_JOURNAL,bytes.toString('utf8'),{windowsRenameRetries:5});return entry;
  });
  // Hooks are outside the writer lease: test an interruption without inventing lock recovery.
  await this.options.onStage?.('registered');
  const{task,bytes}=taskFromRegistration(registration),frozen=await this.frozen(registration,await this.current()),pdf=await this.source(frozen,task.paper_version_id);
  const rebuilt=buildAiMapTask(frozen,pdf,{...request,createdAt:task.created_at});if(!rebuilt.bytes.equals(bytes))fail('AI_MAP_REGISTERED_SOURCE_MISMATCH');
  const templates=mapTaskTemplates(task,registration.task_sha256),files=new Map<string,Buffer>([['source.pdf',pdf],['task.json',bytes],['prompt.md',templates.prompt],['response-format.json',templates.responseFormat]]);
  const manifest=Buffer.from(encode({format:'paperbus_ai_map_export',version:1,request_id:task.request_id,task_sha256:registration.task_sha256,source_commit_sha256:registration.source_commit_sha256,files:[...files].map(([name,data])=>({name,bytes:data.length,sha256:digest(data)}))}));files.set('package-manifest.json',manifest);
  const directory=path.join(plain,'PaperBus-AI-map-'+digest(task.request_id)),check=async()=>{await requirePlainParent(directory);for(const[name,data]of files){try{if(!(await readBoundedFile(await checkedPath(directory,name),Math.max(data.length,1),data.length)).equals(data))fail('AI_MAP_PACKAGE_CONFLICT');}catch(e){if((e as NodeJS.ErrnoException).code==='LINK_NOT_ALLOWED')throw e;return fail('AI_MAP_PACKAGE_CONFLICT');}}const extra=(await readdir(directory)).filter(n=>!files.has(n)&&n!=='result.json');if(extra.length)fail('AI_MAP_PACKAGE_CONFLICT');};
  let exists=false;try{await lstat(directory);exists=true;}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  if(exists)await check();else{
   const staging=path.join(plain,'.PaperBus-AI-map-'+digest(task.request_id)+'-staging-'+randomUUID());await requirePlainParent(plain);await mkdir(staging,{recursive:false});await requirePlainParent(staging);
   for(const[name,data]of files){await requirePlainParent(staging);const target=await checkedPath(staging,name),fd=await open(target,'wx');try{if(name==='source.pdf'){const half=Math.max(1,Math.floor(data.length/2));await fd.writeFile(data.subarray(0,half));await fd.sync();await this.options.onStage?.('pdf_half_written');await fd.writeFile(data.subarray(half));}else await fd.writeFile(data);await fd.sync();}finally{await fd.close();}if(name==='source.pdf')await this.options.onStage?.('pdf_written');}
   for(const[name,data]of files){await requirePlainParent(staging);if(!(await readBoundedFile(await checkedPath(staging,name),Math.max(data.length,1),data.length)).equals(data))fail('AI_MAP_STAGING_MISMATCH');}
   await this.vault.withWriter(async()=>{await requirePlainParent(plain);await requirePlainParent(staging);try{await lstat(directory);await check();return;}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}await rename(staging,directory);});
   await check();
  }
  await this.options.onStage?.('published');return{status:'exported' as const,directory,request:task,taskSha256:registration.task_sha256,sourceCommitSha256:registration.source_commit_sha256};
 }
 async previewResult(rawScope:unknown,file:string){
  const scope=scopeSchema.parse(rawScope);if(!path.isAbsolute(file)||path.extname(file).toLowerCase()!=='.json')fail('AI_MAP_RESULT_FILE');await requirePlainParent(path.dirname(file));const resultBytes=await readBoundedFile(file,AI_MAP_RESULT_MAX_BYTES),result=decodeAiMapResult(resultBytes),registration=(await this.journal()).requests.find(r=>r.request_id===result.request_id);if(!registration)throw new StoreError('AI_MAP_TASK_NOT_REGISTERED');
  const{task,bytes}=taskFromRegistration(registration);if(task.paper_version_id!==scope.paperVersionId||task.asset_sha256!==scope.assetSha256)fail('AI_MAP_SCOPE_MISMATCH');
  const staged=await stageAiMapFromHistory({root:this.vault.root,taskBytes:bytes,resultBytes,registeredTaskSha256:registration.task_sha256,sourceCommitSha256:registration.source_commit_sha256});
  const resultSha256=digest(resultBytes),previewToken='aimp_'+digest(encode([this.vault.root,this.instanceId,registration.task_sha256,resultSha256,staged.currentCommitId,staged.currentRevision]));
  if(!this.previews.has(previewToken)){if(this.previews.size>=32)this.previews.delete(this.previews.keys().next().value!);this.previews.set(previewToken,{staged:structuredClone(staged),taskBytes:Buffer.from(bytes),resultBytes:Buffer.from(resultBytes),sourceCommitSha256:registration.source_commit_sha256,at:new Date().toISOString()});}
  return{...staged,previewToken,resultSha256,taskSha256:registration.task_sha256};
 }
 /** Internal main-process capability; never exposed through renderer IPC. */
 async adoptionPreview(token:string,root:string){if(path.resolve(root)!==this.vault.root)throw new StoreError('AI_MAP_PREVIEW_PROJECT');const held=this.previews.get(token);if(!held)return null;const p=held.staged.candidate.provenance,r=(await this.journal()).requests.find(x=>x.request_id===p.request_id);if(!r||r.task_sha256!==p.task_sha256||r.source_commit_sha256!==held.sourceCommitSha256||!taskFromRegistration(r).bytes.equals(held.taskBytes))throw new StoreError('AI_MAP_TASK_NOT_REGISTERED');return{staged:structuredClone(held.staged),taskBytes:Buffer.from(held.taskBytes),resultBytes:Buffer.from(held.resultBytes),sourceCommitSha256:held.sourceCommitSha256,at:held.at};}
}

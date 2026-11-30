import{z}from'zod';
import{VaultStore,type Snapshot}from'../store/VaultStore';
import{atomic,checkedPath,digest,encode,StoreError}from'../store/storage-io';
import{readBoundedFile}from'../store/bounded-file';
import{assertJson,IdSchema}from'../../shared/workspace';
import{PARSE_RECOVERY_FILE,PARSE_RECOVERY_LIMITS,ParseRecoveryIdentitySchema,ParseRecoveryRecordSchema,ParseRecoveryMutationSchema,parseRecoveryKey,parseRecoveryFingerprintText,type ParseRecoveryIdentity,type ParseRecoveryRecord,type ParseRecoveryMutation,type ParseRecoveryFailure,type ParseRecoveryListResult,type ParseRecoveryReadResult,type ParseRecoveryCommitResult}from'../../shared/parse-recovery-api';
const counter=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER-2),positive=counter.refine(n=>n>0);
const Journal=z.object({format:z.literal(1),revision:positive,entries:z.array(z.object({record:ParseRecoveryRecordSchema,generation:positive}).strict()).max(PARSE_RECOVERY_LIMITS.entries),versions:z.array(z.object({identity:ParseRecoveryIdentitySchema,generation:positive}).strict()).max(4096),applied:z.array(z.object({requestId:IdSchema,fingerprint:z.string().regex(/^[a-f0-9]{64}$/),generation:positive}).strict()).max(256)}).strict();
type Data=z.infer<typeof Journal>;
const empty=():Data=>({format:1,revision:1,entries:[],versions:[],applied:[]});
export function validateParseRecoveryJournal(raw:unknown):Data{
 assertJson(raw);Journal.parse(raw);const d=raw as Data,keys=new Map(d.versions.map(x=>[parseRecoveryKey(x.identity),x.generation]));
 if(keys.size!==d.versions.length||new Set(d.entries.map(x=>parseRecoveryKey(x.record.identity))).size!==d.entries.length||new Set(d.applied.map(x=>x.requestId)).size!==d.applied.length)throw new StoreError('PARSE_RECOVERY_DUPLICATE');
 for(const e of d.entries)if(keys.get(parseRecoveryKey(e.record.identity))!==e.generation)throw new StoreError('PARSE_RECOVERY_GENERATION');return d;
}
export function assertParseRecoveryLinks(record:ParseRecoveryRecord,state:Pick<Snapshot,'entities'>,active=false):void{
 const i=record.identity,v=state.entities[i.paperVersionId],asset=v&&state.entities[v.asset_id];
 if(!v||v.entity_type!=='paper_version'||!asset||asset.entity_type!=='asset'||asset.sha256!==i.assetSha256||active&&(v.lifecycle!=='active'||asset.lifecycle!=='active'))throw new StoreError('PARSE_RECOVERY_SOURCE_MISMATCH');
 const op=record.pending?.operation;if(!op||op.kind==='run')return;
 const id=op.kind==='resolve'?op.request.reviewId:op.kind==='propose'?op.request.evidenceId:op.request.repairId,e=state.entities[id];
 const type=op.kind==='resolve'?'parse_pending_review':op.kind==='propose'?'evidence':'anchor_repair';
 const paper=op.kind==='propose'?e?.anchor?.paper_version_id:e?.paper_version_id;
 if(!e||e.entity_type!==type||paper!==i.paperVersionId)throw new StoreError('PARSE_RECOVERY_OPERATION_SCOPE');
 if(op.kind==='propose'&&e.anchor?.asset_sha256!==i.assetSha256)throw new StoreError('PARSE_RECOVERY_SOURCE_MISMATCH');
}
export function validateParseRecoveryPackage(raw:unknown,entities:Snapshot['entities']):void{
 assertJson(raw);if(raw&&typeof raw==='object'&&'format'in raw&&Number.isSafeInteger(raw.format)&&Number(raw.format)>1)return;
 for(const e of validateParseRecoveryJournal(raw).entries)assertParseRecoveryLinks(e.record,{entities});
}
const failure=(e:unknown):ParseRecoveryFailure=>{const code=e instanceof z.ZodError?'PARSE_RECOVERY_INVALID_INPUT':(e as{code?:string})?.code??'PARSE_RECOVERY_IO_OR_FORMAT',definitive=e instanceof z.ZodError||['PARSE_RECOVERY_RECORD_LIMIT','PARSE_RECOVERY_JOURNAL_LIMIT','PARSE_RECOVERY_SOURCE_MISMATCH','PARSE_RECOVERY_OPERATION_SCOPE','PARSE_RECOVERY_COUNTER_EXHAUSTED'].includes(code);return{status:'error',persisted:false,code,definitive,message:definitive?'解析恢复稿的格式、来源或容量不符合当前约定，尚未写入；本地输入保留，请核对后修正，或导出输入副本。':'解析恢复稿尚未确认写盘；本地输入与原文件保留，请重试写盘或导出当前输入。'};};
const future=():ParseRecoveryFailure=>({status:'read_only',persisted:true,code:'FUTURE_PARSE_RECOVERY',message:'解析恢复文件来自更新版本，原文件只读保留；请使用兼容版本恢复。'});
/** Recovery-only journal: bounded large inputs, one atomic rename and the production writer lock.
 * List returns metadata only; large raw fields travel only on explicit read/write. No HEAD changes. */
export class ParseRecoveryStore{
 private constructor(private readonly vault:VaultStore){}
 static async open(root:string){return new ParseRecoveryStore(await VaultStore.openExisting(root));}
 private async readJournal():Promise<{data:Data;persisted:boolean;future:boolean}>{
  let bytes:Buffer;try{bytes=await readBoundedFile(await checkedPath(this.vault.root,PARSE_RECOVERY_FILE),PARSE_RECOVERY_LIMITS.journalBytes);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return{data:empty(),persisted:false,future:false};throw e;}
  const raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));assertJson(raw);
  if(raw&&typeof raw==='object'&&Number.isSafeInteger(raw.format)&&raw.format>1)return{data:empty(),persisted:true,future:true};return{data:validateParseRecoveryJournal(raw),persisted:true,future:false};
 }
 async load():Promise<ParseRecoveryListResult>{try{const r=await this.readJournal();if(r.future)return future();return{status:'ready',persisted:r.persisted,versions:structuredClone(r.data.versions),entries:r.data.entries.map(e=>({identity:structuredClone(e.record.identity),generation:e.generation,hasPending:e.record.pending!==null,offlineBytes:Buffer.byteLength(e.record.fields.offlineJson,'utf8'),noteCharacters:e.record.fields.actionNote.length}))};}catch(e){return failure(e);}}
 async read(raw:ParseRecoveryIdentity):Promise<ParseRecoveryReadResult>{try{assertJson(raw);ParseRecoveryIdentitySchema.parse(raw);const r=await this.readJournal();if(r.future)return future();const key=parseRecoveryKey(raw),entry=r.data.entries.find(x=>parseRecoveryKey(x.record.identity)===key);if(entry)assertParseRecoveryLinks(entry.record,await this.vault.readSnapshot());return{status:'ready',persisted:r.persisted,record:entry?structuredClone(entry.record):null,generation:r.data.versions.find(x=>parseRecoveryKey(x.identity)===key)?.generation??0};}catch(e){return failure(e);}}
 async commit(raw:ParseRecoveryMutation):Promise<ParseRecoveryCommitResult>{try{
  assertJson(raw);ParseRecoveryMutationSchema.parse(raw);const request=structuredClone(raw);
  if(Buffer.byteLength(encode(request),'utf8')>PARSE_RECOVERY_LIMITS.recordBytes)throw new StoreError('PARSE_RECOVERY_RECORD_LIMIT');
  const fingerprint=digest(parseRecoveryFingerprintText(request));
  return await this.vault.withWriter(async()=>{
   const state=await this.vault.readSnapshot();if(state.recovered)return{status:'read_only',persisted:false,code:'PARSE_RECOVERY_VAULT_READ_ONLY',message:'资料库需要恢复审阅，解析恢复文件只读保留。'};
   const r=await this.readJournal();if(r.future)return future();const j=r.data;
   const known=j.applied.find(x=>x.requestId===request.requestId);
   if(known)return known.fingerprint===fingerprint?{status:'saved',generation:known.generation,versions:structuredClone(j.versions),persisted:true,replayed:true}:{status:'conflict',persisted:r.persisted,code:'PARSE_RECOVERY_REQUEST_REUSE',message:'同一恢复请求标识对应了不同输入，未覆盖原稿。'};
   const identity=request.action==='put'?request.record.identity:request.identity,key=parseRecoveryKey(identity),generation=j.versions.find(x=>parseRecoveryKey(x.identity)===key)?.generation??0;
   if(generation!==request.expectedGeneration)return{status:'conflict',persisted:r.persisted,code:'STALE_PARSE_RECOVERY',message:'其他窗口已有更新恢复稿，未覆盖或清除它；当前输入保留。'};
   if(request.action==='put')assertParseRecoveryLinks(request.record,state,true);
   if(request.action==='remove'&&!j.entries.some(x=>parseRecoveryKey(x.record.identity)===key))return{status:'conflict',persisted:r.persisted,code:'PARSE_RECOVERY_ABSENT',message:'此代次恢复稿已不存在，旧删除不能清理后来的新输入。'};
   if(generation>=Number.MAX_SAFE_INTEGER-3||j.revision>=Number.MAX_SAFE_INTEGER-3)throw new StoreError('PARSE_RECOVERY_COUNTER_EXHAUSTED');
   const nextGeneration=generation+1,next:Data={format:1,revision:j.revision+1,entries:j.entries.filter(x=>parseRecoveryKey(x.record.identity)!==key),versions:[...j.versions.filter(x=>parseRecoveryKey(x.identity)!==key),{identity,generation:nextGeneration}],applied:[...j.applied,{requestId:request.requestId,fingerprint,generation:nextGeneration}].slice(-256)};
   if(request.action==='put')next.entries.push({record:request.record,generation:nextGeneration});validateParseRecoveryJournal(next);const bytes=encode(next);
   if(Buffer.byteLength(bytes,'utf8')>PARSE_RECOVERY_LIMITS.journalBytes)throw new StoreError('PARSE_RECOVERY_JOURNAL_LIMIT');
   await atomic(this.vault.root,PARSE_RECOVERY_FILE,bytes,{windowsRenameRetries:5});return{status:'saved',generation:nextGeneration,versions:structuredClone(next.versions),persisted:true,replayed:false};
  });
 }catch(e){return failure(e);}}
}

import{validateStorageCleanupJournal}from'./StorageCleanupJournal';
import path from'node:path';import{readdir,lstat,unlink}from'node:fs/promises';
import{isDeepStrictEqual}from'node:util';
import{RESEARCH_SIDECAR_PATHS}from'../exchange/ResearchPackage';
import{StorageCleanupRequestSchema,StorageCleanupJournalSchema,STORAGE_CLEANUP_FILE,type StorageCleanupRequest,type StorageCleanupPlan,type StorageCleanupPreview,type StorageCleanupResult}from'../../shared/storage-cleanup-api';
import{VaultStore}from'../store/VaultStore';import{readBoundedFile}from'../store/bounded-file';import{checkedPath,digest,encode,atomic,StoreError}from'../store/storage-io';import{validAssetLocation}from'../store/asset-location';import{requirePlainParent}from'../exchange/ResearchPackageStore';import{captureReferenceState}from'./ResourceReferenceCapture';
type Journal=ReturnType<typeof StorageCleanupJournalSchema.parse>;type RecordEntry=Journal['records'][number];
const MAX_JOURNAL=24*1024*1024;
const failure=(e:unknown)=>({status:'error' as const,code:e instanceof StoreError?e.code:'STORAGE_CLEANUP_UNAVAILABLE',message:'空间检查或清理未能确认。原件、规范资料和历史保留；请保留原请求后重试。'});
/** Conservative permanent deletion of unreachable owned asset files only.
 * Every extant commit is retained, including recovery/abandoned history. Never
 * prune content, alter HEAD or equate soft-deleted resources with garbage. */
export class StorageCleanupService{
 constructor(private readonly root:string,private readonly hooks?:{afterUnlink?:(relative:string)=>Promise<void>}){}
 private async open(){await requirePlainParent(this.root);return VaultStore.openExisting(this.root,{readLimits:{commitBytes:32*1024*1024,objectBytes:32*1024*1024}});}
 private async journal():Promise<Journal>{try{return validateStorageCleanupJournal(await readBoundedFile(await checkedPath(this.root,STORAGE_CLEANUP_FILE),MAX_JOURNAL));}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return{version:1,records:[]};throw new StoreError('STORAGE_CLEANUP_JOURNAL_UNREADABLE');}}
 private async save(journal:Journal){const raw=encode(StorageCleanupJournalSchema.parse(journal));if(Buffer.byteLength(raw)>MAX_JOURNAL)throw new StoreError('STORAGE_CLEANUP_JOURNAL_LIMIT');await atomic(this.root,STORAGE_CLEANUP_FILE,raw,{windowsRenameRetries:5});}
 private async inspect(vault:VaultStore){
  for(const dir of['views','drafts','layout']){let names:string[];try{names=await readdir(await checkedPath(this.root,dir));}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')continue;throw e;}for(const name of names)if(!RESEARCH_SIDECAR_PATHS.includes(dir+'/'+name))throw new StoreError('STORAGE_CLEANUP_UNKNOWN_SIDECAR');}
  const snapshot=await vault.readSnapshot(),{observation}=await captureReferenceState(vault,snapshot);if(!observation.complete||snapshot.recovered)throw new StoreError('STORAGE_CLEANUP_COVERAGE_INCOMPLETE');
  const commits=await readdir(await checkedPath(this.root,'commits'));if(commits.length>2000)throw new StoreError('STORAGE_CLEANUP_HISTORY_LIMIT');
  const protectedPaths=new Set<string>(),history:unknown[]=[];let totalReferences=0;
  for(const name of commits.sort()){
   if(!/^c_[a-f0-9]{32}\.json$/.test(name))throw new StoreError('STORAGE_CLEANUP_UNKNOWN_HISTORY');
   const bytes=await readBoundedFile(await checkedPath(this.root,'commits/'+name),32*1024*1024),hash=digest(bytes),past=await VaultStore.readFrozenSnapshot(this.root,name.slice(0,-5),hash,{readLimits:{commitBytes:32*1024*1024,objectBytes:32*1024*1024}});
   totalReferences+=Object.keys(past.objects).length;if(totalReferences>100000)throw new StoreError('STORAGE_CLEANUP_HISTORY_LIMIT');history.push([name,hash]);
   for(const asset of past.commit.assets){if(!validAssetLocation(asset.sha256,asset.stored_path))throw new StoreError('STORAGE_CLEANUP_HISTORY_INVALID');protectedPaths.add(asset.stored_path);}
  }
  const names=await readdir(await checkedPath(this.root,'assets'));if(names.length>20000)throw new StoreError('STORAGE_CLEANUP_FILE_LIMIT');
  const files:StorageCleanupPlan['files']=[];let protectedBytes=0,protectedFiles=0,otherFiles=0;
  for(const name of names.sort()){
   const relative='assets/'+name,file=await checkedPath(this.root,relative),stat=await lstat(file);if(!stat.isFile()||stat.isSymbolicLink())throw new StoreError('STORAGE_CLEANUP_ASSET_LINK');
   if(protectedPaths.has(relative)){protectedBytes+=stat.size;protectedFiles++;continue;}
   if(!/^[a-f0-9]{64}\.(pdf|bin)$/.test(name)||stat.nlink!==1||stat.size<1||stat.size>50*1024*1024||Date.now()-stat.mtimeMs<24*3600000){otherFiles++;continue;}
   const bytes=await readBoundedFile(file,50*1024*1024,stat.size),hash=digest(bytes);if(!validAssetLocation(hash,relative)){otherFiles++;continue;}files.push({path:relative,sha256:hash,bytes:bytes.length});
  }
  if(files.length>4096)throw new StoreError('STORAGE_CLEANUP_FILE_LIMIT');
  const rootKey=digest(path.resolve(this.root).toLowerCase()),referenceSha256=digest(encode([observation.observationSha256,history]));
  const base={version:1 as const,rootKey,expectedRevision:snapshot.revision,referenceSha256,files},plan={...base,planSha256:digest(encode(base))};
  return{plan,protectedBytes,protectedFiles,otherFiles,historyCommits:history.length};
 }
 async preview():Promise<StorageCleanupPreview>{try{const vault=await this.open();return await vault.withWriter(async()=>{const journal=await this.journal(),pending=journal.records.filter(r=>r.status==='pending');if(pending.length>1)throw new StoreError('STORAGE_CLEANUP_MULTIPLE_PENDING');const result=await this.inspect(vault);return{status:'ready' as const,...result,...(pending[0]?{pendingRequest:pending[0].request}:{}),reclaimableBytes:result.plan.files.reduce((n,f)=>n+f.bytes,0),message:'只清理至少24小时未被引用的库内文件。当前资料、共享资产及所有现存历史继续保留；近期文件、硬链接或非规范文件不清理。字节数是文件大小，实际磁盘空闲变化取决于文件系统。'};});}catch(e){return failure(e);}}
 private result(entry:RecordEntry,already=false):StorageCleanupResult{return{status:entry.status==='stopped'?'stopped':already?'already_completed':'completed',requestId:entry.request.requestId,removedFiles:entry.files.filter(f=>f.outcome==='removed').length,removedBytes:entry.files.filter(f=>f.outcome==='removed').reduce((n,f)=>n+f.bytes,0),alreadyAbsent:entry.files.filter(f=>f.outcome==='absent').length,remainingFiles:entry.files.filter(f=>f.outcome==='pending').length,message:entry.message};}
 async apply(raw:unknown):Promise<StorageCleanupResult>{
  try{const parsed=StorageCleanupRequestSchema.safeParse(raw);if(!parsed.success)throw new StoreError('STORAGE_CLEANUP_INVALID_REQUEST');const request=parsed.data,vault=await this.open();return await vault.withWriter(async()=>{
   const journal=await this.journal(),fingerprint=digest(encode(request));let entry=journal.records.find(r=>r.request.requestId===request.requestId);
   if(entry&&entry.fingerprint!==fingerprint)return{status:'conflict' as const,code:'STORAGE_CLEANUP_REQUEST_REUSE',message:'该请求号已用于其他清理范围，未执行新删除。'};
   if(entry&&entry.status!=='pending')return this.result(entry,true);
   const current=await this.inspect(vault);
   if(!entry){if(journal.records.some(r=>r.status==='pending'))throw new StoreError('STORAGE_CLEANUP_PENDING_REQUEST');if(current.plan.planSha256!==request.plan.planSha256||!isDeepStrictEqual(current.plan,request.plan))return{status:'conflict' as const,code:'STORAGE_CLEANUP_PLAN_CHANGED',message:'资料、历史或文件已变化，请重新评估后确认；没有执行删除。'};entry={request,fingerprint,status:'pending',files:request.plan.files.map(f=>({...f,outcome:'pending'})),message:'已记录原清理范围，未自动扩大。'};journal.records.push(entry);await this.save(journal);}
   if(current.plan.referenceSha256!==request.plan.referenceSha256||current.plan.rootKey!==request.plan.rootKey||current.plan.expectedRevision!==request.plan.expectedRevision){entry.status='stopped';entry.message='清理期间引用或历史已变化，已停止；已完成部分如实保留，请重新评估剩余文件。';await this.save(journal);return this.result(entry);}
   const eligible=new Map(current.plan.files.map(f=>[f.path,f]));
   for(const file of entry.files){if(file.outcome!=='pending')continue;const candidate=eligible.get(file.path),target=await checkedPath(this.root,file.path);
    if(!candidate){try{await lstat(target);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT'){file.outcome='absent';await this.save(journal);continue;}throw e;}entry.status='stopped';entry.message='待清理文件不再满足无引用条件，已停止，未触碰保留文件。';await this.save(journal);return this.result(entry);}
    const stat=await lstat(target),bytes=await readBoundedFile(target,50*1024*1024,file.bytes);if(stat.nlink!==1||!stat.isFile()||stat.isSymbolicLink()||digest(bytes)!==file.sha256)throw new StoreError('STORAGE_CLEANUP_FILE_CHANGED');
    await requirePlainParent(path.join(this.root,'assets'));await unlink(await checkedPath(this.root,file.path));await this.hooks?.afterUnlink?.(file.path);file.outcome='removed';await this.save(journal);
   }
   entry.status='completed';entry.message='已永久清理所确认的无引用文件；规范资料、共享原件和全部现存历史均保留。';await this.save(journal);return this.result(entry);
  });}catch(e){return failure(e);}
 }
}

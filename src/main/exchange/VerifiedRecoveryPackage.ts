import {VaultStore} from '../store/VaultStore';
import {checkedPath,digest,encode,StoreError} from '../store/storage-io';
import {readBoundedFile} from '../store/bounded-file';
import {requirePlainParent} from '../store/plain-parent';
import {PACKAGE_LIMITS,RESEARCH_SIDECAR_PATHS,packagePathAllowed,verifyResearchGraph,encodeResearchPackage} from './ResearchPackage';

export const RECOVERY_EXCLUDED_STATE=['当前布局和显示设置','未提交草稿','外部任务现场及实验附件','网页会话与执行权限'] as const;

export type HistoricalRecoveryCandidate = Awaited<ReturnType<typeof VaultStore.historicalRecoveryCandidates>>[number];
const restoreLimits={readLimits:{commitBytes:32*1024*1024,objectBytes:32*1024*1024}};
const historicalHead=(entry:HistoricalRecoveryCandidate)=>Buffer.from(encode({commit_id:entry.commitId,sha256:entry.sha256}));


function verifyHistoricalDigests(files:Map<string,Buffer>,candidate:HistoricalRecoveryCandidate){
 let id:string|null=candidate.commitId,expected:string|undefined=candidate.sha256;
 while(id){
  const raw=files.get('commits/'+id+'.json');
  if(!raw||digest(raw)!==expected)throw new StoreError('RECOVERY_HISTORY_DIGEST');
  const commit=JSON.parse(raw.toString('utf8')) as {parent_id:string|null;parent_sha256?:string};
  id=commit.parent_id;
  expected=commit.parent_sha256;
 }
}

export async function inspectHistoricalResearchRecovery(root:string):Promise<HistoricalRecoveryCandidate|null>{
 const absolute=await requirePlainParent(root);
 for(const candidate of await VaultStore.historicalRecoveryCandidates(absolute,restoreLimits)){
  try{
   const recovered=await collectVerifiedRecovery(absolute,historicalHead(candidate));
   verifyHistoricalDigests(recovered.files,candidate);
   return candidate;
  }catch{ /* Incomplete ancestors remain in the original project. Continue along the verified chain. */ }
 }
 return null;
}

export async function captureHistoricalResearchRecovery(root:string,expected:Pick<HistoricalRecoveryCandidate,'commitId'|'sha256'>){
 const absolute=await requirePlainParent(root);
 const eligible=()=>VaultStore.historicalRecoveryCandidates(absolute,restoreLimits);
 const exact=(entry:HistoricalRecoveryCandidate)=>entry.commitId===expected.commitId&&entry.sha256===expected.sha256;
 const candidate=(await eligible()).find(exact);
 if(!candidate)throw new StoreError('RECOVERY_STATE_CHANGED');
 const packed=await collectVerifiedRecovery(absolute,historicalHead(candidate));
 verifyHistoricalDigests(packed.files,candidate);
 const bytes=await encodeResearchPackage(packed.files);
 if(!(await eligible()).some(exact))throw new StoreError('RECOVERY_STATE_CHANGED');
 return bytes;
}

/** A read-only projection of the authenticated previous HEAD. Never repair or
 * initialize the source vault, and never bypass the standard package graph. */
export async function captureRecoveredResearchPackage(root:string,expectedCommitId:string){
 if(!/^c_[a-f0-9]{32}$/.test(expectedCommitId))throw new StoreError('RECOVERY_STATE_CHANGED');
 const limits={readLimits:{commitBytes:32*1024*1024,objectBytes:32*1024*1024}};
 const absolute=await requirePlainParent(root),vault=await VaultStore.openExisting(absolute,limits),snapshot=await vault.readSnapshot();
 if(!snapshot.recovered)throw new StoreError('RECOVERY_NOT_REQUIRED');
 if(snapshot.commit_id!==expectedCommitId)throw new StoreError('RECOVERY_STATE_CHANGED');
 const previous=await readBoundedFile(await checkedPath(absolute,'HEAD.previous'),4096),pointer=JSON.parse(previous.toString('utf8'));
 if(pointer.commit_id!==expectedCommitId||typeof pointer.sha256!=='string')throw new StoreError('RECOVERY_STATE_CHANGED');
 await VaultStore.readFrozenSnapshot(absolute,expectedCommitId,pointer.sha256,limits);
 const verified=await collectVerifiedRecovery(absolute,previous);
 const bytes=await encodeResearchPackage(verified.files);
 const after=await vault.readSnapshot(),afterPrevious=await readBoundedFile(await checkedPath(absolute,'HEAD.previous'),4096);
 if(!after.recovered||after.commit_id!==expectedCommitId||!afterPrevious.equals(previous))throw new StoreError('RECOVERY_STATE_CHANGED');
 return{bytes,summary:verified.summary,excludedState:[...RECOVERY_EXCLUDED_STATE]};
}

async function collectVerifiedRecovery(absolute:string,head:Buffer){
 const files=new Map<string,Buffer>([['HEAD',head]]),omitted=new Set<string>(RESEARCH_SIDECAR_PATHS);let total=head.length;
 const read=async(name:string):Promise<Buffer|undefined>=>{
  if(name==='HEAD.previous'||omitted.has(name))return undefined;
  if(!packagePathAllowed(name))throw new StoreError('INVALID_PACKAGE_PATH');
  const found=files.get(name);if(found)return found;
  let bytes:Buffer;try{bytes=await readBoundedFile(await checkedPath(absolute,name),PACKAGE_LIMITS.fileBytes);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
  if(files.size>=PACKAGE_LIMITS.files||total+bytes.length>PACKAGE_LIMITS.totalBytes)throw new StoreError('PACKAGE_LIMIT_EXCEEDED');
  total+=bytes.length;files.set(name,bytes);return bytes;
 };
 const verified=await verifyResearchGraph(read);
 return {summary:verified.summary,files};
}

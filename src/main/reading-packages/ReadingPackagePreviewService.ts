import {randomBytes,createHash} from 'node:crypto';
import {z} from 'zod';
import type {PackageFailure,PackageJob,PackagePreview} from '../../shared/reading-package-api';
import {assertJson} from '../../shared/workspace';
import type {VaultStore,Snapshot} from '../store/VaultStore';
import {AssetStore} from '../store/AssetStore';
import {StoreError} from '../store/storage-io';
import {entityValidator} from '../store/EntityValidator';
import schema from '../../shared/schemas/entities.schema.json';
import {readReadingPackage,type ReadReadingPackage} from './ReadingPackageArchive';
import {prepareReadingContents,type PreparedReadingContents} from './ReadingPackageContents';
import {readingPackageSamples} from './ReadingPackageSamples';
import type {ReadingOriginalRenderers} from './ReadingOriginalPreparation';
import {ReadingPackageSourceRegistry,samePackageOwner,type PackageSourceOwner} from './ReadingPackageSourceRegistry';

const input=z.object({sourceToken:z.string().regex(/^rps_[a-f0-9]{48}$/)}).strict(),jobInput=z.object({jobId:z.string().regex(/^rpj_[a-f0-9]{32}$/)}).strict();
const valid=entityValidator(schema);
function failure(error:unknown):PackageFailure{
 const raw=(error as {code?:string}).code,code=raw&&/^[A-Z_0-9]{1,80}$/.test(raw)?raw:error instanceof z.ZodError?'PACKAGE_INVALID_REQUEST':'PACKAGE_PREVIEW_FAILED';
 return{status:code==='CANONICAL_FORMAT_READ_ONLY'||code==='RECOVERY_REVIEW_REQUIRED'?'read_only':code==='STALE_REVISION'||code==='PACKAGE_SOURCE_CHANGED'?'conflict':'error',code,message:code==='PACKAGE_SOURCE_CHANGED'?'预览后的输入已经变化，尚未导入；原资料保持。':code==='PACKAGE_PREVIEW_BUSY'?'已有一个资料包正在准备或等待确认，请先完成或取消。':code==='PACKAGE_CANCELLED'?'已取消准备，资料库未改动。':'资料包预览未完成，资料库未改动；请展开原因并核对输入。',nextAction:'保留原文件，按错误原因修正后重新预览；导入确认前不会改动资料库。'};
}
export interface PreparedPackagePreview{bundle:ReadReadingPackage;contents:PreparedReadingContents;projectRevision:number;preview:PackagePreview;sourcePath:string;reusedPaperVersionIds:Map<string,string>}
type InternalJob={owner:PackageSourceOwner;sourceToken:string;controller:AbortController;job:PackageJob;done:Promise<void>;prepared?:PreparedPackagePreview};
function readable(state:Snapshot){if(state.recovered)throw new StoreError('RECOVERY_REVIEW_REQUIRED');if(Object.values(state.entities).some(e=>!valid(e)))throw new StoreError('CANONICAL_FORMAT_READ_ONLY');}
/** Internal W02 preview phase. It intentionally exposes no commit IPC or partial
 * success placeholder; ImportService will consume the prepared plan atomically.
 */
export class ReadingPackagePreviewService{
 private jobs=new Map<string,InternalJob>();
 private preflight:((prepared:PreparedPackagePreview,state:Snapshot)=>void)|null=null;
 constructor(private vault:VaultStore,private sources:ReadingPackageSourceRegistry,private renderers:ReadingOriginalRenderers){}
 setCommitPreflight(check:(prepared:PreparedPackagePreview,state:Snapshot)=>void){this.preflight=check;}
 async beginReadingPackagePreview(raw:unknown,owner:PackageSourceOwner):Promise<{status:'started';jobId:string}|PackageFailure>{
  try{
   assertJson(raw);const request=input.parse(raw);this.sources.resolve(request.sourceToken,owner);
   if([...this.jobs.values()].some(r=>['preparing','ready','committing'].includes(r.job.status)))throw new StoreError('PACKAGE_PREVIEW_BUSY');
   while(this.jobs.size>=32)this.jobs.delete(this.jobs.keys().next().value!);
   const jobId='rpj_'+randomBytes(16).toString('hex'),row:InternalJob={owner:structuredClone(owner),sourceToken:request.sourceToken,controller:new AbortController(),job:{jobId,status:'preparing',completedFiles:0,totalFiles:null,message:'正在检查包容器和原始文件…'},done:Promise.resolve()};
   this.jobs.set(jobId,row);row.done=Promise.resolve().then(()=>this.run(row));return{status:'started',jobId};
  }catch(e){return failure(e);}
 }
 private owned(jobId:string,owner:PackageSourceOwner):InternalJob{const row=this.jobs.get(jobId);if(!row||!samePackageOwner(row.owner,owner))throw new StoreError('PACKAGE_JOB_UNAVAILABLE');return row;}
 getReadingPackageJob(raw:unknown,owner:PackageSourceOwner):PackageJob|PackageFailure{try{assertJson(raw);return structuredClone(this.owned(jobInput.parse(raw).jobId,owner).job);}catch(e){return failure(e);}}
 async waitForJob(jobId:string,owner:PackageSourceOwner):Promise<PackageJob|PackageFailure>{try{const row=this.owned(jobId,owner);await row.done;return structuredClone(row.job);}catch(e){return failure(e);}}
 async previewReadingPackage(raw:unknown,owner:PackageSourceOwner):Promise<PackagePreview|PackageFailure>{
  const started=await this.beginReadingPackagePreview(raw,owner);if(started.status!=='started')return started;
  const job=await this.waitForJob(started.jobId,owner);if(job.status==='ready'&&job.result?.status==='ready')return job.result;
  if('result'in job&&job.result&&['error','read_only','conflict'].includes(job.result.status))return job.result as PackageFailure;
  return failure(new StoreError(job.status==='cancelled'?'PACKAGE_CANCELLED':'PACKAGE_PREVIEW_FAILED'));
 }
 async cancelReadingPackage(raw:unknown,owner:PackageSourceOwner):Promise<PackageJob|PackageFailure>{
  try{assertJson(raw);const row=this.owned(jobInput.parse(raw).jobId,owner);if(row.job.status==='preparing'||row.job.status==='ready'){row.controller.abort();row.prepared=undefined;row.job.status='cancelled';row.job.message='已取消准备，资料库未改动。';row.job.result=failure(new StoreError('PACKAGE_CANCELLED'));}return structuredClone(row.job);}catch(e){return failure(e);}
 }
 jobForPreview(previewId:string,owner:PackageSourceOwner):string{const row=[...this.jobs.values()].find(r=>r.prepared?.preview.previewId===previewId&&samePackageOwner(r.owner,owner));if(!row)throw new StoreError('PACKAGE_PREVIEW_UNAVAILABLE');return row.job.jobId;}
 /** Main-only commit input; never expose body/buffer/sourcePath through preload. */
 preparedForCommit(previewId:string,owner:PackageSourceOwner):PreparedPackagePreview{
  const row=this.owned(this.jobForPreview(previewId,owner),owner);this.sources.resolve(row.sourceToken,owner);if(row.job.status!=='ready'||!row.prepared)throw new StoreError('PACKAGE_PREVIEW_UNAVAILABLE');return row.prepared;
 }
 /** Synchronous reservation after read-only revalidation; a second caller cannot
  * submit the same pending preview while the first canonical command is running. */
 beginCommit(previewId:string,owner:PackageSourceOwner):void{const row=this.owned(this.jobForPreview(previewId,owner),owner);if(row.job.status!=='ready'||row.controller.signal.aborted)throw new StoreError('PACKAGE_PREVIEW_UNAVAILABLE');row.job.status='committing';row.job.message='正在提交资料包，请等待结果；此时不再撤销已开始的提交。';}
 finishCommit(previewId:string,owner:PackageSourceOwner,result:PackageJob['result']):void{const row=this.owned(this.jobForPreview(previewId,owner),owner);row.job.result=result;row.job.status=result?.status==='imported'||result?.status==='existing'?'completed':'failed';row.job.message=row.job.status==='completed'?'资料包已入库，窗口打开状态单独处理。':'资料包提交尚未确认，请保留原文件和请求标识核对。';}
 /** Still read-only. ImportService must subsequently enforce global CAS under writer. */
 async revalidatePrepared(previewId:string,owner:PackageSourceOwner,expectedProjectRevision:number):Promise<PreparedPackagePreview>{
  const prepared=this.preparedForCommit(previewId,owner),row=this.owned(this.jobForPreview(previewId,owner),owner);
  let actual:ReadReadingPackage;try{actual=await readReadingPackage(prepared.sourcePath,{signal:row.controller.signal});}catch{throw new StoreError(row.controller.signal.aborted?'PACKAGE_CANCELLED':'PACKAGE_SOURCE_CHANGED');}
  if(actual.fingerprint!==prepared.bundle.fingerprint)throw new StoreError('PACKAGE_SOURCE_CHANGED');
  const state=await this.vault.readSnapshot();readable(state);if(state.revision!==prepared.projectRevision||state.revision!==expectedProjectRevision)throw new StoreError('STALE_REVISION');
  if(row.job.status!=='ready'||row.controller.signal.aborted)throw new StoreError('PACKAGE_CANCELLED');return prepared;
 }
 private async run(row:InternalJob):Promise<void>{
  const stop=()=>{if(row.controller.signal.aborted)throw new StoreError('PACKAGE_CANCELLED');};
  const progress=(completedFiles:number,totalFiles:number)=>{if(row.job.status==='preparing'){row.job.completedFiles=completedFiles;row.job.totalFiles=totalFiles;}};
  try{
   stop();readable(await this.vault.readSnapshot());
   const sourcePath=this.sources.resolve(row.sourceToken,row.owner),bundle=await readReadingPackage(sourcePath,{signal:row.controller.signal,onProgress:progress});stop();row.job.message='正在准备原文与独立阅读成果…';
   const contents=await prepareReadingContents(bundle,this.renderers,{signal:row.controller.signal,onProgress:progress});stop();const state=await this.vault.readSnapshot();readable(state);
   const reused=new Map<string,string>(),assets=new AssetStore(this.vault.root);
   for(const[key,paper]of contents.papers){
    const digest=createHash('sha256').update(paper.source).digest('hex'),existing=Object.values(state.entities).find(e=>{
     if(e.entity_type!=='paper_version'||e.lifecycle!=='active')return false;const a=state.entities[e.asset_id];return a?.entity_type==='asset'&&a.lifecycle==='active'&&(paper.format==='pdf'?!e.source_provenance&&a.sha256===digest:e.source_provenance?.format===paper.format&&e.source_provenance.source_sha256===digest);
    });
    if(existing){await assets.verify(state.entities[existing.asset_id] as any);if(existing.source_provenance)await assets.verify(state.entities[existing.source_provenance.source_asset_id] as any);reused.set(key,existing.id);}stop();
   }
   const preview:PackagePreview={status:'ready',previewId:'rpp_'+randomBytes(24).toString('hex'),projectRevision:state.revision,fingerprint:bundle.fingerprint,mode:bundle.manifest.mode,title:bundle.manifest.title,counts:{papers:contents.papers.size,provided:contents.artifacts.size,notProvided:bundle.manifest.artifacts.filter(a=>a.status==='not_provided').length,reusedOriginals:reused.size},warnings:[...contents.warnings,{code:'EXTERNAL_CONTENT_UNREVIEWED',message:'外部成果初始未核验；字节一致不代表论文结论或讲解正确。'}],changes:[...bundle.manifest.papers.map(p=>({artifactKey:p.key,action:reused.has(p.key)?'reuse' as const:'create' as const,message:reused.has(p.key)?'复用当前库中相同原件，保留已有成果。':'登记原文，保留输入文件。'})),...bundle.manifest.artifacts.map(a=>({artifactKey:a.key,action:a.status==='provided'?'create' as const:'not_provided' as const,message:a.status==='provided'?'登记为独立的未核验成果，不覆盖已有编辑。':a.reason!}))]};
   preview.contentSamples=readingPackageSamples(bundle,contents);
   if(bundle.ignoredFiles.length)preview.warnings.push({code:'PACKAGE_IGNORED_FILES',message:`包内另有 ${bundle.ignoredFiles.length} 个未声明文件，将忽略，不自动执行或归入成果。`});
   if(Object.values(state.entities).some(e=>e.entity_type==='reading_package'&&e.origin==='agent_package'&&e.source_bundle_id===bundle.manifest.bundleId))preview.warnings.push({code:'PACKAGE_EXISTING_BUNDLE',message:'库中已有同编号的资料包；采用时须保留旧成果与用户编辑，不自动覆盖。'});
   stop();const prepared={bundle,contents,sourcePath,projectRevision:state.revision,preview,reusedPaperVersionIds:reused};this.preflight?.(prepared,state);stop();row.prepared=prepared;row.job.status='ready';row.job.message='预览已准备，尚未写入资料库。';row.job.result=preview;
  }catch(e){row.prepared=undefined;row.job.status=row.controller.signal.aborted?'cancelled':'failed';row.job.result=failure(row.controller.signal.aborted?new StoreError('PACKAGE_CANCELLED'):e);row.job.message=row.job.result.message;}
 }
}

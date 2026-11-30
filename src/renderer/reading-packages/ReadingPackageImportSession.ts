import type {ReadingPackageApi,PackagePreview,PackageJob,PackageFailure,PackageCommitRequest,PackageCommitResult} from '../../shared/reading-package-api';
type Phase='idle'|'choosing'|'preparing'|'ready'|'committing'|'completed'|'cancelled'|'error';
export interface ReadingImportState{phase:Phase;job:PackageJob|null;preview:PackagePreview|null;result:PackageCommitResult|null;failure:PackageFailure|null;message:string;request:PackageCommitRequest|null}
const initial=():ReadingImportState=>({phase:'idle',job:null,preview:null,result:null,failure:null,message:'',request:null});
/** UI state is not an authority for imported content. Retrying keeps the original
 * request tuple so a lost ACK cannot silently import a second copy.
 */
export class ReadingPackageImportSession{
 private state=initial();private listeners=new Set<()=>void>();private timer:ReturnType<typeof setTimeout>|null=null;private epoch=0;private alive=true;private starting=false;
 constructor(private api:ReadingPackageApi,private options:{pollMs?:number;onComplete?:(r:PackageCommitResult)=>void|Promise<void>}={}){}
 get=()=>this.state;
 subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn);};};
 activate(){this.alive=true;}
 private set(patch:Partial<ReadingImportState>){if(!this.alive)return;this.state={...this.state,...patch};for(const l of this.listeners)l();}
 private technical(code:string,message:string):PackageFailure{return{status:'error',code,message,nextAction:'保留当前请求与原文件，核对后重试。'};}
 private fail(f:PackageFailure){this.set({phase:'error',failure:f,message:f.message});}
 async choose(kind:'file'|'directory'='file'){
  if(this.starting||['choosing','preparing','ready','committing'].includes(this.state.phase))return;
  this.starting=true;this.set({...initial(),phase:'choosing',message:'请选择含 manifest.json 的论文成果包。'});
  try{const chosen=await this.api.chooseReadingPackage({kind});if(!this.alive)return;if(chosen.status==='cancelled'){this.set({phase:'idle',message:'已取消选择，资料库未改动。'});return;}if(chosen.status!=='selected'){this.fail(chosen);return;}await this.start(chosen.sourceToken);}catch{this.fail(this.technical('PACKAGE_CHOOSE_FAILED','未能选择论文成果包，资料库未改动。'));}finally{this.starting=false;}
 }
 async drop(files:File[]){
  if(this.starting||['choosing','preparing','ready','committing'].includes(this.state.phase))return;this.starting=true;this.set({...initial(),phase:'choosing'});
  try{const r=await this.api.importDroppedReadingPackage(files);if(!this.alive)return;if(r.status!=='selected'){this.fail(r);return;}await this.start(r.sourceToken);}catch{this.fail(this.technical('PACKAGE_DROP_FAILED','请一次拖入一个真实本地论文包文件或目录。'));}finally{this.starting=false;}
 }
 private async start(sourceToken:string){
  const epoch=++this.epoch;this.set({...initial(),phase:'preparing',message:'正在检查并准备，尚未写入资料库…'});
  const started=await this.api.beginReadingPackagePreview({sourceToken});
  if(!this.alive||epoch!==this.epoch){if(started.status==='started')await this.api.cancelReadingPackage({jobId:started.jobId}).catch(()=>undefined);return;}
  if(started.status!=='started'){this.fail(started);return;}
  this.set({job:{jobId:started.jobId,status:'preparing',completedFiles:0,totalFiles:null,message:'正在检查文件…'}});await this.poll(started.jobId,epoch);
 }
 private async poll(jobId:string,epoch:number){
  if(!this.alive||epoch!==this.epoch)return;
  try{const r=await this.api.getReadingPackageJob({jobId});if(!this.alive||epoch!==this.epoch)return;
   if(!('jobId'in r)){this.fail(r);return;}this.set({job:r,message:r.message});
   if(r.status==='ready'&&r.result?.status==='ready'){this.set({phase:'ready',preview:r.result,message:'检查完成，确认后才会入库。'});return;}
   if(r.status==='cancelled'){this.set({phase:'cancelled',message:'已取消，资料库未改动。'});return;}
   if(r.status==='failed'){this.fail(r.result&&'code'in r.result?r.result:this.technical('PACKAGE_PREVIEW_FAILED',r.message));return;}
   this.timer=setTimeout(()=>{void this.poll(jobId,epoch);},this.options.pollMs??250);
  }catch{if(this.alive&&epoch===this.epoch)this.fail(this.technical('PACKAGE_STATUS_UNCONFIRMED','未能读取准备进度，请保留窗口并重试读取；尚未发出导入确认。'));}
 }
 async retryStatus(){if(this.state.job&&this.state.phase==='error'&&!this.state.request){this.set({phase:'preparing',failure:null});await this.poll(this.state.job.jobId,this.epoch);}}
 async cancel(){
  if(this.state.phase==='committing')return;
  const job=this.state.job;if(!job){if(this.state.phase==='preparing'){this.epoch++;this.set({phase:'cancelled',message:'已取消，资料库未改动。'});}return;}
  try{const r=await this.api.cancelReadingPackage({jobId:job.jobId});if(!this.alive)return;if('jobId'in r&&r.status==='cancelled'){this.epoch++;if(this.timer)clearTimeout(this.timer);this.set({phase:'cancelled',preview:null,job:r,message:'已取消，资料库未改动。'});}else if('code'in r)this.fail(r);else this.set({job:r,message:r.message});}catch{this.fail(this.technical('PACKAGE_CANCEL_UNCONFIRMED','取消结果尚未确认，请重试取消或读取状态。'));}
 }
 async commit(){
  if(this.state.phase==='committing'||(!this.state.preview&&!this.state.request))return;
  const request=this.state.request??{previewId:this.state.preview!.previewId,requestId:'pkgreq_'+crypto.randomUUID().replaceAll('-',''),expectedProjectRevision:this.state.preview!.projectRevision};
  this.set({phase:'committing',request,failure:null,message:'正在入库，请等待结果；不重复创建请求。'});
  try{const r=await this.api.commitReadingPackage(request);if(!this.alive)return;
   if(r.status==='imported'||r.status==='existing'){this.set({phase:'completed',result:r,message:r.status==='existing'?'已在库中，保留已有正文与用户修改。':'资料包已入库，原文件保留。'});try{await this.options.onComplete?.(r);}catch{this.set({message:'资料包已入库，目录刷新尚未确认；请刷新资料列表，勿重复导入。'});}return;}
   this.fail('code'in r?r:this.technical('PACKAGE_COMMIT_UNCONFIRMED','导入结果格式尚未确认，请保留原请求核对。'));
  }catch{this.fail(this.technical('PACKAGE_COMMIT_UNCONFIRMED','导入回执尚未确认；请用原请求重试核对，不要重新生成请求。'));}
 }
 dispose(){this.alive=false;this.epoch++;if(this.timer)clearTimeout(this.timer);const job=this.state.job;if(job&&['preparing','ready'].includes(this.state.phase))void this.api.cancelReadingPackage({jobId:job.jobId}).catch(()=>undefined);this.listeners.clear();}
}

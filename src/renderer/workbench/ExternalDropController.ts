import type {ImportBatchSnapshot} from '../../shared/import-api';
import type {PaperAsset} from '../../shared/workspace-api';
import {isValidEntityId} from '../../shared/domain';

export interface DropWorkspaceIdentity{instance:string;projectKey:string;workspaceId:string}
type Point={x:number;y:number};
export interface ExternalDropPorts{
 context():DropWorkspaceIdentity;toCanvas(point:Point):Point;
 start(files:File[]):Promise<ImportBatchSnapshot>;
 wait(jobId:string,onProgress:(batch:ImportBatchSnapshot)=>void):Promise<ImportBatchSnapshot>;
 cancel(jobId:string):Promise<ImportBatchSnapshot>;
 place(paper:PaperAsset,point:Point):Promise<{status:'placed'|'pending_layout'|'error'}>;
 previewPackage(files:File[]):Promise<{status:'preview'|'error'}>;
 onProgress?:(batch:ImportBatchSnapshot)=>void;
}
export type ExternalDropResult={status:'error';message:string}|{status:'package_preview';message:string}|{status:'completed'|'saved_not_opened'|'cancelled';batch:ImportBatchSnapshot;placed:number;message:string};
function same(a:DropWorkspaceIdentity,b:DropWorkspaceIdentity){return a.instance===b.instance&&a.projectKey===b.projectKey&&a.workspaceId===b.workspaceId;}
function point(p:Point):Point{if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)||Math.abs(p.x)>1e7||Math.abs(p.y)>1e7)throw Error('INVALID_DROP_POINT');return{x:p.x,y:p.y};}
function validPaper(p:PaperAsset|undefined):p is PaperAsset{return Boolean(p&&[p.paperId,p.paperVersionId,p.assetId].every(isValidEntityId)&&/^[a-f0-9]{64}$/.test(p.sha256)&&Number.isSafeInteger(p.pageCount)&&p.pageCount>0);}
/** Orchestration only. Native File import, package preview, canonical writes and
 * real image/PDF view registration remain the production host ports' responsibility.
 */
export class ExternalDropController{
 private busy=false;private jobId:string|null=null;private cancelWanted=false;
 constructor(private ports:ExternalDropPorts){}
 async cancel():Promise<void>{this.cancelWanted=true;if(this.jobId)this.ports.onProgress?.(await this.ports.cancel(this.jobId));}
 async drop(input:{files:File[];screenPoint:Point;directory?:boolean}):Promise<ExternalDropResult>{
  if(this.busy)return{status:'error',message:'正在处理上一批拖入，请等待结果后再放置。'};
  if(!Array.isArray(input.files)||input.files.length<1||input.files.length>100||input.files.some(f=>!f||typeof f.name!=='string'||!f.name))return{status:'error',message:'请拖入1至100个真实本地文件。'};
  const files=[...input.files],hasBundle=input.directory||files.some(f=>/\.(?:paperbus-reading|zip)$/i.test(f.name));
  if(hasBundle&&files.length!==1)return{status:'error',message:'请把论文成果包与散文件分批拖入，每次预览一个包。'};
  this.busy=true;this.cancelWanted=false;let placed=0,batch:ImportBatchSnapshot|null=null;
  try{
   const context={...this.ports.context()},canvasPoint=point(this.ports.toCanvas(point(input.screenPoint)));
   if(hasBundle){const r=await this.ports.previewPackage(files);return r.status==='preview'?{status:'package_preview',message:'论文包已进入预览；确认入库后保留在资料库，不自动打开全部成果。'}:{status:'error',message:'论文包预览未开始，请保留原文件重试。'};}
   batch=structuredClone(await this.ports.start(files));this.jobId=batch.job_id;
   if(!batch||typeof batch.job_id!=='string'||!batch.job_id||!Array.isArray(batch.items)||batch.items.length>100)throw Error('INVALID_DROP_RECEIPT');
   if(this.cancelWanted)await this.ports.cancel(batch.job_id);
   if(batch.status==='running')batch=structuredClone(await this.ports.wait(batch.job_id,b=>this.ports.onProgress?.(structuredClone(b))));
   if(batch.job_id!==this.jobId||batch.status==='running')throw Error('DROP_RECEIPT_UNCONFIRMED');
   this.ports.onProgress?.(structuredClone(batch));
   const succeeded=batch.items.filter(item=>(item.status==='imported'||item.status==='duplicate')&&item.paper),saved=succeeded.length;
   if(this.cancelWanted||!same(context,this.ports.context()))return{status:saved?'saved_not_opened':'cancelled',batch,placed:0,message:saved?'已有资料入库或已存在，但未在变化后的工作区自动打开；请从资料库找回。':'已取消等待项，没有创建视图。'};
   let unconfirmed=false;
   for(const item of succeeded){
    if(this.cancelWanted||!same(context,this.ports.context())){unconfirmed=true;break;}
    if(!validPaper(item.paper)){unconfirmed=true;continue;}
    const position={x:canvasPoint.x+(placed%4)*36,y:canvasPoint.y+Math.floor(placed/4)*36+(placed%4)*24},r=await this.ports.place(structuredClone(item.paper),position);
    if(r.status==='placed')placed++;else{unconfirmed=true;if(r.status==='pending_layout')break;}
   }
   return{status:unconfirmed?'saved_not_opened':'completed',batch,placed,message:unconfirmed?'原件导入回执已保留，部分视图或布局未确认；请从资料库查看，不要重复导入。':`已打开 ${placed} 个独立视图；失败与取消项请查看逐项回执，原文件保留。`};
  }catch{return batch?{status:'saved_not_opened',batch,placed,message:'导入或视图结果尚未全部确认，请保留回执并从资料库核对，不要重复生成请求。'}:{status:'error',message:'拖入尚未取得导入回执，请核对资料库和原文件后再试。'};}
  finally{this.busy=false;this.jobId=null;}
 }
}

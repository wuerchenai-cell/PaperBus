import {captureRecoveredResearchPackage,captureHistoricalResearchRecovery,inspectHistoricalResearchRecovery,type HistoricalRecoveryCandidate} from './VerifiedRecoveryPackage';
import {readBoundedFile} from '../store/bounded-file';
import {VerifiedRecoveryExportSchema,VerifiedRecoveryRestoreSchema,type VerifiedRecoveryExportResult} from '../../shared/verified-recovery-api';
import {publishExportFile} from '../export/publish-export-file';
import {checkedExportTarget} from '../export/export-target';
import {cleanupExportTemporary,verifyExportFile} from '../export/export-file-io';
import{lstat,open}from'node:fs/promises';import path from'node:path';import{randomUUID}from'node:crypto';import{z}from'zod';
import{captureResearchPackage,restoreResearchPackage,requirePlainParent,validateResearchProjectForOpen}from'./ResearchPackageStore';import{decodeResearchPackage,PACKAGE_LIMITS}from'./ResearchPackage';import{digest}from'../store/storage-io';
import type{ExportPackageResult,RestorePackageResult,OpenProjectResult,PackageFailure}from'../../shared/research-package-api';
export interface PackageDialogs{savePackage(purpose?:'recovery'):Promise<string|null>;choosePackage():Promise<string|null>;chooseParent():Promise<string|null>;chooseProject():Promise<string|null>}
export type LaunchProject=(root:string)=>Promise<void>;
const HistoricalRecoveryIdentity=z.object({commitId:z.string().regex(/^c_[a-f0-9]{32}$/),sha256:z.string().regex(/^[a-f0-9]{64}$/)});
const RestoreRequest=z.object({restore_id:z.string().regex(/^[a-f0-9]{32}$/)}).strict();
function inside(root:string,file:string){const relative=path.relative(root,file);return!relative||!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative);}
const PACKAGE_FAILURE_GUIDANCE:Readonly<Record<string,string>>={
 RECOVERY_STATE_CHANGED:'可恢复提交已变化，未生成副本；请重新检查项目健康并确认修订。',
 RECOVERY_NOT_REQUIRED:'当前提交已可正常读取，无需从上一提交恢复；请刷新健康状态或使用正常项目备份。',
 RECOVERY_EXPORT_EXPIRED:'这份导出登记已过期。文件保留，可用“从已有研究包恢复”重新选择它。',
 RECOVERY_EXPORT_CHANGED:'导出的恢复包已被改变，未恢复。请保留文件并重新核对，不覆盖原项目。',
 EEXIST:'目标文件已存在，请另存新文件名，原文件未覆盖。',
 PACKAGE_BUSY:'已有项目操作正在进行，请先完成或取消。',
 PACKAGE_LIMIT_EXCEEDED:'项目超过此版研究包容量上限，原项目保持。',
 PACKAGE_INPUT_CHANGED:'读取期间研究包已变化，未恢复。请等待复制或下载结束，再选择完整的研究包重试；原项目保持。',
 PACKAGE_OUTPUT_VERIFY_FAILED:'研究包已尝试写入，但输出核验未通过。请核对所选目标文件，再选择新文件名重新导出；原项目保持。',
 INVALID_PACKAGE_CONTAINER:'所选文件不是可识别的研究包；请重新选择由 PaperBus 导出的 .paperbus 文件，原项目和输入文件保持。',
 INVALID_PACKAGE_REQUEST:'项目操作参数，或项目 / 研究包的数据格式或版本不受当前版本支持；请核对所选项目、文件来源和软件版本后重试，原项目和输入文件保持。',
 INVALID_PACKAGE_INPUT:'所选研究包不是可读取的普通文件，或超过容量上限；请选择完整的本地 .paperbus 文件，原项目和输入文件保持。',
 PACKAGE_ENTRY_MISMATCH:'研究包完整性校验失败；请重新取得完整研究包后重试，原项目和输入文件保持。',
 INVALID_PACKAGE_PATH:'研究包或目标含不允许的文件路径，已拒绝操作；请重新选择正常研究包和本地目标，原项目和输入文件保持。',
 DUPLICATE_PACKAGE_PATH:'研究包包含重复的文件路径，已拒绝恢复；请重新导出一份完整研究包，原项目和输入文件保持。',
 PACKAGE_INSIDE_CURRENT_VAULT:'研究包不能导出到当前项目内部；请选择当前项目目录外的新文件名，原项目保持。',
 RESTORE_INSIDE_CURRENT_VAULT:'不能在当前项目内部恢复研究包；请选择当前项目目录外的父目录，软件会新建恢复项目，原项目保持。',
 RESTORE_LINK_NOT_ALLOWED:'所选位置不是允许的实际目录，已拒绝操作；请选择不含链接的本地文件夹后重试，原项目保持。',
 RESTORE_DESTINATION_EXISTS:'恢复目标已存在，原目录不会覆盖；请选择其他父目录后重试，原项目保持。',
 EACCES:'无法访问所选文件或目录；请检查访问权限，或选择其他可写位置后重试，原项目保持。',
 EPERM:'所选文件操作未获允许；请检查访问权限或文件占用后重试，原项目保持。',
 ENOSPC:'目标磁盘空间不足；请释放空间或选择其他磁盘后重试，原项目保持。',
};
function failure(error:unknown,partial?:string):PackageFailure{const code=error instanceof z.ZodError?'INVALID_PACKAGE_REQUEST':String((error as NodeJS.ErrnoException).code||(error as Error).message||'PACKAGE_FAILED'),reason=Object.hasOwn(PACKAGE_FAILURE_GUIDANCE,code)?PACKAGE_FAILURE_GUIDANCE[code]:undefined;return{status:'error',code,message:reason?reason+(partial?' 恢复尚未完成，新目录保留供排查。':''):partial?'恢复未完成，新目录保留供排查，当前项目未改。':'项目操作尚未完成，当前项目和输入文件保持，请检查选择后重试。',...(partial?{partial_project_path:partial}:{})};}
async function packageTarget(root:string,file:string,restoring=false):Promise<string>{
 try{return await checkedExportTarget(root,file);}
 catch(error){
  const code=(error as NodeJS.ErrnoException).code||(error as Error).message;
  if(code==='EXPORT_INSIDE_VAULT')throw Error(restoring?'RESTORE_INSIDE_CURRENT_VAULT':'PACKAGE_INSIDE_CURRENT_VAULT');
  if(code==='EXPORT_LINK_NOT_ALLOWED')throw Error('RESTORE_LINK_NOT_ALLOWED');
  if(code==='INVALID_EXPORT_PATH')throw Error('INVALID_PACKAGE_PATH');
  throw error;
 }
}
async function packageInput(file:string,expectedBytes:number,changedCode:string):Promise<Buffer>{
 try{return await readBoundedFile(file,PACKAGE_LIMITS.packedBytes,expectedBytes);}
 catch(error){
  if(['FILE_CHANGED','FILE_READ_LIMIT'].includes((error as NodeJS.ErrnoException).code??''))throw Error(changedCode);
  throw error;
 }
}
async function publish(root:string,chosen:string,data:Buffer){
 if(!path.isAbsolute(chosen)||chosen.includes('\0'))throw Error('INVALID_PACKAGE_PATH');
 const selected=path.resolve(/\.paperbus$/i.test(chosen)?chosen:chosen+'.paperbus');
 if(inside(root,selected))throw Error('PACKAGE_INSIDE_CURRENT_VAULT');
 await requirePlainParent(path.dirname(selected));
 const file=await packageTarget(root,selected);
 try{await lstat(file);throw Object.assign(Error('EEXIST'),{code:'EEXIST'});}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 const temporary=path.join(path.dirname(file),'.paperbus-bundle-'+randomUUID()+'.tmp');
 try{
  const handle=await open(temporary,'wx');try{await handle.writeFile(data);await handle.sync();}finally{await handle.close();}
  await publishExportFile(temporary,file);
  try{await verifyExportFile(file,data.length,digest(data));}
  catch(error){if((error as Error).message==='EXPORT_VERIFY_FAILED')throw Error('PACKAGE_OUTPUT_VERIFY_FAILED');throw error;}
  return file;
 }finally{await cleanupExportTemporary(temporary);}
}
export class ResearchPackageService{
 private recoveryExports=new Map<string,{file:string;bytes:number;sha256:string}>();
 private busy=false;private restored=new Map<string,string>();private requested=new Set<string>();
 constructor(private readonly root:string,private readonly dialogs:PackageDialogs,private readonly launch:LaunchProject){}
 async export():Promise<ExportPackageResult>{if(this.busy)return failure(Error('PACKAGE_BUSY'));this.busy=true;try{const chosen=await this.dialogs.savePackage();if(chosen===null)return{status:'cancelled'};const packed=await captureResearchPackage(this.root),file=await publish(this.root,chosen,packed.bytes);return{status:'exported',file_path:file,bytes:packed.bytes.length,sha256:digest(packed.bytes),summary:packed.summary};}catch(error){return failure(error);}finally{this.busy=false;}}
 async exportVerifiedRecovery(raw:unknown):Promise<VerifiedRecoveryExportResult>{
  if(this.busy)return failure(Error('PACKAGE_BUSY'));this.busy=true;
  try{const r=VerifiedRecoveryExportSchema.parse(raw),chosen=await this.dialogs.savePackage('recovery');if(chosen===null)return{status:'cancelled'};
   const packed=await captureRecoveredResearchPackage(this.root,r.expectedCommitId),file=await publish(this.root,chosen,packed.bytes),id=randomUUID().replaceAll('-',''),sha256=digest(packed.bytes);
   while(this.recoveryExports.size>=4)this.recoveryExports.delete(this.recoveryExports.keys().next().value!);
   this.recoveryExports.set(id,{file,bytes:packed.bytes.length,sha256});return{status:'exported',export_id:id,file_path:file,bytes:packed.bytes.length,sha256,summary:packed.summary,excluded_state:packed.excludedState};
  }catch(error){return failure(error);}finally{this.busy=false;}
 }
 async restoreVerifiedRecovery(raw:unknown):Promise<RestorePackageResult>{
  if(this.busy)return failure(Error('PACKAGE_BUSY'));this.busy=true;
  try{const r=VerifiedRecoveryRestoreSchema.parse(raw),record=this.recoveryExports.get(r.export_id);if(!record)throw Error('RECOVERY_EXPORT_EXPIRED');
   await requirePlainParent(path.dirname(record.file));const data=await packageInput(record.file,record.bytes,'RECOVERY_EXPORT_CHANGED');if(digest(data)!==record.sha256)throw Error('RECOVERY_EXPORT_CHANGED');
   return await this.restoreBytes(data);
  }catch(error){return failure(error);}finally{this.busy=false;}
 }

 async inspectHistoricalRecovery():Promise<HistoricalRecoveryCandidate|null>{
  return inspectHistoricalResearchRecovery(this.root);
 }
 async restoreHistoricalRecovery(request:unknown):Promise<RestorePackageResult>{
  if(this.busy)return failure(Error('PACKAGE_BUSY'));
  this.busy=true;
  try {
   const identity=HistoricalRecoveryIdentity.parse(request);
   return await this.restoreBytes(await captureHistoricalResearchRecovery(this.root,identity));
  } catch(error) { return failure(error); }
  finally { this.busy=false; }
 }
 private async restoreBytes(data:Buffer):Promise<RestorePackageResult>{
  let target:string|undefined;
  try{await decodeResearchPackage(data);const selected=await this.dialogs.chooseParent();if(selected===null)return{status:'cancelled'};const parent=await requirePlainParent(selected);if(inside(this.root,parent))throw Error('RESTORE_INSIDE_CURRENT_VAULT');
   target=await packageTarget(this.root,path.join(parent,'PaperBus-恢复-'+new Date().toISOString().replace(/[-:TZ.]/g,'').slice(0,14)+'-'+randomUUID().slice(0,8)),true);const summary=await restoreResearchPackage(data,target),id=randomUUID().replaceAll('-','');this.restored.set(id,target);return{status:'restored',restore_id:id,project_path:target,summary};
  }catch(error){let partial:string|undefined;if(target)try{if((await lstat(target)).isDirectory())partial=target;}catch{}return failure(error,partial);}
 }
 async restore():Promise<RestorePackageResult>{
  if(this.busy)return failure(Error('PACKAGE_BUSY'));this.busy=true;
  try{const chosen=await this.dialogs.choosePackage();if(chosen===null)return{status:'cancelled'};const stat=await lstat(chosen);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>PACKAGE_LIMITS.packedBytes)throw Error('INVALID_PACKAGE_INPUT');return await this.restoreBytes(await packageInput(chosen,stat.size,'PACKAGE_INPUT_CHANGED'));
  }catch(error){return failure(error);}finally{this.busy=false;}
 }
 async openRestored(raw:unknown):Promise<OpenProjectResult>{
  if(this.busy)return failure(Error('PACKAGE_BUSY'));this.busy=true;try{const request=RestoreRequest.parse(raw),root=this.restored.get(request.restore_id);if(!root)throw Error('UNKNOWN_RESTORE_ID');if(this.requested.has(request.restore_id))throw Error('PROJECT_ALREADY_REQUESTED');await requirePlainParent(root);await validateResearchProjectForOpen(root);await this.launch(root);this.requested.add(request.restore_id);return{status:'requested',project_path:root};}catch(error){return failure(error);}finally{this.busy=false;}
 }
 async openExisting():Promise<OpenProjectResult>{
  if(this.busy)return failure(Error('PACKAGE_BUSY'));this.busy=true;try{const selected=await this.dialogs.chooseProject();if(selected===null)return{status:'cancelled'};const root=await requirePlainParent(selected);await validateResearchProjectForOpen(root);await this.launch(root);return{status:'requested',project_path:root};}catch(error){return failure(error);}finally{this.busy=false;}
 }
}

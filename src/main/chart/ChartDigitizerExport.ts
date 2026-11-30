/** T17/§13.1：图表取数导出（CSV/JSON）。文件名与正文强制携带“图像近似数字化”标记；
 * choosePath 由 application 注入（真实另存对话框），本模块不直接依赖 Electron。 */
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {checkedExportTarget} from '../export/export-target';
import {publishVerifiedExport} from '../export/export-file-io';
import type{ChartDigitizerService}from'./ChartDigitizerService';
import type{DigitizerExportFormat,DigitizerExportResult}from'../../shared/chart-digitizer-api';

export class ChartDigitizerExporter{
 private busy=false;
 constructor(private readonly service:ChartDigitizerService){}
 async export(raw:unknown,choosePath:(info:{recordId:string;format:DigitizerExportFormat;fileName:string})=>Promise<string|null>):Promise<DigitizerExportResult>{
  if(this.busy)return{status:'error',message:'已有图表另存窗口，请先完成或取消。'};
  this.busy=true;
  try{
   const req=raw as{recordId?:unknown;format?:unknown;expectedRevision?:unknown};
   if(typeof req?.recordId!=='string'||req.recordId.length<1||(req.format!=='csv'&&req.format!=='json'))return{status:'error',message:'导出参数不完整或格式不受支持，原记录保持。'};
   if(req.expectedRevision!==undefined&&(!Number.isSafeInteger(req.expectedRevision)||Number(req.expectedRevision)<1))return{status:'error',message:'取数修订无法核对，请重新加载已保存记录后导出。'};
   const list=await this.service.list();
   if(list.status!=='ready')return{status:'error',message:list.message};
   const record=list.snapshot.records.find(r=>r.id===req.recordId);
   if(!record)return{status:'error',message:'取数记录不存在或尚未保存，请先保存再导出。'};
   if(req.expectedRevision!==undefined&&record.revision!==req.expectedRevision)return{status:'error',message:'当前取数记录已有其他修订，请核对并重新加载后导出；本地点集保持。'};
   const safe=record.title.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/g,'').slice(0,80)||'图表取数';
   const fileName='PaperBus-图表取数-'+safe+'-图像近似数字化.'+req.format;
   const target=await choosePath({recordId:record.id,format:req.format,fileName});
   if(!target)return{status:'cancelled',message:'已取消另存，原取数记录保持。'};
   if(typeof target!=='string'||!path.isAbsolute(target)||target.includes('\0'))throw Error('INVALID_EXPORT_PATH');
   const chosen=path.extname(target)?target:target+'.'+req.format;
   if(path.extname(chosen).toLowerCase()!=='.'+req.format)throw Error('EXPORT_EXTENSION_MISMATCH');
   const file=await checkedExportTarget(this.service.exportRoot,path.resolve(chosen));
   const latest=await this.service.list();
   if(latest.status!=='ready'||!isDeepStrictEqual(latest.snapshot.records.find(r=>r.id===record.id),record))throw Error('CHART_CHANGED_DURING_EXPORT');
   const bytes=Buffer.from(req.format==='csv'?this.service.buildCsv(record):JSON.stringify(this.service.buildExportJson(record,new Date().toISOString()),null,2)+'\n','utf8');
   await publishVerifiedExport(file,bytes,'digitizer');
   return{status:'saved',path:file,message:'已另存（图像近似数字化，非作者原始数据）。'};
  }catch(error){
   const value=(error as NodeJS.ErrnoException).code??(error as Error).message,code=typeof value==='string'&&/^[A-Z0-9_]{1,80}$/.test(value)?value:'CHART_EXPORT_FAILED';
   const message=code==='EEXIST'?'目标文件已存在，原文件未覆盖；请选择新文件名。':code==='CHART_CHANGED_DURING_EXPORT'?'选择文件期间取数记录已变化，请核对后重新导出。':code==='EXPORT_INSIDE_VAULT'?'请将图表取数结果另存到资料库以外，原记录保持。':'图表导出尚未确认，请核对目标文件，再选择新文件名重试；原记录保持。';
   return{status:'error',message:message+'（'+code+'）'};
  }finally{this.busy=false;}
 }
}

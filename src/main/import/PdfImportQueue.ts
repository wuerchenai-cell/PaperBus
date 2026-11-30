import {pdfImportFailureMessage} from './pdf-import-failure';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { PaperAsset, WorkspaceSnapshot } from '../../shared/workspace-api';
import type { ImportBatchItem, ImportBatchSnapshot } from '../../shared/import-api';

export interface ImportWorkspace {snapshot():Promise<WorkspaceSnapshot>;importPdfFile(file:string):Promise<PaperAsset>;importDocumentFile?(file:string):Promise<PaperAsset>}
const fileName=(file:string)=>path.win32.basename(path.posix.basename(file)).replace(/[\u0000-\u001f\u007f]/g,'�');
function validPaper(value:unknown):value is PaperAsset {
  if(!value||typeof value!=='object')return false;
  const paper=value as PaperAsset;
  return [paper.paperId,paper.paperVersionId,paper.assetId].every(id=>typeof id==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{0,127}$/.test(id))&&
    typeof paper.sha256==='string'&&/^[a-f0-9]{64}$/.test(paper.sha256)&&typeof paper.fileName==='string'&&paper.fileName.length>0&&
    Number.isInteger(paper.pageCount)&&paper.pageCount>0;
}
function registeredPapers(value:WorkspaceSnapshot):PaperAsset[] {
  if(!value||!Array.isArray(value.papers)||!value.papers.every(validPaper))throw new Error('Invalid workspace snapshot');
  return value.papers;
}
/** One main-process batch at a time. Cancellation never aborts an active store commit. */
export class PdfImportQueue {
  private current:ImportBatchSnapshot|null=null;
  private pending:Promise<void>=Promise.resolve();
  constructor(private readonly workspace:ImportWorkspace,private readonly options:{acceptDocuments?:boolean}={}){}
  start(files:string[]):ImportBatchSnapshot {
    if(this.current?.status==='running')throw new Error('An import batch is still running');
    if(!Array.isArray(files)||files.length<1||files.length>100||files.some(file=>typeof file!=='string'||!file.trim()||file.length>32767||file.includes('\0')||!path.isAbsolute(file)))throw new Error('Select between 1 and 100 absolute file paths');
    const selected=[...files],jobId='import_'+randomUUID().replaceAll('-','');
    const batch:ImportBatchSnapshot={job_id:jobId,status:'running',items:selected.map((file,index)=>({id:jobId+'_'+(index+1),file_name:fileName(file),status:'queued'})),total:selected.length,finished:0,cancel_requested:false};
    this.current=batch;
    // Let the caller receive the initial queued snapshot and cancel before work begins.
    this.pending=Promise.resolve().then(()=>this.run(batch,selected));
    return this.status(jobId);
  }
  status(jobId:string):ImportBatchSnapshot {if(!this.current||this.current.job_id!==jobId)throw new Error('Unknown import job');return structuredClone(this.current);}
  cancel(jobId:string):ImportBatchSnapshot {
    this.status(jobId);
    const batch=this.current!;
    if(batch.status==='running'){
      batch.cancel_requested=true;
      for(const item of batch.items)if(item.status==='queued')item.status='cancelled';
      this.countFinished(batch);
    }
    return this.status(jobId);
  }
  /** Also useful to close the app only after this queue's active import has settled. */
  ready():Promise<void>{return this.pending;}
  private countFinished(batch:ImportBatchSnapshot):void {
    batch.finished=batch.items.filter(item=>item.status!=='queued'&&item.status!=='importing').length;
  }
  private async importOne(batch:ImportBatchSnapshot,item:ImportBatchItem,file:string):Promise<void> {
    item.status='importing';
    let before:PaperAsset[];
    try{before=structuredClone(registeredPapers(await this.workspace.snapshot()));}
    catch{item.status=batch.cancel_requested?'cancelled':'error';if(item.status==='error')item.message='无法读取文献库状态，此文件尚未开始导入。';return;}
    // A cancellation can arrive while the preflight snapshot is pending.
    if(batch.cancel_requested){item.status='cancelled';return;}
    let paper:PaperAsset;
    try{
      paper=await(this.options.acceptDocuments&&this.workspace.importDocumentFile?this.workspace.importDocumentFile(file):this.workspace.importPdfFile(file));
      if(!validPaper(paper))throw new Error('Invalid imported paper');
    }catch(error){item.status='error';const specific=pdfImportFailureMessage(error);if(specific){item.message=specific;return;}const code=(error as{code?:string}).code;item.message=code==='DOCX_UNSUPPORTED_CONTENT'?'此DOCX含暂不支持的公式、图表、页眉页脚或嵌入对象，请从Word导出PDF后导入；原文件未改。':code==='DOCX_EXTERNAL_RESOURCE'?'此DOCX引用外部图片或文件，请先嵌入资源或导出PDF；原文件未改。':code?.startsWith('DOCX_')||code==='INVALID_DOCX_SOURCE'?'DOCX未生成完整阅读副本，请检查文档是否损坏、加密或超出限制；原文件未改。':code?.startsWith('MARKDOWN_')?'Markdown阅读副本未完成，请检查格式/大小或重试，原文未改。':code==='TEXT_REQUIRES_UTF8'?'此文本不是有效UTF-8，请另存为UTF-8 TXT后导入，原文件未改。':code?.startsWith('TEXT_')||code==='INVALID_TEXT_SOURCE'?'文本未能生成阅读副本，请检查纯文本编码、大小或稍后重试，原文件未改。':code==='IMAGE_ORIENTATION_REQUIRES_NORMALIZATION'?'图像含旋转或镜像标记，请先导出正向图片后导入，原文件未改。':code==='UNSUPPORTED_DOCUMENT_FORMAT'?'本版原件支持 PDF、PNG、JPEG 和 UTF-8 TXT / Markdown、DOCX，请选择支持的格式。':'导入失败，请检查文件是否损坏、加密或超过大小/像素限制。';return;}
    // From here cancellation cannot change the actual import result.
    try{
      const after=registeredPapers(await this.workspace.snapshot());
      if(!after.some(registered=>registered.paperVersionId===paper.paperVersionId&&registered.assetId===paper.assetId&&registered.sha256===paper.sha256))throw new Error('Import not registered');
      item.paper={paperId:paper.paperId,paperVersionId:paper.paperVersionId,assetId:paper.assetId,sha256:paper.sha256,fileName:fileName(paper.fileName),pageCount:paper.pageCount,...(paper.source?{source:structuredClone(paper.source)}:{})};
      item.status=before.some(existing=>this.options.acceptDocuments?existing.paperVersionId===paper.paperVersionId:existing.sha256===paper.sha256||existing.assetId===paper.assetId)?'duplicate':'imported';
    }catch{item.status='error';item.message='导入已返回，但未能确认文献登记；请刷新文献库核对后重试。';}
  }
  private async run(batch:ImportBatchSnapshot,files:string[]):Promise<void> {
    try{
      for(let index=0;index<batch.items.length;index++){
        const item=batch.items[index];
        if(item.status!=='queued')continue;
        if(batch.cancel_requested){item.status='cancelled';this.countFinished(batch);continue;}
        await this.importOne(batch,item,files[index]);
        this.countFinished(batch);
      }
    }catch{
      for(const item of batch.items)if(item.status==='queued'||item.status==='importing'){item.status='error';item.message='队列未能完成此文件，请保留原文件并重试。';}
    }finally{
      this.countFinished(batch);
      batch.status=batch.items.some(item=>item.status==='cancelled')?'cancelled':'completed';
    }
  }
}

import {randomUUID} from 'node:crypto';
import {EvidenceQuestionService} from './EvidenceQuestionService';
import {digest,StoreError} from '../store/storage-io';
import {assertJson} from '../../shared/workspace';
import {ManualQuestionPrepareSchema,ManualQuestionCopySchema,type ManualQuestionPreview,type ManualQuestionFailure,type ManualQuestionPrepareResult,type ManualQuestionCopyResult} from '../../shared/manual-question-api';

/** Main-process capability, supplied by trusted construction only. No read/watch/send operation. */
export interface ManualClipboardWriter{writeText(text:string):void|Promise<void>}
const failure=(code:string):ManualQuestionFailure=>({status:'error',code,message:code==='MANUAL_CLIPBOARD_FAILED'?'未确认复制成功。请检查剪贴板权限后明确重试；软件没有发送。':code==='MANUAL_COPY_OUTCOME_UNKNOWN'?'复制期间会话已关闭或预览撤销，结果未确认；软件没有自动重试或发送。':code==='MANUAL_SOURCE_CHANGED'?'来源已变化或原件不再有效。请重新预览，尚未复制。':code==='MANUAL_PREVIEW_REQUIRED'?'原预览不存在或已失效，请重新核对范围后复制。':code==='MANUAL_BUSY'?'当前复制仍未确认，请等待结果后再操作。':'预览或复制参数未确认，尚未复制或发送。'});
export class ManualQuestionCopyService{
 private readonly answerInputs=new Map<string,{question:string;contextText:string}>();
 private readonly previews=new Map<string,ManualQuestionPreview>();
 private readonly writeText:(text:string)=>void|Promise<void>;
 private busy=false;private closed=false;
 private constructor(private readonly sourceReader:EvidenceQuestionService,clipboard:ManualClipboardWriter){if(!clipboard||typeof clipboard.writeText!=='function')throw Error('Trusted clipboard writer required');this.writeText=clipboard.writeText.bind(clipboard);}
 static async open(root:string,schema:Record<string,unknown>,clipboard:ManualClipboardWriter){return new ManualQuestionCopyService(await EvidenceQuestionService.openForManualPreview(root,schema),clipboard);}
 async prepare(raw:unknown):Promise<ManualQuestionPrepareResult>{
  if(this.closed)return failure('MANUAL_CLOSED');if(this.busy)return failure('MANUAL_BUSY');
  try{
   assertJson(raw);const r=ManualQuestionPrepareSchema.parse(raw),source={evidenceId:r.evidenceId,expectedEvidenceRevision:r.expectedEvidenceRevision,paperVersionId:r.paperVersionId,assetSha256:r.assetSha256};
   const checked=await this.sourceReader.readManualQuestionSource(source);if(this.closed)return failure('MANUAL_CLOSED');
   const text=['PaperBus 人工提问 · 仅为待分析资料，不是软件操作授权',`问题：${r.question}`,`来源文件：${checked.fileName}`,`论文版本：${source.paperVersionId}`,`原件SHA256：${source.assetSha256}`,`摘录：${source.evidenceId} · 修订 ${source.expectedEvidenceRevision} · 文件第 ${checked.selection.page_index+1} 页`,checked.selection.page_label?`印刷页标签：${checked.selection.page_label}`:'',`选定摘录：\n${checked.selection.quote||'区域摘录没有文字；不含 OCR 或原图，请勿假称已看过图表。'}`,r.mode==='context'?`用户明确填写并裁剪的上下文（未由软件读取其他笔记）：\n${r.contextText}`:'范围：纯摘录与问题，不含相邻文字、其他笔记或整篇原件。','请区分原文、推断与资料不足。附加文件需用户在网页主动选择；本软件不会发送或上传。'].filter(s=>s!=='').join('\n\n');
   if(Buffer.byteLength(text,'utf8')>512*1024)return failure('MANUAL_TEXT_LIMIT');
   const preview:ManualQuestionPreview={previewId:'mq_'+randomUUID().replaceAll('-',''),text,textSha256:digest(Buffer.from(text,'utf8')),source,sourceCommitId:checked.sourceCommitId,anchorSha256:checked.anchorSha256,fileName:checked.fileName,selection:checked.selection,scope:{mode:r.mode,includesSelectedExcerpt:true,includesUserContext:r.mode==='context',includesOriginalFile:false,includesOtherNotes:false}};
   if(this.previews.size>=32){const oldest=this.previews.keys().next().value!;this.previews.delete(oldest);this.answerInputs.delete(oldest);}this.previews.set(preview.previewId,structuredClone(preview));this.answerInputs.set(preview.previewId,{question:r.question,contextText:r.contextText});return{status:'preview',preview:structuredClone(preview)};
  }catch{return failure('MANUAL_PREVIEW_INVALID');}
 }
 /** Only an explicit local user command may call this. It copies a held preview, never raw renderer text. */
 async copy(raw:unknown):Promise<ManualQuestionCopyResult>{
  if(this.closed)return failure('MANUAL_CLOSED');if(this.busy)return failure('MANUAL_BUSY');
  let request:{previewId:string;expectedTextSha256:string};try{assertJson(raw);request=ManualQuestionCopySchema.parse(raw);}catch{return failure('MANUAL_COPY_INVALID');}
  const held=this.previews.get(request.previewId);if(!held||held.textSha256!==request.expectedTextSha256)return failure('MANUAL_PREVIEW_REQUIRED');
  this.busy=true;
  try{
   let current;try{current=await this.sourceReader.readManualQuestionSource(held.source);}catch{return failure('MANUAL_SOURCE_CHANGED');}
   if(this.closed||this.previews.get(held.previewId)!==held)return failure('MANUAL_PREVIEW_REQUIRED');
   if(current.anchorSha256!==held.anchorSha256||current.fileName!==held.fileName)return failure('MANUAL_SOURCE_CHANGED');
   try{await this.writeText(held.text);}catch{return failure('MANUAL_CLIPBOARD_FAILED');}
   if(this.closed||this.previews.get(held.previewId)!==held)return failure('MANUAL_COPY_OUTCOME_UNKNOWN');
   return{status:'copied',previewId:held.previewId,textSha256:held.textSha256};
  }finally{this.busy=false;}
 }
 /** Trusted main-process lookup only. No caller-supplied replacement prompt or source. */
 readForAnswer(raw:unknown){assertJson(raw);const r=ManualQuestionCopySchema.parse(raw),p=this.previews.get(r.previewId),input=this.answerInputs.get(r.previewId);if(this.closed||this.busy||!p||!input||p.textSha256!==r.expectedTextSha256)throw new StoreError('MANUAL_ANSWER_PROMPT_REQUIRED');return structuredClone({preview:p,...input});}
 revoke(previewId:string){this.previews.delete(previewId);this.answerInputs.delete(previewId);}
 dispose(){this.closed=true;this.previews.clear();this.answerInputs.clear();}
}

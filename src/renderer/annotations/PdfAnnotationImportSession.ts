import type {PaperAsset} from '../../shared/workspace-api';
import type {PdfAnnotationImportApi,PdfAnnotationPreviewResult,AdoptPdfAnnotationsRequest,PdfAnnotationAdoptResult} from '../../shared/pdf-annotation-import-api';

type Preview=Extract<PdfAnnotationPreviewResult,{status:'preview'}>;
type Saved=Extract<PdfAnnotationAdoptResult,{status:'imported'|'already_imported'}>;
type Status='idle'|'scanning'|'preview'|'adopting'|'uncertain'|'error'|'done';
interface State{open:boolean;paper:PaperAsset|null;status:Status;preview:Preview|null;selectedIds:readonly string[];pending:AdoptPdfAnnotationsRequest|null;result:Saved|null;message:string}
interface Options{previewTimeoutMs?:number;adoptTimeoutMs?:number}
const definitive=new Set(['PDF_ANNOTATION_PREVIEW_REQUIRED','PDF_ANNOTATION_SELECTION_CHANGED','PDF_ANNOTATION_SOURCE_CHANGED','PDF_ANNOTATION_INVALID_INPUT','PDF_ANNOTATION_SOURCE_NOT_ORIGINAL','ANNOTATION_PDF_ORIGIN_MISMATCH','ENTITY_SCHEMA']);

/** Owns a selection of immutable source comments, not another editable body.
 * Uncertain writes retain their exact request; explicit defer never cancels or
 * rolls back a canonical operation. Rescans resolve deterministic record IDs. */
export class PdfAnnotationImportSession{
 private state:State={open:false,paper:null,status:'idle',preview:null,selectedIds:[],pending:null,result:null,message:''};
 private listeners=new Set<()=>void>();private epoch=0;private previewRequestId:string|null=null;
 private cancelWait:(()=>void)|null=null;private disposed=false;
 constructor(private api:PdfAnnotationImportApi,private onImported:(result:Saved)=>Promise<void>,private options:Options={}){}
 get=()=>this.state;
 subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
 private set(patch:Partial<State>){this.state={...this.state,...patch};for(const listener of this.listeners)listener();}
 prepareLeave(){return this.state.status!=='adopting'&&this.state.status!=='uncertain';}
 open(paper:PaperAsset):boolean{
  if(this.disposed||this.state.open||!this.prepareLeave())return false;
  if(this.state.preview&&this.state.paper?.paperVersionId===paper.paperVersionId&&this.state.paper.sha256===paper.sha256&&this.state.paper.pageCount===paper.pageCount&&['preview','done'].includes(this.state.status)){
   this.epoch++;this.set({open:true,paper:structuredClone(paper)});return true;
  }
  this.epoch++;this.set({open:true,paper:structuredClone(paper),status:'idle',preview:null,selectedIds:[],pending:null,result:null,message:''});return true;
 }
 private stopPreview(){
  const requestId=this.previewRequestId;this.previewRequestId=null;
  if(requestId)void Promise.resolve().then(()=>this.api.cancelPdfAnnotations({requestId})).catch(()=>{});
 }
 private wait<T>(pending:Promise<T>,timeout:number):Promise<T>{
  let timer:ReturnType<typeof setTimeout>,cancel!:()=>void;
  const response=new Promise<T>((resolve,reject)=>{
   timer=setTimeout(()=>reject(Error('等待回执超时')),timeout);
   cancel=()=>reject(Error('已停止接收当前界面的回执'));this.cancelWait=cancel;
   Promise.resolve(pending).then(resolve,reject);
  });
  return response.finally(()=>{clearTimeout(timer);if(this.cancelWait===cancel)this.cancelWait=null;});
 }
 close():boolean{
  if(!this.prepareLeave())return false;
  this.epoch++;this.stopPreview();this.cancelWait?.();this.set({open:false,...(this.state.status==='scanning'?{status:'idle' as const}:{})});return true;
 }
 defer():boolean{
  if(this.state.status!=='uncertain')return false;
  this.epoch++;this.cancelWait?.();this.set({open:false,status:'idle',pending:null,message:'导入可能已保存。已停止在此等待，没有撤销已确认的操作；下次读取这份PDF可核对已导入条目，不会覆盖已有编辑。'});return true;
 }
 cancelPreview(){
  if(this.state.status!=='scanning')return false;
  this.epoch++;this.stopPreview();this.cancelWait?.();this.set({status:'idle',message:'已停止接收这次读取结果；原文件和批注保持。可以重新读取。'});return true;
 }
 async scan():Promise<boolean>{
  const paper=this.state.paper;if(!this.state.open||!paper||this.state.status==='scanning'||!this.prepareLeave()||this.disposed)return false;
  const epoch=++this.epoch,requestId='pdf_preview_'+crypto.randomUUID().replaceAll('-','');this.previewRequestId=requestId;
  this.set({status:'scanning',message:'正在读取原PDF批注；尚未导入。',result:null});
  try{
   const result=await this.wait(this.api.previewPdfAnnotations({paperVersionId:paper.paperVersionId,assetSha256:paper.sha256,requestId}),this.options.previewTimeoutMs??15000);
   if(epoch!==this.epoch||!this.state.open)return false;this.previewRequestId=null;
   if(result.status==='cancelled'){this.set({status:'idle',message:'本次读取已取消，原批注保持。'});return false;}
   if(result.status!=='preview'){this.set({status:'error',message:result.message+'（'+result.code+'）'});return false;}
   if(result.source.paperVersionId!==paper.paperVersionId||result.source.assetSha256!==paper.sha256||result.source.pageCount!==paper.pageCount||!Array.isArray(result.entries)||result.entries.some(item=>!item.entryId||!item.recordId))throw Error('预览来源不匹配');
   const selectedIds=this.state.selectedIds.filter(id=>result.entries.some(item=>item.entryId===id&&item.existing==='available'));
   this.set({status:'preview',preview:structuredClone(result),selectedIds,pending:null,message:'仅作预览；选择条目并确认后才保存到本地批注列表。'});return true;
  }catch{
   if(epoch===this.epoch&&this.state.open){this.stopPreview();this.set({status:'error',message:'读取未确认或超时，未导入批注。请重试；不会接收晚到的其他来源结果。'});}return false;
  }
 }
 select(entryId:string,selected:boolean):boolean{
  if(this.state.status!=='preview'||this.state.pending||!this.state.preview?.entries.some(item=>item.entryId===entryId&&item.existing==='available'))return false;
  const ids=new Set(this.state.selectedIds);if(selected&&ids.size>=100&&!ids.has(entryId)){this.set({message:'单次最多导入100条，当前选择保留。'});return false;}
  if(selected)ids.add(entryId);else ids.delete(entryId);this.set({selectedIds:[...ids]});return true;
 }
 selectAvailable(){
  if(this.state.status!=='preview'||!this.state.preview||this.state.pending)return false;
  const ids=new Set(this.state.selectedIds);for(const item of this.state.preview.entries){if(ids.size>=100)break;if(item.existing==='available')ids.add(item.entryId);}
  this.set({selectedIds:[...ids],message:'已选择 '+ids.size+' 条；单次最多100条，已导入或回收条目不会重复选择。'});return true;
 }
 private validResult(result:Saved,request:AdoptPdfAnnotationsRequest):boolean{
  const preview=this.state.preview;if(!preview)return false;
  const ids=request.entryIds.map(id=>preview.entries.find(item=>item.entryId===id)?.recordId);
  return result.source.paperVersionId===request.source.paperVersionId&&result.source.assetSha256===request.source.assetSha256&&result.source.pageCount===request.source.pageCount&&Array.isArray(result.records)&&result.records.length===ids.length&&result.records.every(record=>ids.includes(record.id)&&record.entity_type==='annotation'&&record.verification==='unreviewed'&&record.anchor?.paper_version_id===request.source.paperVersionId&&record.anchor?.asset_sha256===request.source.assetSha256&&record.pdf_origin?.source_pdf_sha256===request.source.assetSha256)&&new Set(result.records.map(record=>record.id)).size===ids.length&&Number.isInteger(result.newCount)&&result.newCount>=0&&Number.isInteger(result.existingCount)&&result.existingCount>=0&&result.newCount+result.existingCount===ids.length;
 }
 async adopt():Promise<boolean>{
  if(!this.state.open||this.disposed||this.state.status==='adopting'||this.state.status==='scanning')return false;
  const preview=this.state.preview;
  if(!this.state.pending&&(this.state.status!=='preview'||!preview||!this.state.selectedIds.length))return false;
  const request=this.state.pending??{source:structuredClone(preview!.source),previewId:preview!.previewId,entryIds:[...this.state.selectedIds],confirmed:true as const};
  const epoch=++this.epoch,wasUncertain=this.state.status==='uncertain';this.set({status:'adopting',pending:structuredClone(request),message:'正在保存所选批注，请等待原请求回执。'});
  try{
   const result=await this.wait(this.api.adoptPdfAnnotations(structuredClone(request)),this.options.adoptTimeoutMs??6000);
   if(epoch!==this.epoch||!this.state.open)return false;
   if('code' in result){
    const known=definitive.has(result.code)||result.status==='read_only'&&!wasUncertain;
    this.set({status:known?'error':'uncertain',pending:known?null:request,message:result.message+'（'+result.code+'）'+(known?'':' 原选择保留，请重试确认结果，或明确稍后核对。')});return false;
   }
   if(!this.validResult(result,request))throw Error('导入回执来源不匹配');
   this.set({status:'done',pending:null,result:structuredClone(result),message:'已保存：新增 '+result.newCount+' 条，已有 '+result.existingCount+' 条。原PDF没有被改写。'});
   try{await this.onImported(result);}catch{if(epoch===this.epoch&&this.state.open)this.set({message:'批注已保存，列表刷新未确认。请稍后刷新批注列表，勿重复手工创建。'});}return true;
  }catch{
   if(epoch===this.epoch&&this.state.open)this.set({status:'uncertain',pending:request,message:'导入回执未确认，可能已经保存。原选择与来源保留；重试同一请求会重用记录，不覆盖后续评论。'});return false;
  }
 }
 dispose(){this.disposed=true;this.epoch++;this.stopPreview();this.cancelWait?.();this.listeners.clear();}
}

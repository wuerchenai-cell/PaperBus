import {randomBytes} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {AdoptPdfAnnotationsSchema,PdfAnnotationPreviewRequestSchema,PdfAnnotationCancelSchema,type PdfAnnotationParseResult,type PdfAnnotationSource,type PdfAnnotationPreviewResult,type PdfAnnotationAdoptResult,type PdfAnnotationImportFailure,type AdoptPdfAnnotationsRequest} from '../../shared/pdf-annotation-import-api';
import type {AnnotationRecord} from '../../shared/annotation-api';
import {assertJson} from '../../shared/workspace';
import {VaultStore,type Snapshot,type Entity} from '../store/VaultStore';
import {CommandService} from '../store/CommandService';
import {entityValidator} from '../store/EntityValidator';
import {assetEntityLocation} from '../store/asset-location';
import {readBoundedFile} from '../store/bounded-file';
import {checkedPath,digest,encode,StoreError} from '../store/storage-io';
import {parsePdfAnnotations} from './PdfAnnotationParser';
import {importedPdfAnnotationId} from './PdfAnnotationProvenance';

interface Options{now?:()=>number;parse?:typeof parsePdfAnnotations}
interface Preview{result:PdfAnnotationParseResult;expiresAt:number}
interface Job{requestId:string;controller:AbortController}
const rowId=(paperVersionId:string,entryId:string)=>'annotation_pdf_'+digest(encode([paperVersionId,entryId])).slice(0,32);

/** Explicit source-PDF preview and atomic adoption. No renderer-provided bodies,
 * authors or file paths are accepted. Existing records are never overwritten. */
export class PdfAnnotationImportService{
 private readonly commands:CommandService;
 private readonly valid:(value:unknown)=>boolean;
 private readonly clock:()=>number;
 private readonly parse:typeof parsePdfAnnotations;
 private previews=new Map<string,Preview>();
 private job:Job|null=null;
 private adopting=false;
 private disposed=false;
 constructor(private readonly vault:VaultStore,schema:Record<string,unknown>,options:Options={}){
  this.commands=new CommandService(vault,schema);this.valid=entityValidator(schema);
  this.clock=options.now??Date.now;this.parse=options.parse??parsePdfAnnotations;
 }
 private failure(error:unknown):PdfAnnotationImportFailure{
  const raw=(error as{code?:unknown})?.code,code=typeof raw==='string'&&/^[A-Z0-9_]{1,80}$/.test(raw)?raw:'PDF_ANNOTATION_INVALID_INPUT';
  const readonly=code.endsWith('READ_ONLY')||code==='PDF_ANNOTATION_RECYCLED';
  const messages:Record<string,string>={
   PDF_ANNOTATION_BUSY:'已有批注读取或导入操作，请完成或取消后再继续。',
   PDF_ANNOTATION_PREVIEW_REQUIRED:'原预览已失效，尚未新增批注。请重新读取原PDF并核对要导入的条目。',
   PDF_ANNOTATION_SELECTION_CHANGED:'所选条目不属于这份预览，未进行部分导入。请重新核对选择。',
   PDF_ANNOTATION_SOURCE_CHANGED:'原PDF版本或来源已变化，未导入到其他论文；请重新读取本篇批注。',
   PDF_ANNOTATION_RECYCLED:'其中一条导入记录已在回收站，未自动复活。需要时先到回收站明确还原，再核对剩余选择。',
   PDF_ANNOTATION_COLLISION_READ_ONLY:'已有记录无法确认属于这份原PDF，未覆盖。请保留原库并核对资料健康状态。',
   PDF_ANNOTATION_READ_ONLY:'当前库为恢复审阅状态，原文件和批注保持；请先处理项目恢复。',
   PDF_ANNOTATION_SOURCE_NOT_ORIGINAL:'当前是其他格式生成的阅读副本。本入口仅拾取原PDF文件自身的批注。',
   PDF_ANNOTATION_PASSWORD_REQUIRED:'这份PDF需要密码，尚未读取批注；没有尝试绕过加密。',
  };
  return{status:readonly?'read_only':'error',code,message:messages[code]??'PDF批注操作尚未确认。原文件保持，请核对来源并重试原选择；不会用新评论覆盖已有条目。'};
 }
 private source(state:Snapshot,wanted:{paperVersionId:string;assetSha256:string;pageCount?:number}){
  if(state.recovered)throw new StoreError('PDF_ANNOTATION_READ_ONLY');
  const version=state.entities[wanted.paperVersionId],asset=version&&state.entities[version.asset_id];
  if(version?.entity_type!=='paper_version'||version.lifecycle!=='active'||asset?.entity_type!=='asset'||asset.lifecycle!=='active'||asset.media_type!=='application/pdf'||asset.sha256!==wanted.assetSha256||!Number.isSafeInteger(version.page_count)||version.page_count<1||wanted.pageCount!==undefined&&wanted.pageCount!==version.page_count)throw new StoreError('PDF_ANNOTATION_SOURCE_CHANGED');
  if(version.source_provenance)throw new StoreError('PDF_ANNOTATION_SOURCE_NOT_ORIGINAL');
  const source:PdfAnnotationSource={paperVersionId:version.id,assetSha256:asset.sha256,pageCount:version.page_count};
  return{source,asset};
 }
 private checkOpen(){if(this.disposed)throw new StoreError('PDF_ANNOTATION_DISPOSED_READ_ONLY');}
 private prune(){for(const [id,p]of this.previews)if(p.expiresAt<=this.clock())this.previews.delete(id);while(this.previews.size>=8)this.previews.delete(this.previews.keys().next().value!);}
 private existing(state:Snapshot,source:PdfAnnotationSource,entryId:string):'available'|'active'|'recycled'|'conflict'{
  const record=state.entities[rowId(source.paperVersionId,entryId)];if(!record)return'available';
  if(record.entity_type!=='annotation'||!record.pdf_origin||!this.valid(record)||record.anchor?.paper_version_id!==source.paperVersionId||record.anchor?.asset_sha256!==source.assetSha256||record.pdf_origin.source_pdf_sha256!==source.assetSha256)return'conflict';
  return record.lifecycle==='active'?'active':record.lifecycle==='deleted'?'recycled':'conflict';
 }
 async preview(raw:unknown):Promise<PdfAnnotationPreviewResult>{
  let job:Job|undefined;
  try{
   this.checkOpen();assertJson(raw);const request=PdfAnnotationPreviewRequestSchema.parse(raw);
   if(this.job||this.adopting)throw new StoreError('PDF_ANNOTATION_BUSY');
   job={requestId:request.requestId,controller:new AbortController()};this.job=job;
   const state=await this.vault.readSnapshot(),{source,asset}=this.source(state,request),location=assetEntityLocation(asset);
   if(!location)throw new StoreError('PDF_ANNOTATION_SOURCE_CHANGED');
   const bytes=await readBoundedFile(await checkedPath(this.vault.root,location),256*1024**2,asset.byte_size);
   const result=await this.parse(bytes,source,{signal:job.controller.signal});
   if(job.controller.signal.aborted||this.disposed)return{status:'cancelled'};
   // A parser adapter is not an authority for changing the requested identity.
   if(!isDeepStrictEqual(result.source,source))throw new StoreError('PDF_ANNOTATION_SOURCE_CHANGED');
   const current=await this.vault.readSnapshot();this.source(current,source);
   if(job.controller.signal.aborted||this.disposed)return{status:'cancelled'};
   this.prune();const previewId='pdfap_'+randomBytes(24).toString('hex'),expiresAt=this.clock()+15*60*1000;
   this.previews.set(previewId,{result:structuredClone(result),expiresAt});
   return{status:'preview',previewId,expiresAt,...structuredClone(result),entries:result.entries.map(item=>({...structuredClone(item),recordId:importedPdfAnnotationId(item),existing:this.existing(current,source,item.entryId)}))};
  }catch(error){if(job?.controller.signal.aborted||(error as{code?:string})?.code==='PDF_ANNOTATION_CANCELLED')return{status:'cancelled'};return this.failure(error);}
  finally{if(job&&this.job===job)this.job=null;}
 }
 async cancel(raw:unknown):Promise<{status:'cancelled'|'idle'}>{
  const request=PdfAnnotationCancelSchema.parse(raw);if(!this.job||this.job.requestId!==request.requestId)return{status:'idle'};
  this.job.controller.abort();return{status:'cancelled'};
 }
 private records(state:Snapshot,request:AdoptPdfAnnotationsRequest):AnnotationRecord[]|null{
  const output:AnnotationRecord[]=[];
  for(const id of request.entryIds){
   const kind=this.existing(state,request.source,id);
   if(kind==='recycled')throw new StoreError('PDF_ANNOTATION_RECYCLED');
   if(kind==='conflict')throw new StoreError('PDF_ANNOTATION_COLLISION_READ_ONLY');
   if(kind==='available')continue;
   output.push(structuredClone(state.entities[rowId(request.source.paperVersionId,id)])as AnnotationRecord);
  }
  return output.length===request.entryIds.length?output:null;
 }
 async adopt(raw:unknown):Promise<PdfAnnotationAdoptResult>{
  let held=false;
  try{
   this.checkOpen();assertJson(raw);const request=AdoptPdfAnnotationsSchema.parse(raw);
   if(this.job||this.adopting)throw new StoreError('PDF_ANNOTATION_BUSY');this.adopting=true;held=true;
   const ids=[...request.entryIds].sort(),operation='import_pdf_annotations_'+digest(encode([request.source,ids]));
   for(let attempt=0;attempt<4;attempt++){
    const state=await this.vault.readSnapshot();this.source(state,request.source);this.checkOpen();
    const existing=this.records(state,request);
    // ACK recovery after restart is a read of already-existing IDs, not a new
    // write permission or a replay of old comment text over current revisions.
    if(existing)return{status:'already_imported',source:request.source,records:existing,newCount:0,existingCount:existing.length};
    const preview=this.previews.get(request.previewId);
    if(!preview||preview.expiresAt<=this.clock())throw new StoreError('PDF_ANNOTATION_PREVIEW_REQUIRED');
    if(!isDeepStrictEqual(preview.result.source,request.source))throw new StoreError('PDF_ANNOTATION_SOURCE_CHANGED');
    const selected=ids.map(id=>preview.result.entries.find(item=>item.entryId===id));
    if(selected.some(item=>!item))throw new StoreError('PDF_ANNOTATION_SELECTION_CHANGED');
    const at=new Date().toISOString();
    const rows=selected.filter(item=>!state.entities[importedPdfAnnotationId(item!)]).map(item=>({
     schema_version:'1.0',entity_type:'annotation',id:importedPdfAnnotationId(item!),revision:1,created_at:at,updated_at:at,lifecycle:'active',source_kind:'local_annotation',verification:'unreviewed',anchor:structuredClone(item!.anchor),kind:item!.kind,color:item!.color,body_text:item!.bodyText,tags:['PDF导入'],pdf_origin:structuredClone(item!.origin),
    }));
    if(!rows.length)throw new StoreError('PDF_ANNOTATION_COLLISION_READ_ONLY');
    const receipt=await this.commands.executeGuarded({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:operation,entities:rows},async current=>{try{this.source(current,request.source);this.checkOpen();return null;}catch{return{status:'conflict',code:'PDF_ANNOTATION_SOURCE_CHANGED'};}});
    if(receipt.status==='applied'){
     try{
      const current=await this.vault.readSnapshot();this.source(current,request.source);const records=this.records(current,request);
      if(!records)throw new StoreError('PDF_ANNOTATION_RESULT_UNCONFIRMED');
      return{status:'imported',source:request.source,records,newCount:rows.length,existingCount:records.length-rows.length};
     }catch{throw new StoreError('PDF_ANNOTATION_RESULT_UNCONFIRMED');}
    }
    if(['STALE_REVISION','IDEMPOTENCY_REUSE'].includes(receipt.error_code??''))continue;
    throw new StoreError(receipt.error_code??'PDF_ANNOTATION_WRITE_FAILED');
   }
   throw new StoreError('PDF_ANNOTATION_BUSY');
  }catch(error){return this.failure(error);}
  finally{if(held)this.adopting=false;}
 }
 dispose(){this.disposed=true;this.job?.controller.abort();this.previews.clear();}
}

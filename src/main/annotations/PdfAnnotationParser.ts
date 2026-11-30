import {PdfAnnotationSourceSchema,type PdfAnnotationSource,type PdfAnnotationImportItem,type PdfAnnotationParseResult,type PdfAnnotationSkipped,type PdfAnnotationOrigin} from '../../shared/pdf-annotation-import-api';
import {SourceAnchorSchema} from '../../shared/evidence-api';
import {digest,encode,StoreError} from '../store/storage-io';
import {resolvePdfjsResources} from '../parse/adapters';

const MAX_BYTES=256*1024**2,MAX_ITEMS=500,MAX_TEXT_BYTES=2*1024**2,MAX_SCANNED=5000;
const supported=new Set(['Highlight','Underline','Text','FreeText']);
const palette={yellow:[255,235,59],green:[102,187,106],blue:[74,144,226],pink:[244,143,177]} as const;
type Rect=[number,number,number,number];

/** Escape invisible control characters for display, keeping the original PDF
 * and its identity available. No HTML, actions or attachment content is used. */
function displayText(value:unknown):string{
 return typeof value==='string'?value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0')):'';
}
function rgb(value:unknown):[number,number,number]|null{
 const values=ArrayBuffer.isView(value)||Array.isArray(value)?Array.from(value as ArrayLike<number>):[];
 return values.length===3&&values.every(n=>Number.isInteger(n)&&n>=0&&n<=255)?values as [number,number,number]:null;
}
function closestColor(value:[number,number,number]|null):keyof typeof palette{
 if(!value)return'yellow';
 return (Object.keys(palette)as Array<keyof typeof palette>).sort((a,b)=>
  palette[a].reduce((sum,n,i)=>sum+(n-value[i])**2,0)-palette[b].reduce((sum,n,i)=>sum+(n-value[i])**2,0))[0];
}
function rectangle(points:number[],crop:number[]):Rect|null{
 if(points.length<4||points.length%2||!points.every(Number.isFinite)||crop.length!==4||!crop.every(Number.isFinite))return null;
 const width=crop[2]-crop[0],height=crop[3]-crop[1];if(width<=0||height<=0)return null;
 const xs=points.filter((_,i)=>i%2===0),ys=points.filter((_,i)=>i%2!==0),clamp=(v:number)=>Math.max(0,Math.min(1,v));
 const r:Rect=[clamp((Math.min(...xs)-crop[0])/width),clamp((crop[3]-Math.max(...ys))/height),clamp((Math.max(...xs)-crop[0])/width),clamp((crop[3]-Math.min(...ys))/height)];
 return r[0]<r[2]&&r[1]<r[3]?r:null;
}

export function normalizePdfAnnotation(raw:any,crop:number[],source:PdfAnnotationSource,pageIndex:number,index:number):PdfAnnotationImportItem|PdfAnnotationSkipped{
 const subtype=typeof raw?.subtype==='string'?raw.subtype:'unknown',annotationId=typeof raw?.id==='string'?raw.id:'index_'+index;
 const skip=(reason:PdfAnnotationSkipped['reason']):PdfAnnotationSkipped=>({pageIndex,annotationId:annotationId.slice(0,512),subtype:subtype.slice(0,100),reason});
 if(!supported.has(subtype))return skip('unsupported');
 if(Number.isInteger(raw.annotationFlags)&&(raw.annotationFlags&(1|2|32)))return skip('hidden');
 const bodyText=displayText(raw.contentsObj?.str),author=displayText(raw.titleObj?.str)||null,modified=displayText(raw.modificationDate)||null;
 if(annotationId.length>512||bodyText.length>20000||(author?.length??0)>1000||(modified?.length??0)>1000)return skip('size_limit');
 const kind:PdfAnnotationImportItem['kind']=subtype==='Highlight'?'highlight':subtype==='Underline'?'underline':'comment';
 if(kind==='comment'&&!bodyText.trim())return skip('empty_comment');
 const rectangles:Rect[]=[];
 if(kind==='highlight'||kind==='underline'){
  const points=ArrayBuffer.isView(raw.quadPoints)||Array.isArray(raw.quadPoints)?Array.from(raw.quadPoints as ArrayLike<number>):[];
  if(!points.length||points.length%8)return skip('invalid_location');
  if(points.length>800)return skip('size_limit');
  for(let at=0;at<points.length;at+=8){const r=rectangle(points.slice(at,at+8),crop);if(!r)return skip('invalid_location');rectangles.push(r);}
 }else{
  const r=rectangle(Array.isArray(raw.rect)?raw.rect:[],crop);if(!r)return skip('invalid_location');rectangles.push(r);
 }
 const anchor={paper_version_id:source.paperVersionId,asset_sha256:source.assetSha256,page_index:pageIndex,page_label:null,coordinate_space:'unrotated_crop_top_left_normalized' as const,rectangles,quote:'',prefix:'',suffix:''};
 if(!SourceAnchorSchema.safeParse(anchor).success)return skip('invalid_location');
 const originalColor=rgb(raw.color),color=closestColor(originalColor);
 const content={annotationId,pageIndex,subtype,rectangles,bodyText,author,modified,colorRgb:originalColor};
 const contentSha=digest(encode(content));
 const origin:PdfAnnotationOrigin={version:1,kind:'pdf_annotation',source_pdf_sha256:source.assetSha256,page_index:pageIndex,annotation_id:annotationId,annotation_sha256:contentSha,subtype:subtype as PdfAnnotationOrigin['subtype'],author,modified_raw:modified,color_rgb:originalColor,original_body_sha256:digest(bodyText),original_kind:kind,original_color:color};
 return{entryId:'pdfann_'+digest(encode([source.paperVersionId,source.assetSha256,contentSha])).slice(0,40),anchor,kind,color,bodyText,origin};
}

/** Metadata only. This loading task owns its worker and can be destroyed on
 * cancellation without affecting an already open reader. Original bytes remain. */
export async function parsePdfAnnotations(input:Uint8Array,rawSource:PdfAnnotationSource,options:{signal?:AbortSignal}={}):Promise<PdfAnnotationParseResult>{
 const check=()=>{if(options.signal?.aborted)throw new StoreError('PDF_ANNOTATION_CANCELLED');};check();
 const parsed=PdfAnnotationSourceSchema.safeParse(rawSource);if(!parsed.success)throw new StoreError('PDF_ANNOTATION_INVALID_SOURCE');const source=parsed.data;
 if(!ArrayBuffer.isView(input)||Object.prototype.toString.call(input)!=='[object Uint8Array]'||input.byteLength<5||input.byteLength>MAX_BYTES)throw new StoreError('PDF_ANNOTATION_SIZE_LIMIT');
 const bytes=new Uint8Array(input);if(digest(Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength))!==source.assetSha256)throw new StoreError('PDF_ANNOTATION_SOURCE_MISMATCH');
 const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');check();
 const resources=resolvePdfjsResources();
 const task=pdfjs.getDocument({data:bytes,isEvalSupported:false,useSystemFonts:false,disableFontFace:true,useWorkerFetch:false,...(resources?{cMapUrl:resources.cmapsDir,cMapPacked:true,standardFontDataUrl:resources.fontsDir}:{})});
 const abort=()=>{void task.destroy().catch(()=>{});};options.signal?.addEventListener('abort',abort,{once:true});
 try{
  const doc=await task.promise;check();if(doc.numPages!==source.pageCount)throw new StoreError('PDF_ANNOTATION_PAGE_MISMATCH');
  const result:PdfAnnotationParseResult={source,entries:[],skipped:[],truncated:false,unscannedPages:0};let textBytes=0,scanned=0;
  for(let pageIndex=0;pageIndex<doc.numPages;pageIndex++){
   check();const page=await doc.getPage(pageIndex+1),annotations=await page.getAnnotations({intent:'any'});check();
   for(let index=0;index<annotations.length;index++){
    check();if(result.entries.length>=MAX_ITEMS||scanned++>=MAX_SCANNED){result.truncated=true;result.unscannedPages=doc.numPages-pageIndex-1;return result;}
    const row=normalizePdfAnnotation(annotations[index],page.view,source,pageIndex,index);
    if('reason'in row){result.skipped.push(row);continue;}
    textBytes+=Buffer.byteLength(row.bodyText,'utf8');if(textBytes>MAX_TEXT_BYTES){result.truncated=true;result.unscannedPages=doc.numPages-pageIndex-1;return result;}
    result.entries.push(row);
   }
   page.cleanup();
  }
  return result;
 }catch(error){check();if(error instanceof StoreError)throw error;
  throw new StoreError((error as{ name?:string})?.name==='PasswordException'?'PDF_ANNOTATION_PASSWORD_REQUIRED':'PDF_ANNOTATION_PARSE_FAILED');
 }finally{
  options.signal?.removeEventListener('abort',abort);
  await task.destroy().catch(()=>{console.warn('[PaperBus PDF annotation cleanup]','PDF_READER_CLEANUP_FAILED');});
 }
}

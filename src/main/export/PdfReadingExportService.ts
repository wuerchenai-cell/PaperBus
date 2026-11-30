import {lstat,open,realpath,stat,unlink} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {PDFDocument,PDFHexString,PDFName,PDFSignature} from 'pdf-lib';
import {SourceAnchorSchema,type EvidenceRecord} from '../../shared/evidence-api';
import {AnnotationFieldsSchema,type AnnotationRecord} from '../../shared/annotation-api';
import {annotationPlacementKey} from '../../shared/annotation-placement';
import {PdfReadingExportRequestSchema,type PdfReadingExportRequest,type PdfReadingExportResult} from '../../shared/pdf-reading-export-api';
import type {VaultStore} from '../store/VaultStore';
import {assetEntityLocation} from '../store/asset-location';
import {readBoundedFile} from '../store/bounded-file';
import {checkedPath,digest,encode,reportCleanupFailure} from '../store/storage-io';
import {publishExportFile} from './publish-export-file';

type Source=Pick<VaultStore,'readSnapshot'>;
const LIMIT={bytes:256*1024**2,excerpts:5000,annotations:20000};
function importedCommentChanged(entry:AnnotationRecord){return Boolean(entry.pdf_origin)&&(digest(entry.body_text)!==entry.pdf_origin!.original_body_sha256||encode(entry.tags)!==encode(['PDF导入']));}

/** New derived file from canonical excerpts and independent personal annotations.
 * Nothing is written back to the input PDF, HEAD, evidence or annotation. */
export class PdfReadingExportService{
 private busy=false;
 constructor(private readonly root:string,private readonly source:Source){}

 private async capture(request:PdfReadingExportRequest){
  const snapshot=await this.source.readSnapshot(),paper=snapshot.entities[request.paperVersionId];
  const asset=paper?.entity_type==='paper_version'?snapshot.entities[paper.asset_id]:null;
  if(paper?.entity_type!=='paper_version'||paper.lifecycle!=='active'||asset?.entity_type!=='asset'||asset.lifecycle!=='active'||asset.media_type!=='application/pdf'||asset.sha256!==request.assetSha256)throw Error('PDF_EXPORT_SOURCE_MISMATCH');
  const location=assetEntityLocation(asset);if(!location||asset.byte_size>LIMIT.bytes)throw Error('PDF_EXPORT_SOURCE_UNAVAILABLE');
  const bytes=await readBoundedFile(await checkedPath(this.root,location),LIMIT.bytes,asset.byte_size);
  if(digest(bytes)!==request.assetSha256)throw Error('PDF_EXPORT_SOURCE_MISMATCH');
  const excerpts=Object.values(snapshot.entities).filter(e=>e.entity_type==='evidence'&&e.lifecycle==='active'&&e.anchor?.paper_version_id===request.paperVersionId).sort((a,b)=>a.id.localeCompare(b.id)) as EvidenceRecord[];
  const personal=Object.values(snapshot.entities).filter(e=>e.entity_type==='annotation'&&e.lifecycle==='active'&&e.anchor?.paper_version_id===request.paperVersionId).sort((a,b)=>a.id.localeCompare(b.id)) as AnnotationRecord[];
  if(!excerpts.length&&!personal.length)throw Error('PDF_EXPORT_NO_EXCERPTS');
  if(excerpts.length+personal.length>LIMIT.excerpts)throw Error('PDF_EXPORT_SIZE_LIMIT');
  let annotations=0;
  for(const entry of excerpts){
   const anchor=SourceAnchorSchema.safeParse(entry.anchor);
   if(entry.source_kind!=='direct_excerpt'||!anchor.success||anchor.data.asset_sha256!==request.assetSha256||!Number.isInteger(paper.page_count)||paper.page_count<1||anchor.data.page_index>=paper.page_count)throw Error('PDF_EXPORT_INVALID_ANCHOR');
   annotations+=anchor.data.rectangles.length;
  }
  for(const entry of personal){
   const anchor=SourceAnchorSchema.safeParse(entry.anchor),fields=AnnotationFieldsSchema.safeParse({kind:entry.kind,color:entry.color,bodyText:entry.body_text,tags:entry.tags});
   if(entry.source_kind!=='local_annotation'||entry.verification!=='unreviewed'||!fields.success||!anchor.success||anchor.data.asset_sha256!==request.assetSha256||!Number.isInteger(paper.page_count)||paper.page_count<1||anchor.data.page_index>=paper.page_count)throw Error('PDF_EXPORT_INVALID_ANCHOR');
   annotations+=anchor.data.rectangles.length;
  }
  if(annotations>LIMIT.annotations)throw Error('PDF_EXPORT_SIZE_LIMIT');
  const covered=new Set(personal.map(a=>annotationPlacementKey(a.anchor))),visibleExcerpts=excerpts.filter(e=>!covered.has(annotationPlacementKey(e.anchor)));
  annotations=visibleExcerpts.reduce((n,e)=>n+e.anchor.rectangles.length,0)+personal.reduce((n,e)=>n+(e.pdf_origin?(importedCommentChanged(e)?1:0):e.anchor.rectangles.length),0);
  return{bytes,excerpts,visibleExcerpts,personal,pageCount:paper.page_count as number,annotations,readingCopy:Boolean(paper.source_provenance),fileName:String(paper.original_filename??asset.original_filename??'PaperBus.pdf')};
 }

 async export(raw:unknown,choose:(info:{fileName:string;excerpts:number;readingCopy:boolean})=>Promise<string|null>,stillCurrent:()=>boolean=()=>true):Promise<PdfReadingExportResult>{
  if(this.busy)return{status:'error',code:'EXPORT_BUSY',message:'已有带批注文献另存窗口，请先完成或取消。'};
  this.busy=true;let temporary='';
  try{
   const parsed=PdfReadingExportRequestSchema.safeParse(raw);
   if(!parsed.success)throw Error('PDF_EXPORT_INVALID_REQUEST');
   if(!stillCurrent())throw Error('PDF_EXPORT_SOURCE_CHANGED');
   const request=parsed.data,captured=await this.capture(request);
   const fingerprint=digest(encode({excerpts:captured.excerpts,personal:captured.personal,pageCount:captured.pageCount,readingCopy:captured.readingCopy}));
   const output=await annotatePdf(captured.bytes,captured.visibleExcerpts,captured.personal,captured.pageCount,captured.readingCopy,captured.excerpts);
   if(!stillCurrent())throw Error('PDF_EXPORT_SOURCE_CHANGED');
   const chosen=await choose({fileName:exportName(captured.fileName,captured.readingCopy),excerpts:captured.excerpts.length,readingCopy:captured.readingCopy});
   if(chosen===null)return{status:'cancelled'};
   if(!stillCurrent())throw Error('PDF_EXPORT_SOURCE_CHANGED');
   const file=await exportPath(this.root,chosen);
   let current;try{current=await this.capture(request);}catch{throw Error('PDF_EXPORT_SOURCE_CHANGED');}
   if(!stillCurrent()||!current.bytes.equals(captured.bytes)||digest(encode({excerpts:current.excerpts,personal:current.personal,pageCount:current.pageCount,readingCopy:current.readingCopy}))!==fingerprint)throw Error('PDF_EXPORT_SOURCE_CHANGED');
   temporary=path.join(path.dirname(file),'.paperbus-reading-pdf-'+randomUUID()+'.tmp');
   const handle=await open(temporary,'wx');try{await handle.writeFile(output);await handle.sync();}finally{await handle.close();}
   if(!stillCurrent())throw Error('PDF_EXPORT_SOURCE_CHANGED');
   await publishExportFile(temporary,file);
   const hash=digest(output);if(digest(await readBoundedFile(file,LIMIT.bytes,output.length))!==hash)throw Error('EXPORT_VERIFY_FAILED');
   return{status:'saved',file_path:file,bytes:output.length,sha256:hash,paper_version_id:request.paperVersionId,asset_sha256:request.assetSha256,excerpts:captured.excerpts.length,personal_annotations:captured.personal.length,annotations:captured.annotations,reading_copy:captured.readingCopy};
  }catch(error){
   const code=(error as NodeJS.ErrnoException).code??(error as Error).message??'PDF_EXPORT_FAILED';
   const specific:Record<string,string>={
    PDF_EXPORT_NO_EXCERPTS:'本篇还没有已保存的摘录或个人批注。请先保存一条，再导出带批注 PDF；也可按原字节导出原件。',
    PDF_EXPORT_INVALID_ANCHOR:'有摘录的来源位置无法核对，未跳过或画到其他页。请先检查本篇摘录，原文件保持。',
    PDF_EXPORT_SOURCE_CHANGED:'选择保存位置期间原文或摘录已变化，未导出旧快照。请核对最新内容后重试。',
    PDF_EXPORT_SIGNED_SOURCE:'原 PDF 含数字签名，添加批注可能破坏签名；未生成或改写。可按原始字节导出。',
    EEXIST:'目标文件已存在，未覆盖；请另选新文件名。',
    PDF_EXPORT_EXTENSION:'请另存为新的 .pdf 文件。',
   };
   return{status:'error',code,message:specific[code]??'带批注 PDF 尚未导出。请核对来源，并选择资料库以外的普通文件夹和新文件名重试；原文与摘录保持。'};
  }finally{
   if(temporary)await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')reportCleanupFailure('atomic-temporary-cleanup',error);});
   this.busy=false;
  }
 }
}

function exportName(input:string,readingCopy:boolean){
 let name=path.basename(input,path.extname(input)).replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').replace(/[ .]+$/g,'').slice(0,100)||'PaperBus';
 if(/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name))name='PaperBus-'+name;
 return name+(readingCopy?'-阅读副本':'')+'-含摘录批注.pdf';
}

async function annotatePdf(input:Uint8Array,excerpts:readonly EvidenceRecord[],personal:readonly AnnotationRecord[],pageCount:number,readingCopy:boolean,allExcerpts:readonly EvidenceRecord[]):Promise<Buffer>{
 const document=await PDFDocument.load(input,{updateMetadata:false});
 if(document.getPageCount()!==pageCount)throw Error('PDF_EXPORT_INVALID_ANCHOR');
 if(document.catalog.has(PDFName.of('Perms'))||document.catalog.has(PDFName.of('AcroForm'))&&document.getForm().getFields().some(field=>field instanceof PDFSignature))throw Error('PDF_EXPORT_SIGNED_SOURCE');
 for(const entry of excerpts){
  const page=document.getPage(entry.anchor.page_index),crop=page.getCropBox(),media=page.getMediaBox();
  // pdf.js's source coordinate space uses the visible intersection, before
  // page rotation. Viewer rotation must never be applied a second time here.
  const x=Math.max(crop.x,media.x),y=Math.max(crop.y,media.y),width=Math.min(crop.x+crop.width,media.x+media.width)-x,height=Math.min(crop.y+crop.height,media.y+media.height)-y;
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)throw Error('PDF_EXPORT_INVALID_ANCHOR');
  const quote=entry.anchor.quote,contents=[quote||'区域摘录（未做文字识别）','',readingCopy?'PDF 阅读副本上的摘录':'PDF 原文摘录','PaperBus: '+entry.id+' / revision '+entry.revision,'Paper version: '+entry.anchor.paper_version_id,'Source SHA-256: '+entry.anchor.asset_sha256,'Source verification: '+entry.verification].join('\n');
  for(const [index,rect] of entry.anchor.rectangles.entries()){
   const left=x+rect[0]*width,right=x+rect[2]*width,bottom=y+(1-rect[3])*height,top=y+(1-rect[1])*height;
   const annotation=document.context.obj({
    Type:'Annot',Subtype:quote?'Highlight':'Square',P:page.ref,Rect:[left,bottom,right,top],
    C:quote?[1,.82,.15]:[.15,.45,.85],F:4,CA:quote ? .32 : 1,
    T:PDFHexString.fromText('PaperBus'),Contents:PDFHexString.fromText(contents),
    NM:PDFHexString.fromText('paperbus:'+entry.id+':'+entry.revision+':'+index),
    ...(quote?{QuadPoints:[left,top,right,top,left,bottom,right,bottom]}:{BS:{W:1.5,S:'S'}}),
   });
   page.node.addAnnot(document.context.register(annotation));
  }
 }
 const colors={yellow:[1,.82,.15],green:[.09,.53,.37],blue:[.16,.5,.78],pink:[.76,.3,.54]};
 const bySelection=new Map<string,EvidenceRecord[]>();for(const e of allExcerpts){const key=annotationPlacementKey(e.anchor),rows=bySelection.get(key)??[];rows.push(e);bySelection.set(key,rows);}
 for(const entry of personal){
  if(entry.pdf_origin&&!importedCommentChanged(entry))continue;
  const page=document.getPage(entry.anchor.page_index),crop=page.getCropBox(),media=page.getMediaBox();
  const x=Math.max(crop.x,media.x),y=Math.max(crop.y,media.y),width=Math.min(crop.x+crop.width,media.x+media.width)-x,height=Math.min(crop.y+crop.height,media.y+media.height)-y;
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)throw Error('PDF_EXPORT_INVALID_ANCHOR');
  const linked=bySelection.get(annotationPlacementKey(entry.anchor))??[];
  const contents=[entry.pdf_origin?'PDF原批注的编辑副本（保留原文件评论，不代表论文结论）':'个人批注（不是原文结论或来源核验）',...(entry.pdf_origin?['原文件作者字段（未核验）：'+(entry.pdf_origin.author||'未标注'),'原标注对象：'+entry.pdf_origin.annotation_id]:[]),entry.body_text,'Tags: '+entry.tags.join('，'),'Original selection: '+(entry.anchor.quote||'框选区域，未识别文字'),'PaperBus: '+entry.id+' / revision '+entry.revision,'Paper version: '+entry.anchor.paper_version_id,'Source SHA-256: '+entry.anchor.asset_sha256,'Source verification: unreviewed',...linked.map(e=>'Linked source excerpt: '+e.id+' / revision '+e.revision+' / '+e.verification)].join('\n');
  for(const [index,r]of (entry.pdf_origin?entry.anchor.rectangles.slice(0,1):entry.anchor.rectangles).entries()){
   const left=x+r[0]*width,right=entry.pdf_origin?Math.min(x+width,left+22):x+r[2]*width,top=y+(1-r[1])*height,bottom=entry.pdf_origin?Math.max(y,top-22):y+(1-r[3])*height,subtype=entry.pdf_origin?'Text':entry.kind==='highlight'?'Highlight':entry.kind==='underline'?'Underline':'Square';
   const mark=document.context.obj({Type:'Annot',Subtype:subtype,P:page.ref,Rect:[left,bottom,right,top],C:colors[entry.color],F:4,CA:entry.kind==='highlight'&&!entry.pdf_origin ? .32 : 1,T:PDFHexString.fromText(entry.pdf_origin?'PaperBus · PDF原批注编辑副本':'PaperBus · 个人批注'),Contents:PDFHexString.fromText(contents),NM:PDFHexString.fromText('paperbus:annotation:'+entry.id+':'+entry.revision+':'+index),...(entry.pdf_origin?{Name:'Comment'}:entry.kind==='comment'?{BS:{W:1.5,S:'S'}}:{QuadPoints:[left,top,right,top,left,bottom,right,bottom]})});
   page.node.addAnnot(document.context.register(mark));
  }
 }
 const output=Buffer.from(await document.save({addDefaultPage:false,updateFieldAppearances:false}));
 if(output.length>LIMIT.bytes)throw Error('PDF_EXPORT_SIZE_LIMIT');
 return output;
}

async function exportPath(root:string,chosen:string):Promise<string>{
 if(typeof chosen!=='string'||!path.isAbsolute(chosen)||chosen.includes('\0')||/^[\\/]{2}/.test(chosen))throw Error('INVALID_EXPORT_PATH');
 let file=path.resolve(path.extname(chosen)?chosen:chosen+'.pdf');
 if(path.extname(file).toLowerCase()!=='.pdf')throw Error('PDF_EXPORT_EXTENSION');
 const outside=(base:string,target:string)=>{const relative=path.relative(base,target);return !!relative&&(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative));};
 if(!outside(path.resolve(root),file))throw Error('EXPORT_INSIDE_VAULT');
 let cursor=path.parse(file).root;
 for(const part of file.slice(cursor.length).split(path.sep)){
  if(/[<>:"|?*\u0000-\u001f]/.test(part)||/[ .]$/.test(part)||/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part))throw Error('INVALID_EXPORT_PATH');
  cursor=path.join(cursor,part);
  try{if((await lstat(cursor)).isSymbolicLink())throw Error('EXPORT_LINK_NOT_ALLOWED');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 }
 const vault=await realpath(root),parent=await realpath(path.dirname(file));file=path.join(parent,path.basename(file));
 if(!outside(vault,file))throw Error('EXPORT_INSIDE_VAULT');
 const identity=await stat(vault,{bigint:true});
 for(let ancestor=parent;;){const current=await stat(ancestor,{bigint:true});if(identity.ino!==0n&&current.ino===identity.ino&&current.dev===identity.dev)throw Error('EXPORT_INSIDE_VAULT');const next=path.dirname(ancestor);if(next===ancestor)break;ancestor=next;}
 return file;
}

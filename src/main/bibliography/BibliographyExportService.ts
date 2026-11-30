import {CITATION_KEY_CONFLICT} from '../../shared/citation-key';
import {checkedExportTarget} from '../export/export-target';
import {publishVerifiedExport} from '../export/export-file-io';
import path from'node:path';import{isDeepStrictEqual}from'node:util';import{BibliographyExportRequestSchema,type BibliographyRecord,type BibliographyExportResult}from'../../shared/bibliography-api';import{assertJson}from'../../shared/workspace';import{digest}from'../store/storage-io';import type{BibliographyService}from'./BibliographyService';
import{serializeBibliography,type BibliographyExportFormat}from'../../shared/bibliography-interchange';

/** This is CSL input data, not a rendered bibliography style or source-verification claim. */
export function toCslData(record:BibliographyRecord){
 const f=record.fields,d=f.details;return[{id:record.paperId,type:d?.type??'document',title:f.title,author:f.authors.map(literal=>({literal})),...(f.year===null?{}:{issued:{'date-parts':[[f.year]]}}),...(f.venue?{'container-title':f.venue}:{}),...(f.doi?{DOI:f.doi}:{}),...(d?.volume?{volume:d.volume}:{}),...(d?.issue?{issue:d.issue}:{}),...(d?.pages?{page:d.pages}:{}),...(d?.publisher?{publisher:d.publisher}:{}),...(d?.publisher_place?{'publisher-place':d.publisher_place}:{}),...(d?.url?{URL:d.url}:{}),...(d?.accessed_date?{accessed:{'date-parts':[d.accessed_date.split('-').map(Number)]}}:{}),custom:{paperbus:{paper_version_id:record.paperVersionId,paper_revision:record.revision,reading_sha256:record.readingSha256,verification:record.verification}}}];
}
export class BibliographyExportService{
 private busy=false;constructor(private readonly root:string,private readonly source:Pick<BibliographyService,'read'>){}
 async export(raw:unknown,choose:(record:BibliographyRecord,format:BibliographyExportFormat)=>Promise<string|null>):Promise<BibliographyExportResult>{
  if(this.busy)return{status:'error',code:'BIBLIOGRAPHY_EXPORT_BUSY',message:'已有书目另存窗口，请先完成或取消。'};this.busy=true;
  try{
   assertJson(raw);const parsed=BibliographyExportRequestSchema.parse(raw),format=parsed.format??'csl-json',request={paperVersionId:parsed.paperVersionId},read=await this.source.read(request);if(read.status!=='ready')throw Error('BIBLIOGRAPHY_NOT_EXPORTABLE');if(format!=='csl-json'&&read.citationKeyWarning)throw Error(CITATION_KEY_CONFLICT);const record=read.record,chosen=await choose(record,format);if(chosen===null)return{status:'cancelled'};
   const extension=format==='bibtex'?'.bib':format==='ris'?'.ris':'.json';
   if(typeof chosen!=='string'||!path.isAbsolute(chosen)||chosen.includes('\0'))throw Error('INVALID_EXPORT_PATH');let file=path.resolve(path.extname(chosen)?chosen:chosen+extension);if(path.extname(file).toLowerCase()!==extension)throw Error('EXPORT_EXTENSION_MISMATCH');
   file=await checkedExportTarget(this.root,file);
   const latest=await this.source.read(request);if(latest.status==='ready'&&format!=='csl-json'&&latest.citationKeyWarning)throw Error(CITATION_KEY_CONFLICT);if(latest.status!=='ready'||!isDeepStrictEqual(latest.record,record))throw Error('BIBLIOGRAPHY_CHANGED_DURING_EXPORT');
   const bytes=Buffer.from(format==='csl-json'?JSON.stringify(toCslData(record),null,2)+'\n':serializeBibliography(record,format),'utf8');if(bytes.length>256*1024)throw Error('EXPORT_SIZE_LIMIT');await publishVerifiedExport(file,bytes,'bibliography');return{status:'saved',file_path:file,bytes:bytes.length,sha256:digest(bytes)};
  }catch(e){const code=(e as NodeJS.ErrnoException).code??(e as Error).message??'EXPORT_FAILED';return{status:'error',code,message:code===CITATION_KEY_CONFLICT?'引用键与其他论文重复，请先在书目信息中修改引用键再导出；原记录和目标文件保持。':code==='EEXIST'?'目标文件已存在，未覆盖；请选择新文件名。':code==='BIBLIOGRAPHY_CHANGED_DURING_EXPORT'?'选择文件期间书目信息已变化，请核对最新记录后重新导出。':'书目导出尚未确认，请核对目标文件、格式，再选择资料库以外的新文件名重试；原记录保持。'};}
  finally{this.busy=false;}
 }
}

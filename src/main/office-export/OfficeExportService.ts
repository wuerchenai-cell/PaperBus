import{z}from'zod';
import path from'node:path';
import{VaultStore,type Snapshot}from'../store/VaultStore';
import{IdSchema,assertJson}from'../../shared/workspace';
import type{NoteRecord}from'../../shared/workspace-api';
import type{OfficeExportResult}from'../../shared/office-export-api';
import type{ExportCitation}from'./model/types';
import{OfficeExportRuntime,messageFor}from'./export-service';
import{noteSnapshotToExportDocument}from'./model/note-adapter';
import {canonicalOfficeSources,officeDependencyHash} from './model/canonical-sources';
import {noteOriginOf} from '../../domain/notes/note-origin';
const Request=z.object({note_id:IdSchema,format:z.enum(['docx','pptx']),overwrite:z.boolean().optional(),citation_style:z.enum(['gbt7714-2015-numeric','institution-legacy','ieee']).optional(),expectedRevision:z.number().int().positive().safe().optional()}).strict();
const FILTERS:{docx:ElectronFileFilter[];pptx:ElectronFileFilter[]}={docx:[{name:'Word 文档',extensions:['docx']}],pptx:[{name:'PowerPoint 演示文稿',extensions:['pptx']}]};
const recoveredExport=()=>({status:'error' as const,code:'EXPORT_VAULT_RECOVERY_REQUIRED',message:'研究库正在使用上一份可用记录，未导出。请先核对恢复状态，避免导出过期正文；原资料保持。'});
/** 仅结构类型，避免在非 Electron 环境（单测）引入 electron 依赖。 */
interface ElectronFileFilter{name:string;extensions:string[]}
export type ChooseOffice=(input:{title:string;revision:number;note_id:string;format:'docx'|'pptx'})=>Promise<string|null>;
/** Main-process capability: canonical note id + format in, native picker out, real receipt back. */
export class OfficeExportService{
 private readonly runtime=new OfficeExportRuntime();
 private pending=false;
 private constructor(private readonly vault:VaultStore,private readonly readAsset:(id:string)=>Promise<Buffer|undefined>){}
 static async open(root:string,readAsset:(id:string)=>Promise<Buffer|undefined>){return new OfficeExportService(await VaultStore.open(root),readAsset);}
 private citations(state:Snapshot,versionIds:readonly string[]):ExportCitation[]{
  return versionIds.flatMap(versionId=>{
  const version=state.entities[versionId] as unknown as Record<string,unknown>|undefined;
  if(!version||version.entity_type!=='paper_version'||version.lifecycle!=='active')return[];
  const paper=state.entities[version.paper_id as string] as unknown as Record<string,unknown>|undefined;
  if(!paper||paper.entity_type!=='paper'||paper.lifecycle!=='active')return[];
  const details=paper.bibliography_details as Record<string,unknown>|undefined;
  const str=(v:unknown)=>typeof v==='string'&&v.length>0?v:undefined;
  const citation:ExportCitation={id:String(version.id??versionId),title:str(paper.title),authors:Array.isArray(paper.authors)?(paper.authors as unknown[]).map(String):undefined};
  const year=paper.year;if(typeof year==='number')citation.year=String(year);
  citation.venue=str(paper.venue);citation.doi=str(paper.doi);
  if(details){citation.type=str(details.type);citation.volume=str(details.volume);citation.issue=str(details.issue);citation.pages=str(details.pages);citation.publisher=str(details.publisher);citation.publisherPlace=str(details.publisher_place);citation.url=str(details.url);citation.accessedDate=str(details.accessed_date);}
  return[citation];});
 }
 async export(raw:unknown,choose:ChooseOffice):Promise<OfficeExportResult>{
  if(this.pending)return{status:'error',code:'EXPORT_BUSY',message:messageFor('EXPORT_BUSY')};
  this.pending=true;
  try{
   assertJson(raw);const request=Request.parse(raw);
   const before=await this.vault.readSnapshot();
   if(before.recovered)return recoveredExport();
   const note=before.entities[request.note_id] as NoteRecord|undefined;
   if(!note||note.entity_type!=='note'||note.lifecycle!=='active')throw Error('NOTE_UNAVAILABLE');
   if(request.expectedRevision!==undefined&&note.revision!==request.expectedRevision)return{status:'error',code:'EXPORT_REVISION_CHANGED',message:'已提交正文版本已变化，未打开另存对话框；请刷新并核对当前正文后重试导出。'};
   // Renderer must not supply the authoritative body; we read it here from the vault snapshot.
   const sources=canonicalOfficeSources(before,note);
   const revisionHash=officeDependencyHash(before,note);const citations=this.citations(before,sources.versionIds);
   const chosen=await choose({title:note.title,revision:note.revision,note_id:note.id,format:request.format});
   if(chosen===null)return{status:'cancelled'};
   // Re-read after the picker returns: a body edit during the dialog must not be silently swapped in.
   const after=await this.vault.readSnapshot();
   if(after.recovered)return recoveredExport();
   const now=after.entities[request.note_id] as NoteRecord|undefined;
   const currentRevisionHash=now?officeDependencyHash(after,now):'<missing>';
   const frozenAt=new Date().toISOString();
   const receipt=await this.runtime.exportOffice({
    format:request.format,outputPath:chosen,overwrite:request.overwrite===true,vaultPath:this.vault.root,
    snapshot:{noteId:note.id,title:note.title,revision:note.revision,revisionHash,body:note.body as unknown as Parameters<typeof noteSnapshotToExportDocument>[0]['body'],citations,frozenAt,origin:noteOriginOf(note,id=>before.entities[id] as NoteRecord),resolvedSources:sources.sources,sourceDiagnostics:sources.diagnostics},
    loadAsset:this.readAsset,currentRevisionHash,onRevisionChanged:'reject',citationStyle:request.citation_style,
   });
   if(receipt.status==='saved')return{status:'saved',note_id:note.id,format:request.format,revision:note.revision,file_path:receipt.outputPath!,bytes:receipt.bytes!,sha256:receipt.sha256!,formula_count:receipt.formulaCount??0,degraded:receipt.degraded,diagnostics:receipt.diagnostics};
   if(receipt.status==='cancelled')return{status:'cancelled'};
   return{status:'error',code:receipt.code??'EXPORT_FAILED',message:messageFor(receipt.code,receipt.message),diagnostics:receipt.diagnostics};
  }catch(error){
   const io=error as NodeJS.ErrnoException;
   if(io.code==='ENOENT'&&typeof io.path==='string'&&path.isAbsolute(io.path)){
    const relative=path.relative(path.join(this.vault.root,'assets'),io.path);
    if(relative!==''&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep))return{status:'error',code:'EXPORT_VAULT_ASSET_MISSING',message:'项目资产文件缺失，未导出。请恢复原文件后重试；原正文和草稿保持。'};
   }
   const code=(error as{code?:string}).code??String((error as Error).message??'EXPORT_FAILED');
   return{status:'error',code,message:code==='NOTE_UNAVAILABLE'?'笔记不存在或未提交，未导出；原资料保持。':'笔记尚未导出，原正文与本地草稿保持，请重试。'};
  }finally{this.pending=false;}
 }
}
export{messageFor};
export{FILTERS};

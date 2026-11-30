import {checkedExportTarget} from './export-target';
import {cleanupExportTemporary,verifyExportFile} from './export-file-io';
import {publishExportFile} from './publish-export-file';
import{open}from'node:fs/promises';
import path from'node:path';import{randomUUID}from'node:crypto';import{z}from'zod';
import{VaultStore,type Snapshot}from'../store/VaultStore';import{digest}from'../store/storage-io';
import{IdSchema,assertJson}from'../../shared/workspace';import type{ExportNoteResult}from'../../shared/export-api';
import type{NoteRecord,PaperAsset}from'../../shared/workspace-api';import type{EvidenceRecord}from'../../shared/evidence-api';
import{noteToMarkdown}from'../../domain/export/note-markdown';
const Request=z.object({note_id:IdSchema,expectedRevision:z.number().int().positive().safe().optional()}).strict();
export type ChooseMarkdown=(input:{title:string;revision:number;note_id:string})=>Promise<string|null>;
async function targetPath(root:string,chosen:string):Promise<string>{
 if(typeof chosen!=='string'||!path.isAbsolute(chosen)||chosen.includes('\0'))throw Error('INVALID_EXPORT_PATH');
 return checkedExportTarget(root,path.resolve(/\.md$/i.test(chosen)?chosen:chosen+'.md'));
}
/** A narrow main-process capability: canonical note ID in, native picker out. */
export class MarkdownExportService{
 private busy=false;private constructor(private readonly vault:VaultStore){}
 static async open(root:string){return new MarkdownExportService(await VaultStore.open(root));}
 private capture(snapshot:Snapshot,noteId:string){
  if(snapshot.recovered)throw Error('EXPORT_VAULT_RECOVERY_REQUIRED');
  const note=snapshot.entities[noteId]as NoteRecord|undefined;
  if(!note||note.entity_type!=='note'||note.lifecycle!=='active')throw Error('NOTE_UNAVAILABLE');
  const entities=Object.values(snapshot.entities);
  const papers:PaperAsset[]=entities.filter(e=>e.entity_type==='paper_version'&&e.lifecycle==='active').flatMap(version=>{
   const asset=snapshot.entities[version.asset_id];
   return asset?.entity_type==='asset'?[{paperId:version.paper_id,paperVersionId:version.id,assetId:asset.id,sha256:asset.sha256,fileName:asset.original_filename,pageCount:version.page_count}]:[];
  });
  const exported=noteToMarkdown(note,entities.filter(e=>e.entity_type==='evidence')as EvidenceRecord[],papers);
  return{note,exported,fingerprint:digest(JSON.stringify([note,exported.markdown]))};
 }
 async export(raw:unknown,choose:ChooseMarkdown):Promise<ExportNoteResult>{
  if(this.busy)return{status:'error',code:'EXPORT_BUSY',message:'已有另存窗口，请先完成或取消。'};this.busy=true;
  let temporary='';try{
   assertJson(raw);const request=Request.parse(raw),snapshot=await this.vault.readSnapshot(),captured=this.capture(snapshot,request.note_id),{note,exported}=captured;
   if(request.expectedRevision!==undefined&&note.revision!==request.expectedRevision)throw Error('EXPORT_REVISION_CHANGED');
   const chosen=await choose({title:note.title,revision:note.revision,note_id:note.id});if(chosen===null)return{status:'cancelled'};
   const current=this.capture(await this.vault.readSnapshot(),request.note_id);
   if(current.fingerprint!==captured.fingerprint)throw Error('EXPORT_NOTE_CHANGED_DURING_EXPORT');
   const file=await targetPath(this.vault.root,chosen),bytes=Buffer.from(exported.markdown,'utf8');temporary=path.join(path.dirname(file),'.paperbus-export-'+randomUUID()+'.tmp');
   const handle=await open(temporary,'wx');try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
   await publishExportFile(temporary,file);await verifyExportFile(file,bytes.length,digest(bytes));
   return{status:'saved',note_id:note.id,revision:note.revision,file_path:file,bytes:bytes.length,sha256:digest(bytes),losses:exported.losses};
  }catch(error){const code=(error as NodeJS.ErrnoException).code??String((error as Error).message??'EXPORT_FAILED');return{status:'error',code,message:code==='EXPORT_VAULT_RECOVERY_REQUIRED'?'研究库正在使用上一份可用记录，未导出普通笔记。请先核对恢复状态，或使用恢复专用导出，原资料保持。':code==='EXPORT_REVISION_CHANGED'?'已提交正文版本已变更，未打开另存对话框；请核对当前正文后重试。':code==='EXPORT_NOTE_CHANGED_DURING_EXPORT'?'另存期间正文或引用来源已变更，未写入旧结果；请核对当前笔记后重试。':code==='EEXIST'?'目标文件已存在，请选择新文件名；原文件未覆盖。':code==='EXPORT_INSIDE_VAULT'?'请导出到资料库以外的位置，原资料保持。':code==='EXPORT_LINK_NOT_ALLOWED'?'目标路径是链接，请选择普通文件夹。':'笔记导出尚未确认，请核对所选目标文件，再选择新文件名重试；原正文和本地草稿保持。'};
  }finally{await cleanupExportTemporary(temporary);this.busy=false;}
 }
}

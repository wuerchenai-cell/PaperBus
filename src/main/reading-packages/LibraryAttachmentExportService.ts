import {checkedExportTarget} from '../export/export-target';
import {publishVerifiedExport} from '../export/export-file-io';
import path from 'node:path';import {z} from 'zod';
import {IdSchema,RevisionSchema,assertJson} from '../../shared/workspace';
import {VaultStore} from '../store/VaultStore';import {checkedPath,digest,StoreError} from '../store/storage-io';import {readBoundedFile} from '../store/bounded-file';
import {ResourceLibraryService} from './ResourceLibraryService';
const input=z.object({resourceId:IdSchema,expectedRevision:RevisionSchema}).strict();
/** The chooser callback and destination are main-process capabilities. No path
 * supplied by a renderer can reach this writer; existing files are never replaced.
 */
export class LibraryAttachmentExportService{
 constructor(private vault:VaultStore,private choose:(filename:string)=>Promise<string|null>){}
 async export(raw:unknown){
  try{assertJson(raw);const r=input.parse(raw),library=await new ResourceLibraryService(this.vault).list();if(!library.resources.some(e=>e.entity_id===r.resourceId&&e.entity_type==='asset'))throw new StoreError('LIBRARY_ATTACHMENT_UNAVAILABLE');
   const state=await this.vault.readSnapshot(),asset=state.entities[r.resourceId];if(!asset||asset.entity_type!=='asset'||asset.lifecycle!=='active'||asset.revision!==r.expectedRevision)throw new StoreError('LIBRARY_ATTACHMENT_CHANGED');
   const bytes=await readBoundedFile(await checkedPath(this.vault.root,asset.stored_path),50*1024*1024);if(bytes.length!==asset.byte_size||digest(bytes)!==asset.sha256)throw new StoreError('LIBRARY_ATTACHMENT_HASH');
   const name=path.win32.basename(path.posix.basename(asset.original_filename||'attachment.bin')),selected=await this.choose(name);if(!selected)return{status:'cancelled' as const};
   if(!path.isAbsolute(selected)||/[\u0000-\u001f\u007f]/.test(selected))throw new StoreError('LIBRARY_EXPORT_PATH');
   const file=await checkedExportTarget(this.vault.root,path.resolve(selected));const current=(await this.vault.readSnapshot()).entities[r.resourceId];if(!current||current.revision!==asset.revision||current.lifecycle!=='active')throw new StoreError('LIBRARY_ATTACHMENT_CHANGED');
   await publishVerifiedExport(file,bytes,'attachment');
   return{status:'exported' as const,filename:path.basename(selected),bytes:bytes.length,sha256:asset.sha256};
  }catch(e){const rawCode=(e as {code?:string}).code,code=rawCode==='EEXIST'?'LIBRARY_EXPORT_EXISTS':rawCode||'LIBRARY_EXPORT_FAILED';return{status:'error' as const,code,message:code==='LIBRARY_EXPORT_EXISTS'?'此位置已有同名文件，请换一个文件名；已有文件未覆盖。':'附件导出尚未确认，请核对目标文件和来源后，换新文件名重试；原资料保留。',nextAction:'保留原文件，重新选择可写的位置和新文件名。'};}
 }
}

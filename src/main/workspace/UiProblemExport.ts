import {randomUUID} from 'node:crypto';
import {lstat,open,realpath,stat,unlink} from 'node:fs/promises';
import path from 'node:path';
import {requirePlainParent} from '../exchange/ResearchPackageStore';
import {digest,reportCleanupFailure} from '../store/storage-io';
import {publishExportFile} from '../export/publish-export-file';
import type {UiProblemStore} from './UiProblemStore';
import type {UiProblemExportResult} from '../../shared/ui-problem-api';

const inside=(root:string,file:string)=>{const rel=path.relative(root,file);return!rel||rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel);};
/** Exports only an already validated metadata snapshot; exclusive publication
 * also protects files created after the native filename picker returned. */
export class UiProblemExport {
 private busy=false;
 constructor(private readonly store:UiProblemStore,private readonly protectedRoots:string[],private readonly choose:()=>Promise<string|null>){}
 async export():Promise<UiProblemExportResult>{
  if(this.busy)return{status:'error',code:'UI_DIAGNOSTIC_EXPORT_BUSY'};
  this.busy=true;let temporary:string|undefined;
  try {
   const snapshot=await this.store.read();if(snapshot.status!=='ready')return{status:'error',code:'UI_DIAGNOSTIC_UNAVAILABLE'};
   const selected=await this.choose();if(selected===null)return{status:'cancelled'};
   if(!path.isAbsolute(selected)||selected.includes('\0')||/^[\\/]{2}/.test(selected)||path.extname(selected).toLowerCase()!=='.json')throw Error('INVALID_DIAGNOSTIC_DESTINATION');
   const file=path.resolve(selected),parent=await requirePlainParent(path.dirname(file));
   const physical=path.join(await realpath(parent),path.basename(file));
   if(/[<>:"|?*\u0000-\u001f]/.test(path.basename(file))||/[ .]$/.test(file)||/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(path.basename(file)))throw Error('INVALID_DIAGNOSTIC_DESTINATION');
   for(const root of this.protectedRoots){if(inside(path.resolve(root),file))throw Error('DIAGNOSTIC_INTERNAL_DESTINATION');try{
    if(inside(await realpath(root),physical))throw Error('DIAGNOSTIC_INTERNAL_DESTINATION');
    const identity=await stat(root,{bigint:true});for(let cursor=parent;;){const other=await stat(cursor,{bigint:true});if(identity.ino!==0n&&identity.ino===other.ino&&identity.dev===other.dev)throw Error('DIAGNOSTIC_INTERNAL_DESTINATION');const up=path.dirname(cursor);if(up===cursor)break;cursor=up;}
   }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}}
   try{await lstat(physical);return{status:'error',code:'UI_DIAGNOSTIC_TARGET_EXISTS'};}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
   const bytes=Buffer.from(JSON.stringify({format:'paperbus-ui-diagnostic-v1',entries:snapshot.entries},null,2)+'\n');
   temporary=path.join(path.dirname(physical),'.paperbus-diagnostic-'+randomUUID()+'.tmp');
   const handle=await open(temporary,'wx');try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
   await publishExportFile(temporary,physical);
   const published=await open(physical,'r');try{
    if((await published.stat()).size!==bytes.length)throw Error('DIAGNOSTIC_VERIFY_FAILED');
    const actual=Buffer.alloc(bytes.length);let offset=0;while(offset<actual.length){const {bytesRead}=await published.read(actual,offset,actual.length-offset,offset);if(!bytesRead)break;offset+=bytesRead;}
    if(offset!==bytes.length||digest(actual)!==digest(bytes))throw Error('DIAGNOSTIC_VERIFY_FAILED');
   }finally{await published.close();}
   return{status:'exported',bytes:bytes.length,sha256:digest(bytes)};
  }catch(error){return{status:'error',code:(error as NodeJS.ErrnoException).code==='EEXIST'?'UI_DIAGNOSTIC_TARGET_EXISTS':'UI_DIAGNOSTIC_EXPORT_FAILED'};}
  finally{if(temporary)await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')reportCleanupFailure('atomic-temporary-cleanup',error);});this.busy=false;}
 }
}

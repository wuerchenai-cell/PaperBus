import {open,unlink} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {publishExportFile} from './publish-export-file';
import {readBoundedFile} from '../store/bounded-file';
import {digest,reportCleanupFailure} from '../store/storage-io';

/** Verification must not allocate or consume more than the bytes just exported. */
export async function verifyExportFile(file:string,expectedBytes:number,expectedSha256:string):Promise<void>{
 let bytes:Buffer;
 try{bytes=await readBoundedFile(file,Math.max(1,expectedBytes),expectedBytes);}
 catch(error){
  const code=(error as NodeJS.ErrnoException).code;
  if(['FILE_READ_LIMIT','FILE_CHANGED','LINK_NOT_ALLOWED','NOT_A_FILE'].includes(code??''))throw Error('EXPORT_VERIFY_FAILED');
  throw error;
 }
 if(digest(bytes)!==expectedSha256)throw Error('EXPORT_VERIFY_FAILED');
}

export async function cleanupExportTemporary(file:string):Promise<void>{
 if(!file)return;
 try{await unlink(file);}
 catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')reportCleanupFailure('export-temporary-cleanup',error);}
}

/** Caller authenticates and pins the target and captures the source first. */
export async function publishVerifiedExport(file:string,bytes:Buffer,kind:string):Promise<void>{
 if(!/^[a-z-]{1,40}$/.test(kind))throw Error('INVALID_EXPORT_KIND');
 const temporary=path.join(path.dirname(file),'.paperbus-'+kind+'-'+randomUUID()+'.tmp');
 try{
  const handle=await open(temporary,'wx');
  try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
  await publishExportFile(temporary,file);
  await verifyExportFile(file,bytes.length,digest(bytes));
 }finally{await cleanupExportTemporary(temporary);}
}

import {constants} from 'node:fs';
import {copyFile,link,open} from 'node:fs/promises';

const copyFallbackCodes=new Set(['ENOTSUP','EOPNOTSUPP','ENOSYS','EXDEV','EPERM']);

/** Export-only capability: callers authenticate the native-selected destination,
 * write/sync their own temporary file, and verify the published content hash.
 * Existing destinations are never replaced, including on the copy fallback. */
export async function publishExportFile(temporary:string,destination:string):Promise<void>{
  try{
    await link(temporary,destination);
    return;
  }catch(error){
    if(!copyFallbackCodes.has((error as NodeJS.ErrnoException).code??''))throw error;
  }
  await copyFile(temporary,destination,constants.COPYFILE_EXCL);
  const handle=await open(destination,'r+');
  try{await handle.sync();}finally{await handle.close();}
}

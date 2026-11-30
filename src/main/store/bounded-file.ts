import{open,lstat}from'node:fs/promises';
import{StoreError}from'./storage-io';
/** Internal caller authenticates the parent path. Never allocate from an unchecked file size. */
export async function readBoundedFile(file:string,max:number,expectedBytes?:number):Promise<Buffer>{
 if(!Number.isSafeInteger(max)||max<1)throw new StoreError('INVALID_READ_LIMIT');
 const leaf=await lstat(file);if(leaf.isSymbolicLink())throw new StoreError('LINK_NOT_ALLOWED');
 if(!leaf.isFile())throw new StoreError('NOT_A_FILE');
 const fd=await open(file,'r');try{
  const before=await fd.stat();if(!before.isFile()||before.ino!==leaf.ino||before.dev!==leaf.dev)throw new StoreError('FILE_CHANGED');
  if(!Number.isSafeInteger(before.size)||before.size>max||expectedBytes!==undefined&&before.size!==expectedBytes)throw new StoreError('FILE_READ_LIMIT');
  const buffer=Buffer.alloc(before.size+1);let length=0;while(length<buffer.length){const n=await fd.read(buffer,length,buffer.length-length,length);if(!n.bytesRead)break;length+=n.bytesRead;}
  const after=await fd.stat();if(length!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs)throw new StoreError('FILE_CHANGED');
  return buffer.subarray(0,length);
 }finally{await fd.close();}
}

import {lstat,realpath,stat} from 'node:fs/promises';
import path from 'node:path';

function inside(root:string,file:string):boolean{
 const relative=path.relative(root,file);
 return !relative||relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);
}

/** Pin the selected existing parent before revalidating the source or publishing. */
export async function checkedExportTarget(root:string,file:string):Promise<string>{
 if(!path.isAbsolute(file)||file.includes('\0'))throw Error('INVALID_EXPORT_PATH');
 if(inside(path.resolve(root),file))throw Error('EXPORT_INSIDE_VAULT');
 let cursor=path.parse(file).root;
 for(const segment of file.slice(cursor.length).split(path.sep)){
  if(/[<>:"|?*\u0000-\u001f]/.test(segment)||/[ .]$/.test(segment)||/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(segment))throw Error('INVALID_EXPORT_PATH');
  cursor=path.join(cursor,segment);
  try{if((await lstat(cursor)).isSymbolicLink())throw Error('EXPORT_LINK_NOT_ALLOWED');}
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 }
 const physicalRoot=await realpath(root),physicalParent=await realpath(path.dirname(file)),target=path.join(physicalParent,path.basename(file));
 if(inside(physicalRoot,target))throw Error('EXPORT_INSIDE_VAULT');
 const vaultIdentity=await stat(physicalRoot,{bigint:true});
 for(let ancestor=physicalParent;;){
  const identity=await stat(ancestor,{bigint:true});
  if(vaultIdentity.ino!==0n&&identity.dev===vaultIdentity.dev&&identity.ino===vaultIdentity.ino)throw Error('EXPORT_INSIDE_VAULT');
  const parent=path.dirname(ancestor);if(parent===ancestor)break;ancestor=parent;
 }
 return target;
}

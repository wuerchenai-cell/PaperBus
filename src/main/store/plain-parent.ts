import path from 'node:path';
import {lstat} from 'node:fs/promises';

/** Filesystem-only guard. Archive previews must not import a vault or renderer
 * merely to verify that a selected directory has no link ancestors. */
export async function requirePlainParent(parent:string):Promise<string>{
 if(!path.isAbsolute(parent)||parent.includes('\0'))throw Error('INVALID_RESTORE_PARENT');
 const absolute=path.resolve(parent);let cursor=path.parse(absolute).root;
 for(const segment of absolute.slice(cursor.length).split(path.sep).filter(Boolean)){
  cursor=path.join(cursor,segment);const s=await lstat(cursor);
  if(s.isSymbolicLink()||!s.isDirectory())throw Error('RESTORE_LINK_NOT_ALLOWED');
 }
 return absolute;
}

import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

export class StoreError extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.code = code; }
}
export const digest = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
export const encode = (value: unknown): string => JSON.stringify(value) + '\n';

/** Cleanup diagnostics contain a stage and an error code, never user content. */
export function reportCleanupFailure(stage:'atomic-temporary-cleanup'|'writer-lock-cleanup'|'draft-segment-cleanup'|'asset-import-cleanup'|'export-temporary-cleanup',error:unknown):void{
  const candidate=(error as NodeJS.ErrnoException)?.code;
  const code=typeof candidate==='string'&&/^[A-Z0-9_]{1,80}$/.test(candidate)?candidate:'STORAGE_CLEANUP_FAILED';
  try{console.warn('[PaperBus storage cleanup]',stage,code);}catch{/* A diagnostic sink must not replace the operation result. */}
}

export async function directory(folder: string): Promise<void> {
  await mkdir(folder, { recursive: true });
  if ((await lstat(folder)).isSymbolicLink()) throw new StoreError('LINK_NOT_ALLOWED');
}

export async function checkedPath(root: string, relative: string): Promise<string> {
  const target = path.resolve(root, relative);
  const rel = path.relative(root, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new StoreError('INVALID_PATH');
  let cursor = root;
  for (const segment of rel.split(path.sep)) {
    cursor = path.join(cursor, segment);
    try { if ((await lstat(cursor)).isSymbolicLink()) throw new StoreError('LINK_NOT_ALLOWED'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  return target;
}

export async function immutable(root: string, relative: string, bytes: string | Buffer): Promise<void> {
  const target = await checkedPath(root, relative);
  await directory(path.dirname(target));
  try {
    const file = await open(target, 'wx');
    try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    if (!Buffer.from(bytes).equals(await readFile(target))) throw new StoreError('IMMUTABLE_COLLISION');
  }
}

export async function atomic(root: string, relative: string, bytes: string, options: {windowsRenameRetries?:number} = {}): Promise<void> {
  const target = await checkedPath(root, relative);
  await directory(path.dirname(target));
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, 'wx');
    try { await file.writeFile(bytes, 'utf8'); await file.sync(); } finally { await file.close(); }
    // Windows can deny replacement while a short-lived reader holds delete sharing.
    // Retry the same fsynced temporary file; never unlink the destination or weaken CAS.
    const requestedRetries=options.windowsRenameRetries??5;
    const retries=process.platform==='win32'&&Number.isInteger(requestedRetries)?Math.max(0,Math.min(5,requestedRetries)):0;
    for(let attempt=0;;attempt++){
      try{await rename(temporary,target);break;}
      catch(error){if(attempt>=retries||!['EPERM','EACCES','EBUSY'].includes((error as NodeJS.ErrnoException).code??''))throw error;await delay(20*2**attempt);}
    }
  } finally {
    // A completed rename published the replacement; leftover cleanup must not
    // replace that result. File sync + rename alone is not a promise about
    // directory metadata surviving arbitrary power loss. Preserve primary errors.
    await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')reportCleanupFailure('atomic-temporary-cleanup',error);});
  }
}

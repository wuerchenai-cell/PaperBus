import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import type {BigIntStats} from 'node:fs';
import { link, open, lstat, unlink, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import path from 'node:path';
import { isSha256 } from '../../shared/domain';
import { checkedPath, directory, StoreError, reportCleanupFailure } from './storage-io';
import{validAssetLocation}from'./asset-location';

export interface AssetDescriptor { sha256: string; byte_size: number; stored_path: string }
export const MAX_ASSET_BYTES = 50 * 1024 * 1024;

// Share only a scan that is currently in progress. Completed results are never
// retained: the next request must inspect disk again, including after failure.
const verificationsInFlight = new Map<string, Promise<void>>();

function sameFileVersion(left: BigIntStats, right: BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size
    && left.mtimeNs === right.mtimeNs && left.ctimeNs === right.ctimeNs;
}

export class AssetStore {
  readonly root: string;
  constructor(root: string) { this.root = path.resolve(root); }

  async importBytes(input:Buffer,kind:'pdf'|'bin'):Promise<AssetDescriptor>{
    if(!Buffer.isBuffer(input)||input.length<1||input.length>MAX_ASSET_BYTES||!['pdf','bin'].includes(kind))throw new StoreError('INVALID_ASSET_INPUT');
    const bytes=Buffer.from(input);if(kind==='pdf'&&bytes.subarray(0,5).toString('ascii')!=='%PDF-')throw new StoreError('NOT_PDF');
    await directory(this.root);await directory(path.join(this.root,'assets'));const sha256=createHash('sha256').update(bytes).digest('hex'),descriptor={sha256,byte_size:bytes.length,stored_path:`assets/${sha256}.${kind}`},temporary=await checkedPath(this.root,`assets/.incoming-${randomUUID()}`);
    try{const file=await open(temporary,'wx');try{await file.writeFile(bytes);await file.sync();}finally{await file.close();}const destination=await checkedPath(this.root,descriptor.stored_path);try{await link(temporary,destination);}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}await this.verify(descriptor);return descriptor;}finally{await this.cleanupIncoming(temporary);}
  }

  async importPdf(source: string, expected?:{sha256:string;byte_size:number}): Promise<AssetDescriptor> {
    if(expected&&(!isSha256(expected.sha256)||!Number.isSafeInteger(expected.byte_size)||expected.byte_size<1||expected.byte_size>MAX_ASSET_BYTES))throw new StoreError('INVALID_ASSET');
    await directory(this.root);
    await directory(path.join(this.root, 'assets'));
    const temporary = await checkedPath(this.root, `assets/.incoming-${randomUUID()}`);
    const hash = createHash('sha256');
    let bytes = 0;
    try {
      const input = await open(source, 'r');
      try {
        const before = await input.stat({bigint:true});
        if (!before.isFile() || before.size > BigInt(MAX_ASSET_BYTES)) throw new StoreError('PDF_TOO_LARGE_OR_NOT_FILE');
        if(expected&&before.size!==BigInt(expected.byte_size))throw new StoreError('PDF_CHANGED_DURING_IMPORT');
        const header = Buffer.alloc(5);
        const read = await input.read(header, 0, 5, 0);
        if (read.bytesRead !== 5 || header.toString('ascii') !== '%PDF-') throw new StoreError('NOT_PDF');
        // Use the checked handle, not a second open of a replaceable path.
        // One extra byte detects growth without an unbounded disk copy.
        await pipeline(input.createReadStream({autoClose:false,start:0,end:MAX_ASSET_BYTES}), new Transform({transform(chunk:Buffer,_encoding,callback){
          if (bytes + chunk.length > MAX_ASSET_BYTES) { callback(new StoreError('PDF_TOO_LARGE_OR_NOT_FILE')); return; }
          bytes += chunk.length;hash.update(chunk);callback(null,chunk);
        }}), createWriteStream(temporary,{flags:'wx'}));
        const after = await input.stat({bigint:true});
        let named:BigIntStats;
        try { named = await stat(source,{bigint:true}); }
        catch { throw new StoreError('PDF_CHANGED_DURING_IMPORT'); }
        if (bytes !== Number(before.size) || !sameFileVersion(before,after) || !sameFileVersion(after,named)) throw new StoreError('PDF_CHANGED_DURING_IMPORT');
      } finally { await input.close(); }
      const sha256 = hash.digest('hex');
      if(expected&&sha256!==expected.sha256)throw new StoreError('PDF_CHANGED_DURING_IMPORT');
      const file = await open(temporary, 'r+');
      try { await file.sync(); } finally { await file.close(); }
      const descriptor = { sha256, byte_size: bytes, stored_path: `assets/${sha256}.pdf` };
      const destination = await checkedPath(this.root, descriptor.stored_path);
      try { await link(temporary, destination); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      await this.verify(descriptor);
      return descriptor;
    } finally { await this.cleanupIncoming(temporary); }
  }

  private async cleanupIncoming(temporary:string):Promise<void>{
    // Cleanup cannot replace a verified import receipt or its primary error.
    // Retain a denied temporary file for diagnosis; never log user contents.
    await unlink(temporary).catch(error=>{
      if(error.code!=='ENOENT')reportCleanupFailure('asset-import-cleanup',error);
    });
  }

  async verify(asset: AssetDescriptor): Promise<void> {
    if (!isSha256(asset.sha256) || !Number.isSafeInteger(asset.byte_size) || asset.byte_size < 0 || !validAssetLocation(asset.sha256,asset.stored_path)) throw new StoreError('INVALID_ASSET');
    const descriptor = { sha256: asset.sha256, byte_size: asset.byte_size, stored_path: asset.stored_path };
    const key = JSON.stringify([this.root, descriptor.stored_path, descriptor.sha256, descriptor.byte_size]);
    const pending = verificationsInFlight.get(key);
    if (pending) return pending;
    const verification = this.verifyFresh(descriptor);
    verificationsInFlight.set(key, verification);
    try {
      await verification;
    } finally {
      if (verificationsInFlight.get(key) === verification) verificationsInFlight.delete(key);
    }
  }

  private async verifyFresh(asset: AssetDescriptor): Promise<void> {
    const file = await checkedPath(this.root, asset.stored_path);
    const leaf = await lstat(file, {bigint: true});
    if (leaf.isSymbolicLink()) throw new StoreError('LINK_NOT_ALLOWED');
    if (!leaf.isFile() || leaf.size !== BigInt(asset.byte_size)) throw new StoreError('ASSET_MISMATCH');
    const handle = await open(file, 'r');
    try {
      const before = await handle.stat({bigint: true});
      if (!before.isFile() || !sameFileVersion(leaf, before)) throw new StoreError('ASSET_MISMATCH');

      // Bound memory and total work even if another process keeps appending.
      // Read through this handle, rather than reopening the checked path.
      const buffer = Buffer.alloc(Math.min(512 * 1024, asset.byte_size + 1)), hash = createHash('sha256');
      let length = 0;
      while (length <= asset.byte_size) {
        const wanted = Math.min(buffer.length, asset.byte_size - length + 1);
        const {bytesRead} = await handle.read(buffer, 0, wanted, length);
        if (!bytesRead) break;
        hash.update(buffer.subarray(0, bytesRead));
        length += bytesRead;
      }

      const after = await handle.stat({bigint: true});
      const namedPath = await checkedPath(this.root, asset.stored_path);
      const named = await lstat(namedPath, {bigint: true});
      if (named.isSymbolicLink()) throw new StoreError('LINK_NOT_ALLOWED');
      if (length !== asset.byte_size || !named.isFile()
        || !sameFileVersion(before, after) || !sameFileVersion(after, named)
        || hash.digest('hex') !== asset.sha256) throw new StoreError('ASSET_MISMATCH');
    } finally {
      await handle.close();
    }
  }
}

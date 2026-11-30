import {z} from 'zod';
import {readFile} from 'node:fs/promises';
import {DraftEnvelopeSchema,assertJson} from '../../shared/workspace';
import {parseWorkspace} from '../../domain/workspace/runtime';
import type {ConflictCopyResult} from '../../shared/conflict-copy-api';
import {VaultStore} from '../store/VaultStore';
import {checkedPath,digest,encode,immutable} from '../store/storage-io';

const Request=z.object({kind:z.enum(['canvas','drafts']),local:z.unknown(),remote:z.unknown(),pending:z.array(z.unknown()).max(10000)}).strict();
/** Immutable local recovery material. Never advances HEAD or replaces a journal. */
export class ConflictCopyStore{
 private constructor(private readonly vault:VaultStore){}
 static async open(root:string){return new ConflictCopyStore(await VaultStore.openExisting(root));}
 async save(raw:unknown):Promise<ConflictCopyResult>{
  try{
   assertJson(raw);if(Buffer.byteLength(encode(raw))>16*1024*1024)throw Error('CONFLICT_COPY_TOO_LARGE');
   const request=Request.parse(raw);
   const parse=request.kind==='canvas'?parseWorkspace:(value:unknown)=>DraftEnvelopeSchema.parse(value);
   parse(request.local);parse(request.remote);
   const bytes=encode({format:1,...request}),sha256=digest(bytes),relative=`recovery/conflicts/${request.kind}-${sha256}.json`;
   return await this.vault.withWriter(async()=>{
    await immutable(this.vault.root,relative,bytes);
    const persisted=await readFile(await checkedPath(this.vault.root,relative));
    if(digest(persisted)!==sha256)throw Error('CONFLICT_COPY_MISMATCH');
    return{status:'saved',path:relative,bytes:persisted.length,sha256};
   });
  }catch(error){
   const candidate=(error as any)?.code??(error as Error)?.message,code=typeof candidate==='string'&&/^[A-Z0-9_]{1,80}$/.test(candidate)?candidate:'CONFLICT_COPY_FAILED';
   return{status:'error',code,message:'冲突副本未确认保存，当前输入和磁盘内容均保留。请检查空间或文件访问后重试。'};
  }
 }
}

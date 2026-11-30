/** 2026-10-23: authenticate a direct copy origin without a second body or a recursive payload. */
import {isDeepStrictEqual,TextDecoder} from 'node:util';
import type {Entity,Snapshot} from '../store/VaultStore';
import {isValidEntityId,isSha256} from '../../shared/domain';
import {assertJson} from '../../shared/workspace';
import schema from '../../shared/schemas/entities.schema.json';
import {entityValidator} from '../store/EntityValidator';
import {assertFrozenCommitAncestor} from '../maps/AiMapHistoricalSource';
import {digest,StoreError} from '../store/storage-io';

const limit=32*1024*1024,valid=entityValidator(schema);
const own=(value:object,key:string)=>Object.prototype.hasOwnProperty.call(value,key);
const record=(value:unknown):value is Record<string,any>=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const revision=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>=1;
const commitId=(value:unknown):value is string=>typeof value==='string'&&/^c_[a-f0-9]{32}$/.test(value);
const fail=(code:'NOTE_COPY_HISTORY_INVALID'|'NOTE_COPY_HISTORY_UNAVAILABLE'):never=>{throw new StoreError(code);};
function json(raw:Buffer){const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));assertJson(value);return value;}

/** current is a VaultStore-authenticated snapshot (or an authenticated package HEAD).
 * The filesystem reader must also enforce checkedPath and bounded reads. */
export async function assertNoteCopyHistory(note:Entity,current:Snapshot,read:(name:string)=>Promise<Buffer|undefined>):Promise<Entity|undefined>{
  if(!own(note,'copied_from'))return undefined;
  try{
    note=structuredClone(note);current={...current,commit:structuredClone(current.commit)};
    assertJson(note);const from=note.copied_from;
    if(note.entity_type!=='note'||!isValidEntityId(note.id)||!revision(note.revision)||!record(from)||
      Object.keys(from).length!==5||!['version','note_id','note_revision','source_commit_id','note_object_sha256'].every(key=>own(from,key))||
      from.version!==1||!isValidEntityId(from.note_id)||!revision(from.note_revision)||!commitId(from.source_commit_id)||!isSha256(from.note_object_sha256))return fail('NOTE_COPY_HISTORY_INVALID');
    if(current.recovered||current.commit_id!==current.commit.id||current.revision!==current.commit.revision)return fail('NOTE_COPY_HISTORY_UNAVAILABLE');
    const get=async(name:string)=>{const raw=await read(name);if(!Buffer.isBuffer(raw)||raw.length>limit)return fail('NOTE_COPY_HISTORY_UNAVAILABLE');return Buffer.from(raw);};
    let sourceCommit:any;
    if(from.source_commit_id===current.commit_id){
      // The trusted snapshot itself is the anchor; no bare file digest is invented.
      await assertFrozenCommitAncestor(current,from.source_commit_id,async id=>get(`commits/${id}.json`));sourceCommit=current.commit;
    }else{
      let sourceRaw:Buffer|undefined;
      await assertFrozenCommitAncestor(current,from.source_commit_id,async id=>{const raw=await get(`commits/${id}.json`);if(id===from.source_commit_id)sourceRaw=raw;return raw;});
      if(!sourceRaw)return fail('NOTE_COPY_HISTORY_UNAVAILABLE');sourceCommit=json(sourceRaw);
    }
    if(!record(sourceCommit.objects))return fail('NOTE_COPY_HISTORY_UNAVAILABLE');
    // The source snapshot must predate this destination, excluding self/same-commit cycles.
    if(own(sourceCommit.objects,note.id)||!own(sourceCommit.objects,from.note_id))return fail('NOTE_COPY_HISTORY_INVALID');
    const ref=sourceCommit.objects[from.note_id];
    if(!record(ref)||ref.revision!==from.note_revision||ref.sha256!==from.note_object_sha256||
      !Number.isSafeInteger(ref.bytes)||ref.bytes<1||ref.bytes>limit||ref.path!==`objects/${from.note_id}/r${from.note_revision}-${from.note_object_sha256}.json`)return fail('NOTE_COPY_HISTORY_INVALID');
    const raw=await get(ref.path);if(raw.length!==ref.bytes||digest(raw)!==ref.sha256)return fail('NOTE_COPY_HISTORY_UNAVAILABLE');
    const source=json(raw);
    if(!record(source)||source.id!==from.note_id||source.entity_type!=='note'||source.revision!==from.note_revision||source.lifecycle!=='active'||!valid(source)||
      (note.revision===1&&(note.note_scope!=='standalone'||note.lifecycle!=='active'||!isDeepStrictEqual(note.body,source.body))))return fail('NOTE_COPY_HISTORY_INVALID');
    return structuredClone(source);
  }catch(error){
    if((error as{code?:string})?.code==='NOTE_COPY_HISTORY_INVALID')throw error;
    return fail('NOTE_COPY_HISTORY_UNAVAILABLE');
  }
}

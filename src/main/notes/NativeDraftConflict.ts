import {z} from 'zod';
import {DraftEnvelopeSchema,IdSchema,assertJson} from '../../shared/workspace';
import {DRAFT_TRASH_FIELD,draftTrashOf} from '../../shared/draft-trash';
import {NativeDraftMutationSchema,type NativeBinding} from '../../shared/native-note-runtime';
import type {ConflictCopyRequest} from '../../shared/conflict-copy-api';

const Request=z.object({kind:z.literal('drafts'),local:DraftEnvelopeSchema,remote:DraftEnvelopeSchema,pending:z.array(z.unknown()).max(10000)}).strict();
const Pending=z.discriminatedUnion('action',[
  z.object({action:z.literal('put'),draft:z.unknown(),key:IdSchema,request:NativeDraftMutationSchema.optional()}).strict(),
  z.object({action:z.literal('atomic'),identity:z.unknown(),original:z.unknown(),key:IdSchema,request:NativeDraftMutationSchema}).strict(),
]);

/** This port preserves renderer-provided recovery bytes only. It cannot read
 * another view, choose a filesystem path, or save a canvas/workspace snapshot. */
export function boundDraftConflict(binding:NativeBinding,raw:unknown):Extract<ConflictCopyRequest,{kind:'drafts'}>{
  assertJson(raw);
  if(Buffer.byteLength(JSON.stringify(raw),'utf8')>2*1024*1024)throw Error('NATIVE_DRAFT_RECOVERY_TOO_LARGE');
  const request=Request.parse(raw);
  const own=(value:unknown)=>{
    if(!value||typeof value!=='object'||Array.isArray(value))throw Error('NATIVE_DRAFT_RECOVERY_UNBOUND');
    const id=value as Record<string,unknown>;
    if(id.note_id!==binding.noteId||id.view_id!==binding.viewId)throw Error('NATIVE_DRAFT_RECOVERY_UNBOUND');
  };
  for(const doc of [request.local,request.remote]){
    if(doc.schema_version!==1||Object.keys(doc).some(key=>!['schema_version','revision','drafts',DRAFT_TRASH_FIELD].includes(key)))throw Error('NATIVE_DRAFT_RECOVERY_UNSUPPORTED');
    doc.drafts.forEach(own);
    draftTrashOf(doc).forEach(entry=>own(entry.record));
  }
  for(const rawPending of request.pending){
    const pending=Pending.parse(rawPending);
    own(pending.action==='put'?pending.draft:pending.identity);
    if(pending.action==='atomic')own(pending.original);
    const op=pending.request;
    if(op){
      if(op.requestId!==pending.key)throw Error('NATIVE_DRAFT_RECOVERY_REQUEST_MISMATCH');
      own(op.action==='put'?op.draft:op.identity);
      if(pending.action==='put'?op.action!=='put':!['recycle','restore_recycled'].includes(op.action))throw Error('NATIVE_DRAFT_RECOVERY_REQUEST_MISMATCH');
      if(op.action==='restore_recycled'&&op.sourceViewId!==binding.viewId)throw Error('NATIVE_DRAFT_RECOVERY_UNBOUND');
    }
  }
  return request;
}

import {z} from 'zod';
import {assertJson,DraftEnvelopeSchema,DraftRecordSchema,IdSchema,RevisionSchema,type DraftEnvelope} from '../../shared/workspace';
import {draftIdentityKey,type DraftMutation} from '../../shared/draft-api';
import {digest,encode,StoreError} from '../store/storage-io';
import {draftTrashOf,DRAFT_TRASH_FIELD} from '../../shared/draft-trash';

export const MAX_DRAFT_JOURNAL_BYTES = 64 * 1024 * 1024;
export const MAX_DRAFT_REQUEST_BYTES = 8 * 1024 * 1024;
const MAX_IDENTITIES = 10000;
const Identity = z.object({note_id:IdSchema,view_id:IdSchema,base_revision:RevisionSchema}).strict();
const Generation = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER-1);
export const DraftRequestSchema = z.discriminatedUnion('action', [
  z.object({action:z.literal('put'),draft:DraftRecordSchema,expectedGeneration:Generation,requestId:IdSchema}).strict(),
  z.object({action:z.literal('remove'),identity:Identity,expectedGeneration:Generation,requestId:IdSchema}).strict(),
  z.object({action:z.literal('recycle'),identity:Identity,expectedGeneration:Generation,requestId:IdSchema,trashId:IdSchema,recycledAt:z.string().datetime()}).strict(),
  z.object({action:z.literal('restore_recycled'),identity:Identity,expectedGeneration:Generation,requestId:IdSchema,trashId:IdSchema,sourceGeneration:RevisionSchema,sourceViewId:IdSchema}).strict(),
]);
const Version = Identity.extend({generation:RevisionSchema});
const Ledger = z.object({requestId:IdSchema,fingerprint:z.string().regex(/^[a-f0-9]{64}$/),generation:RevisionSchema}).strict();
const JournalSchema = z.object({
  format:RevisionSchema,document:DraftEnvelopeSchema,versions:z.array(Version).max(MAX_IDENTITIES),
  applied:z.array(Ledger).max(256),
}).passthrough();
export type DraftJournal = z.infer<typeof JournalSchema>;
export const isSegmentedDraftJournal = (journal:DraftJournal) => journal.format === 2 && Object.hasOwn(journal,'paperbus_draft_segments');
export const freshDraftJournal = ():DraftJournal => ({format:1,document:{schema_version:1,revision:1,drafts:[]},versions:[],applied:[]});

export function validateDraftJournal(text:string):DraftJournal {
  const value = JSON.parse(text);
  assertJson(value);
  const journal = JournalSchema.parse(value);
  const trash=draftTrashOf(journal);
  const generations = new Map(journal.versions.map(v => [draftIdentityKey(v),v.generation]));
  if (generations.size !== journal.versions.length || new Set(journal.applied.map(x => x.requestId)).size !== journal.applied.length) {
    throw new StoreError('DUPLICATE_JOURNAL_IDENTITY');
  }
  if (journal.format === 1 && journal.document.schema_version === 1) {
    for (const draft of journal.document.drafts) {
      if (generations.get(draftIdentityKey(draft)) !== draft.draft_revision) throw new StoreError('DRAFT_GENERATION_MISMATCH');
    }
    for(const entry of trash)if(entry.record.draft_revision!==entry.source_generation||(generations.get(draftIdentityKey(entry.record))??0)<entry.source_generation+1)throw new StoreError('DRAFT_TRASH_GENERATION_MISMATCH');
  }
  return journal;
}

export function validatePortableDraftJournal(text:string):DraftJournal {
  const journal = validateDraftJournal(text);
  if (isSegmentedDraftJournal(journal)) throw new StoreError('PACKAGE_DRAFT_SEGMENTS_NOT_PORTABLE');
  return journal;
}

function canonical(value:unknown):unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a],[b]) => a.localeCompare(b)).map(([key,item]) => [key,canonical(item)]));
  }
  return value;
}

type Transition =
  | {status:'saved';generation:number;next:DraftJournal;replayed:boolean}
  | {status:'conflict';code:string;message:string};

/** The same CAS transition applies to live requests and durable delta replay. */
export function applyDraftMutation(journal:DraftJournal,request:DraftMutation):Transition {
  const fingerprint = digest(encode(canonical(request)));
  const known = journal.applied.find(item => item.requestId === request.requestId);
  if (known) {
    return known.fingerprint === fingerprint
      ? {status:'saved',next:journal,generation:known.generation,replayed:true}
      : {status:'conflict',code:'DRAFT_REQUEST_REUSE',message:'请求标识对应另一份草稿修改，本次修改仍保留。'};
  }
  const identity = request.action === 'put' ? request.draft : request.identity;
  const key = draftIdentityKey(identity);
  const oldVersion = journal.versions.find(version => draftIdentityKey(version) === key);
  const generation = oldVersion?.generation ?? 0;
  if (generation !== request.expectedGeneration) {
    return {status:'conflict',code:'STALE_DRAFT_GENERATION',message:'此视图的草稿已经更新，本次修改仍保留，未覆盖磁盘稿。'};
  }
  if (generation >= Number.MAX_SAFE_INTEGER-1 || journal.document.revision >= Number.MAX_SAFE_INTEGER) {
    throw new StoreError('DRAFT_REVISION_EXHAUSTED');
  }
  const previous = journal.document.drafts.find(draft => draftIdentityKey(draft) === key);
  const trash=draftTrashOf(journal);
  let nextTrash=trash;
  if(request.action==='recycle'){
    if(!previous)return{status:'conflict',code:'DRAFT_ALREADY_ABSENT',message:'原草稿已变化，请先核对活动稿和回收站。'};
    const existing=trash.find(entry=>entry.trash_id===request.trashId);
    const withoutRevision=(record:Record<string,unknown>)=>{const copy={...record};delete copy.draft_revision;return encode(canonical(copy));};
    if(existing&&withoutRevision(existing.record)!==withoutRevision(previous))return{status:'conflict',code:'DRAFT_TRASH_ID_REUSE',message:'回收标识已使用，未更改任何草稿。'};
    if(!existing){if(trash.length>=10000)throw new StoreError('DRAFT_TRASH_LIMIT');nextTrash=[...trash,{trash_id:request.trashId,source_generation:generation,recycled_at:request.recycledAt,record:structuredClone(previous)}];}
  }
  let restored:typeof previous;
  if(request.action==='restore_recycled'){
    const entry=trash.find(item=>item.trash_id===request.trashId);
    if(!entry||entry.source_generation!==request.sourceGeneration)return{status:'conflict',code:'DRAFT_TRASH_CHANGED',message:'这份回收稿已经变化，请刷新后核对。'};
    if(previous||entry.record.note_id!==identity.note_id||entry.record.base_revision!==identity.base_revision||entry.record.view_id!==request.sourceViewId)return{status:'conflict',code:'DRAFT_RESTORE_TARGET_OCCUPIED',message:'还原位置已有新稿或来源不匹配，没有覆盖。'};
    restored={...structuredClone(entry.record),view_id:identity.view_id};
    nextTrash=trash.filter(item=>item.trash_id!==request.trashId);
  }
  if (request.action === 'remove' && !previous) {
    return {status:'conflict',code:'DRAFT_ALREADY_ABSENT',message:'没有此版本的待清理草稿，原状态保留。'};
  }
  if (!oldVersion && journal.versions.length >= MAX_IDENTITIES) throw new StoreError('DRAFT_IDENTITY_LIMIT');
  const nextGeneration = generation+1;
  const drafts = journal.document.drafts.filter(draft => draftIdentityKey(draft) !== key);
  if (request.action === 'put') drafts.push({...previous,...request.draft,draft_revision:nextGeneration});
  if(restored)drafts.push({...restored,draft_revision:nextGeneration});
  const versions = journal.versions.filter(version => draftIdentityKey(version) !== key);
  versions.push({note_id:identity.note_id,view_id:identity.view_id,base_revision:identity.base_revision,generation:nextGeneration});
  const document:DraftEnvelope = {...journal.document,revision:journal.document.revision+1,drafts};
  const next = {...journal,...(request.action==='recycle'||request.action==='restore_recycled'?{[DRAFT_TRASH_FIELD]:{version:1,entries:nextTrash}}:{}),document,versions,applied:[...journal.applied,{requestId:request.requestId,fingerprint,generation:nextGeneration}].slice(-256)};
  return {status:'saved',generation:nextGeneration,next,replayed:false};
}

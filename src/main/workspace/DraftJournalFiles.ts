import {unlink} from 'node:fs/promises';
import {TextDecoder} from 'node:util';
import {z} from 'zod';
import {assertJson,RevisionSchema} from '../../shared/workspace';
import type {DraftMutation} from '../../shared/draft-api';
import {readBoundedFile} from '../store/bounded-file';
import {atomic,checkedPath,digest,encode,reportCleanupFailure,StoreError} from '../store/storage-io';
import {applyDraftMutation,DraftRequestSchema,freshDraftJournal,isSegmentedDraftJournal,MAX_DRAFT_JOURNAL_BYTES,MAX_DRAFT_REQUEST_BYTES,validateDraftJournal,type DraftJournal} from './DraftJournalFormat';

export const DRAFT_JOURNAL_FILE = 'drafts/note-drafts.json';
const SEGMENT_DIRECTORY = 'drafts/note-draft-segments';
const INLINE_LIMIT = 256 * 1024;
const DELTA_LIMIT = 32;
const DELTA_BYTES = MAX_DRAFT_REQUEST_BYTES;
const utf8 = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const Ref = z.object({
  sha256:z.string().regex(/^[a-f0-9]{64}$/),
  bytes:z.number().int().min(1).max(MAX_DRAFT_JOURNAL_BYTES),
}).strict();
const Segments = z.object({
  version:z.literal(1),checkpoint:Ref,deltas:z.array(Ref).max(DELTA_LIMIT),legacy:Ref.optional(),
}).strict();
const Manifest = z.object({
  format:z.literal(2),
  document:z.object({schema_version:z.literal(2),revision:RevisionSchema,drafts:z.tuple([])}).strict(),
  versions:z.tuple([]),applied:z.tuple([]),paperbus_draft_segments:Segments,
}).strict();
const Delta = z.object({previousRevision:RevisionSchema,request:DraftRequestSchema}).strict();
type Reference = z.infer<typeof Ref>;
type SegmentState = z.infer<typeof Segments>;
type ReadState = {raw?:Buffer;journal:DraftJournal;segments?:SegmentState};

const relativeSegment = (ref:Reference) => `${SEGMENT_DIRECTORY}/${ref.sha256}.json`;
const deltaBytes = (refs:Reference[]) => refs.reduce((sum,ref) => sum+ref.bytes,0);
const writable = (journal:DraftJournal) => journal.format === 1 && journal.document.schema_version === 1;

/** Durable pointer, immutable checkpoints and a bounded number of deltas.
 * Callers must hold the vault writer while publishing or capturing a backup. */
export class DraftJournalFiles {
  private decoded:{raw:Buffer;journal:DraftJournal}|null = null;
  private decodedCheckpoint:{raw:Buffer;journal:DraftJournal}|null = null;
  constructor(private readonly root:string) {}

  private decode(raw:Buffer,checkpoint=false):DraftJournal {
    const cached = checkpoint ? this.decodedCheckpoint : this.decoded;
    if (cached?.raw.equals(raw)) return cached.journal;
    const journal = validateDraftJournal(utf8.decode(raw));
    const next = raw.length <= MAX_DRAFT_REQUEST_BYTES ? {raw,journal} : null;
    if (checkpoint) this.decodedCheckpoint = next;
    else this.decoded = next;
    return journal;
  }

  private async readPointer():Promise<Buffer|undefined> {
    try {
      return await readBoundedFile(await checkedPath(this.root,DRAFT_JOURNAL_FILE),MAX_DRAFT_JOURNAL_BYTES);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') return undefined;
      if (code === 'FILE_READ_LIMIT') throw new StoreError('DRAFT_JOURNAL_TOO_LARGE');
      throw error;
    }
  }

  private async readSegment(ref:Reference):Promise<Buffer> {
    let raw:Buffer;
    try {
      raw = await readBoundedFile(await checkedPath(this.root,relativeSegment(ref)),ref.bytes,ref.bytes);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new StoreError('DRAFT_SEGMENT_MISSING');
      throw error;
    }
    if (digest(raw) !== ref.sha256) throw new StoreError('DRAFT_SEGMENT_MISMATCH');
    return raw;
  }

  private async readState(raw:Buffer):Promise<ReadState> {
    const envelope = this.decode(raw);
    if (!isSegmentedDraftJournal(envelope)) return {raw,journal:envelope};
    const marker = Manifest.parse(envelope);
    const segments = marker.paperbus_draft_segments;
    if (deltaBytes(segments.deltas) > DELTA_BYTES) throw new StoreError('DRAFT_DELTA_LIMIT');
    let journal = this.decode(await this.readSegment(segments.checkpoint),true);
    if (!writable(journal)) throw new StoreError('DRAFT_CHECKPOINT_FORMAT');
    for (const ref of segments.deltas) {
      const rawDelta = JSON.parse(utf8.decode(await this.readSegment(ref)));
      assertJson(rawDelta);
      const delta = Delta.parse(rawDelta);
      if (journal.document.revision !== delta.previousRevision) throw new StoreError('DRAFT_DELTA_SEQUENCE');
      const transition = applyDraftMutation(journal,delta.request);
      if (transition.status !== 'saved' || transition.replayed) throw new StoreError('DRAFT_DELTA_CONFLICT');
      journal = transition.next;
    }
    if (journal.document.revision !== marker.document.revision) throw new StoreError('DRAFT_TIP_MISMATCH');
    return {raw,journal,segments};
  }

  async read():Promise<ReadState> {
    const raw = await this.readPointer();
    if (!raw) return {journal:freshDraftJournal()};
    try {
      return await this.readState(raw);
    } catch (error) {
      // A concurrent compaction may retire a segment behind an older reader.
      // Retry a changed pointer once. A missing segment on the same pointer is corruption.
      if ((error as NodeJS.ErrnoException).code !== 'DRAFT_SEGMENT_MISSING') throw error;
      const current = await this.readPointer();
      if (!current || current.equals(raw)) throw error;
      return this.readState(current);
    }
  }

  async portableSnapshot():Promise<Buffer|undefined> {
    const state = await this.read();
    if (!state.segments) return state.raw;
    const portable = Buffer.from(encode(state.journal),'utf8');
    if (portable.length > MAX_DRAFT_JOURNAL_BYTES) throw new StoreError('DRAFT_JOURNAL_TOO_LARGE');
    return portable;
  }

  private async storeSegment(text:string):Promise<Reference> {
    const bytes = Buffer.from(text,'utf8');
    const ref = {sha256:digest(bytes),bytes:bytes.length};
    const relative = relativeSegment(ref);
    try {
      await this.readSegment(ref);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'DRAFT_SEGMENT_MISSING') throw error;
      await atomic(this.root,relative,text);
    }
    return ref;
  }

  private async retireSegments(previous:SegmentState,next:SegmentState):Promise<void> {
    const keep = new Set([next.checkpoint.sha256,next.legacy?.sha256,...next.deltas.map(ref => ref.sha256)]);
    for (const ref of [previous.checkpoint,...previous.deltas]) {
      if (keep.has(ref.sha256)) continue;
      try {
        await unlink(await checkedPath(this.root,relativeSegment(ref)));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') reportCleanupFailure('draft-segment-cleanup',error);
      }
    }
  }

  async publish(previous:ReadState,request:DraftMutation,next:DraftJournal):Promise<void> {
    const text = encode(next);
    const length = Buffer.byteLength(text);
    if (length > MAX_DRAFT_JOURNAL_BYTES) throw new StoreError('DRAFT_JOURNAL_TOO_LARGE');
    if (!previous.segments && length < INLINE_LIMIT) {
      await atomic(this.root,DRAFT_JOURNAL_FILE,text);
      return;
    }

    const delta = encode({previousRevision:previous.journal.document.revision,request});
    let segments:SegmentState;
    if (!previous.segments) {
      const checkpoint = await this.storeSegment(previous.raw ? utf8.decode(previous.raw) : encode(previous.journal));
      segments = {version:1,checkpoint,deltas:[],...(previous.raw ? {legacy:checkpoint} : {})};
    } else {
      segments = previous.segments;
    }
    const compact = segments.deltas.length >= DELTA_LIMIT || deltaBytes(segments.deltas)+Buffer.byteLength(delta) > DELTA_BYTES;
    const updated:SegmentState = compact
      ? {...segments,checkpoint:await this.storeSegment(text),deltas:[]}
      : {...segments,deltas:[...segments.deltas,await this.storeSegment(delta)]};
    await atomic(this.root,DRAFT_JOURNAL_FILE,encode({
      format:2,document:{schema_version:2,revision:next.document.revision,drafts:[]},
      versions:[],applied:[],paperbus_draft_segments:updated,
    }));
    if (compact) await this.retireSegments(segments,updated);
  }
}

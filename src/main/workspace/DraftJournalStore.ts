import {assertJson} from '../../shared/workspace';
import type {DraftMutation,DraftLoadResult,DraftCommitResult,DraftVersion} from '../../shared/draft-api';
import {VaultStore} from '../store/VaultStore';
import {encode,StoreError} from '../store/storage-io';
import {DraftJournalFiles} from './DraftJournalFiles';
import {applyDraftMutation,DraftRequestSchema,MAX_DRAFT_REQUEST_BYTES,type DraftJournal} from './DraftJournalFormat';
import {draftTrashOf} from '../../shared/draft-trash';

export {validateDraftJournal} from './DraftJournalFormat';

function detail(error:unknown):{code:string;message:string} {
  const code = String((error as {code?:string})?.code || 'DRAFT_IO_OR_FORMAT_ERROR');
  const messages:Record<string,string> = {
    WRITER_BUSY:'另一项保存占用工作区，草稿仍保留，请稍后重试。',
    DRAFT_IDENTITY_LIMIT:'此项目已达到草稿身份记录上限。旧稿和当前修改均保留。',
    DRAFT_JOURNAL_TOO_LARGE:'此项目的草稿超过当前可恢复容量。旧稿和当前修改均保留。',
  };
  return {code,message:messages[code] ?? '草稿无法读取或保存，原文件和当前修改均保留，请检查文件访问后重试。'};
}
const payload = (journal:DraftJournal) => ({
  document:structuredClone(journal.document),
  versions:structuredClone(journal.versions) as DraftVersion[],
  ...(Object.hasOwn(journal,'paperbus_draft_trash')?{trash:structuredClone(draftTrashOf(journal))}:{}),
});
const isReadOnly = (journal:DraftJournal) => journal.format !== 1 || journal.document.schema_version !== 1;

/** Recoverable dirty drafts. Canonical notes still use the vault store. */
export class DraftJournalStore {
  private readonly files:DraftJournalFiles;

  private constructor(private readonly vault:VaultStore) {
    this.files = new DraftJournalFiles(vault.root);
  }

  static async open(root:string):Promise<DraftJournalStore> {
    return new DraftJournalStore(await VaultStore.open(root));
  }

  async load():Promise<DraftLoadResult> {
    try {
      const {raw,journal} = await this.files.read();
      const readonly = isReadOnly(journal);
      return {status:readonly?'read_only':'ready',...payload(journal),persisted:!!raw,
        ...(readonly ? {message:'此草稿来自更新版本，原文件保持只读。'} : {})};
    } catch (error) {
      return {status:'error',document:null,versions:[],persisted:false,...detail(error)};
    }
  }

  async commit(raw:DraftMutation):Promise<DraftCommitResult> {
    try {
      assertJson(raw);
      if (Buffer.byteLength(encode(raw)) > MAX_DRAFT_REQUEST_BYTES) throw new StoreError('DRAFT_REQUEST_TOO_LARGE');
      const request = DraftRequestSchema.parse(raw);
      return await this.vault.withWriter(async () => {
        const previous = await this.files.read();
        const {journal} = previous;
        if (isReadOnly(journal)) return {status:'read_only',...payload(journal),message:'此草稿格式只读，原文件未改。'};
        const result = applyDraftMutation(journal,request);
        if (result.status === 'conflict') return {...result,...payload(journal)};
        if (!result.replayed) await this.files.publish(previous,request,result.next);
        return {status:'saved',...payload(result.next),generation:result.generation,...(result.replayed ? {replayed:true} : {})};
      });
    } catch (error) {
      return {status:'error',document:null,versions:[],...detail(error)};
    }
  }
}

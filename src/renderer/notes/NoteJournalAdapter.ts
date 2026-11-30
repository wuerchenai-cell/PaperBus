/**
 * NoteJournalAdapter —— 把 NoteViewSession 的草稿接到磁盘草稿日志（CW10 API）。
 *
 * 分层（不要混）：
 *   - **正文**：唯一权威，走 WorkspaceService.saveNote；提交成功才有 canonical revision。
 *   - **内存草稿**：CW02 DraftLayer，按 note/view/base 分层，用于即时编辑态。
 *   - **磁盘草稿**：DraftJournalSession（用户交付的 CW10 API），按同样三级键 + 独立 generation。
 *
 * 本适配器只做三件事：
 *   1. 编辑后把 DraftRecord 送 `journal.put`，flush 成功才允许显示「草稿已保存」；
 *   2. 正文提交前捕获 (body, base, generation)；回执匹配后用 **捕获的 generation**
 *      调 `removeConfirmed`，提交期间的新输入不会被误删；
 *   3. 启动恢复时把**同一 note/view 的多个 base** 全部交给调用方选择，
 *      绝不自动挑最新或静默迁移。
 */
import {DraftRecordSchema,type DraftRecord} from "../../shared/workspace";
import { draftIdentityKey, type DraftIdentity } from "../../shared/draft-api";
import type { DraftJournalSession, DraftJournalSnapshot } from "./DraftJournalSession";
import { DraftLayer } from "../../main/workspace/NoteCommitAdapter";
import type { NoteViewSession } from "./NoteViewSession";
import type {SaveNoteInput,SaveNoteResult} from '../../shared/workspace-api';
import {hasHistoryRestoreIntent,historyRestoreRecord,historyRestoreRequest,historyRequestKey,matchingHistoryReceipt} from './history-restore-draft';
import {draftRecycleState,withDraftRecycleState,DRAFT_RECYCLE_FIELD} from './draft-recycle';
import {DraftRecycleController} from './DraftRecycleController';

export interface RestorableDraft {
  identity: DraftIdentity;
  /** 该身份下磁盘草稿的 generation（清理时必须用这个值） */
  generation: number;
  draft: DraftRecord;
  /** 是否还有对应 view 存活；false = 孤立草稿，必须保留并可发现 */
  hasLiveView: boolean;
  /** Independent recycle entry, never an active editor slot. */
  trashId?:string;
  recycledAt?:string;
}

export interface DraftSaveState {
  /** 磁盘草稿是否已确认落盘 */
  persisted: boolean;
  status: DraftJournalSnapshot["status"];
  pending: number;
  message: string;
  code?:string;
}

export class NoteJournalAdapter {
  private readonly journal: DraftJournalSession;
  private readonly drafts: DraftLayer;
  /** 打开中的 view → 它当前的 (note, base)；用于把草稿标为孤立/存活 */
  private readonly liveViews = new Map<string, DraftIdentity>();
  /** An editor can be created before the initial disk read finishes. Keep its
   * session, not a stale body snapshot, until every flush barrier can enqueue it. */
  private readonly deferredSessions = new Set<NoteViewSession>();
  private readonly recycle:DraftRecycleController;

  constructor(journal: DraftJournalSession, drafts: DraftLayer) {
    this.journal = journal;
    this.drafts = drafts;
    this.recycle=new DraftRecycleController(journal);
  }

  async start(): Promise<DraftSaveState> {
    await this.journal.start();
    return this.state();
  }

  state(): DraftSaveState {
    const s = this.journal.getSnapshot();
    const deferred = this.deferredSessions.size;
    return {
      persisted: s.status === "saved" && s.pending === 0 && deferred === 0,
      status: deferred > 0 && s.status === "saved" ? "saving" : s.status,
      pending: s.pending + deferred,
      message: deferred > 0 && s.status === "saved" ? "正在保存启动期间的草稿…" : s.message,
      code:s.code,
    };
  }

  /* ---------------------------------------------------------- 启动恢复 */

  /** 登记一个打开中的视图，供孤立草稿判定使用。 */
  registerView(identity: DraftIdentity): void {
    this.liveViews.set(identity.view_id, { ...identity });
  }

  unregisterView(viewId: string): void {
    this.liveViews.delete(viewId);
  }

  /**
   * 列出可恢复草稿。**同一 note/view 的多个 base 各自一条**，
   * 由调用方选择「恢复 / 保留 / 另存 / 丢弃」，本方法不做任何自动合并或迁移。
   */
  restorable(): RestorableDraft[] {
    const doc = this.journal.getSnapshot().document;
    if (!doc) return [];
    const versions = new Map<string, number>();
    for (const v of this.journal.getSnapshot().versions) {
      versions.set(draftIdentityKey(v), v.generation);
    }
    const records=[...doc.drafts];
    if(this.journal.getSnapshot().status!=='saved'){
      const visibleKeys=new Set(records.map(draftIdentityKey));
      for(const confirmed of this.journal.getConfirmedDrafts())if(hasHistoryRestoreIntent(confirmed)&&!visibleKeys.has(draftIdentityKey(confirmed)))records.push(confirmed);
    }
    const active=records.map((draft) => {
      const identity: DraftIdentity = {
        note_id: draft.note_id,
        view_id: draft.view_id,
        base_revision: draft.base_revision,
      };
      return {
        identity,
        generation: versions.get(draftIdentityKey(identity)) ?? 0,
        draft: draft as DraftRecord,
        hasLiveView: this.liveViews.has(draft.view_id),
      };
    });
    return [...active,...this.journal.getSnapshot().trash.map(entry=>({identity:{note_id:entry.record.note_id,view_id:entry.record.view_id,base_revision:entry.record.base_revision},generation:entry.source_generation,draft:{...structuredClone(entry.record),[DRAFT_RECYCLE_FIELD]:{version:1,state:'recycled',recycledAt:entry.recycled_at}},hasLiveView:false,trashId:entry.trash_id,recycledAt:entry.recycled_at}))];
  }

  /** 同一 (note,view) 存在多个 base 时返回这些 base，供 UI 提示"不能自动选最新"。 */
  baseRevisionsFor(noteId: string, viewId: string): number[] {
    const bases = new Set<number>();
    for (const item of this.restorable().filter(value=>!value.trashId)) {
      if (item.identity.note_id === noteId && item.identity.view_id === viewId) {
        bases.add(item.identity.base_revision);
      }
    }
    return [...bases].sort((a, b) => a - b);
  }

  /**
   * 恢复一份草稿到内存层（**保持它原本的 base**，不改写为最新 revision）。
   * 返回内存层的 draft 身份，供以该 base 构造的 session 使用。
   */
  restore(item: RestorableDraft): DraftRecord {
    if(draftRecycleState(item.draft)!=='active')throw Error('请先从草稿回收站还原此记录，未覆盖正文。');
    const current=this.restorable().filter(value=>!value.trashId).find(value=>draftIdentityKey(value.identity)===draftIdentityKey(item.identity));
    if(!current||item.generation<1||current.generation!==item.generation||JSON.stringify(current.draft)!==JSON.stringify(item.draft))throw Error('这份草稿记录已变化，请刷新后核对，未替换当前输入。');
    const draft = structuredClone(item.draft);
    this.drafts.put(draft);
    return structuredClone(draft);
  }

  /**
   * 「另存为冲突副本」：把该草稿作为新内容交给调用方，不覆盖权威正文。
   * 本方法不创建 entity —— 由调用方走现有新建笔记命令。
   */
  asConflictCopy(item: RestorableDraft): { title: string; body: DraftRecord["body"]; sourceNoteId: string } {
    return {
      title: `草稿副本（${item.identity.view_id} · base rev ${item.identity.base_revision}）`,
      body: structuredClone(item.draft.body),
      sourceNoteId: item.identity.note_id,
    };
  }

  /** User removal is reversible. Canonical ACK cleanup continues to use
   * confirmCommitted, never this recycle operation. */
  discard(item: RestorableDraft): boolean {
    return !this.deferredSessions.size&&draftRecycleState(item.draft)==='active'&&this.recycle.recycle(item);
  }

  restoreRecycled(item:RestorableDraft):boolean{
    return item.trashId?this.recycle.restore(item):this.changeRecycleState(item,'active');
  }

  private changeRecycleState(item:RestorableDraft,state:'active'|'recycled'):boolean{
    const snapshot=this.journal.getSnapshot();
    if(snapshot.status!=='saved'||snapshot.pending||state==='recycled'&&this.deferredSessions.size)return false;
    const current=this.restorable().filter(value=>!value.trashId).find(value=>draftIdentityKey(value.identity)===draftIdentityKey(item.identity));
    if(!current||current.generation!==item.generation||JSON.stringify(current.draft)!==JSON.stringify(item.draft))return false;
    try{return this.journal.put(withDraftRecycleState(current.draft,state));}catch{return false;}
  }

  recycleReceiptMatches(item:RestorableDraft,state:'active'|'recycled'):boolean{
    if(state==='recycled'||item.trashId)return this.recycle.matches(item,state);
    const current=this.restorable().filter(value=>!value.trashId).find(value=>draftIdentityKey(value.identity)===draftIdentityKey(item.identity));
    if(!current||this.journal.getSnapshot().status!=='saved'||this.journal.getSnapshot().pending||current.generation!==item.generation+1||draftRecycleState(current.draft)!==state)return false;
    const strip=(record:DraftRecord)=>{const copy=structuredClone(record);delete copy[DRAFT_RECYCLE_FIELD];delete copy.draft_revision;return copy;};
    return JSON.stringify(strip(current.draft))===JSON.stringify(strip(item.draft));
  }

  /** Confirm this explicit recycle/undo before draining any later editor input.
   * New typing remains a separate pending edit, never a false recycle ACK. */
  async flushRecycle():Promise<void>{await this.journal.flush();}
  restoredIdentity(item:RestorableDraft){return item.trashId?this.recycle.restoredTarget(item):item.identity;}

  alreadyRecycled(session:NoteViewSession):boolean{
    const record=session.draftRecord(),snapshot=this.journal.getSnapshot();
    if(!record||snapshot.status!=='saved'||snapshot.pending||snapshot.document?.drafts.some(value=>draftIdentityKey(value)===draftIdentityKey(record)))return false;
    const key=(value:DraftRecord)=>{const copy=DraftRecordSchema.parse(value);delete copy.draft_revision;return JSON.stringify(copy);};
    return snapshot.trash.some(entry=>key(entry.record)===key(record));
  }
  hasPendingRecycle(session:NoteViewSession):boolean{const record=session.draftRecord();return !!record&&this.journal.hasPendingRecycle(record);}
  async retryRecycle(session:NoteViewSession):Promise<boolean>{
    if(!this.hasPendingRecycle(session))return false;
    await this.journal.retry();return this.alreadyRecycled(session);
  }

  /* ---------------------------------------------------------- 编辑 → 磁盘 */

  /**
   * 把 session 当前草稿送入磁盘日志。
   * 返回 false 表示 journal 拒收（只读/未启动/新建笔记无 base 等），调用方不得显示"已保存"。
   */
  syncSession(session: NoteViewSession): boolean {
    const record = session.draftRecord();
    if (!record) {
      this.deferredSessions.delete(session);
      return false;
    }
    const held=this.journal.getSnapshot().document?.drafts.find(d=>draftIdentityKey(d)===draftIdentityKey(record));
    if(held&&(hasHistoryRestoreIntent(held)||draftRecycleState(held)!=='active')){
      this.deferredSessions.add(session);
      return false;
    }
    this.registerView({
      note_id: record.note_id,
      view_id: record.view_id,
      base_revision: record.base_revision,
    });
    const accepted = this.journal.put(record);
    if (accepted) this.deferredSessions.delete(session);
    else if (!this.journal.getSnapshot().document && this.journal.getSnapshot().status !== "read_only") this.deferredSessions.add(session);
    return accepted;
  }

  /** 等待磁盘确认。只有 resolved 且 persisted 才能显示「草稿已保存」。 */
  async flush(): Promise<DraftSaveState> {
    await this.journal.start();
    for (const session of this.deferredSessions) {
      // Read the current record: later typing wins; explicitly discarded input
      // must not be resurrected by a delayed initialization callback.
      if (!session.draftRecord()) {
        this.deferredSessions.delete(session);
        continue;
      }
      if (!this.syncSession(session)) throw new Error("Startup note draft has not been accepted by the journal");
    }
    await this.journal.flush();
    return this.state();
  }

  /* ---------------------------------------------------------- 正文提交后清理 */

  /**
   * 捕获提交用的草稿身份与 generation。
   * 必须在调用 saveNote **之前**取，且用的是 session 锁定的 base（不是最新 props revision）。
   */
  captureForCommit(session: NoteViewSession): { identity: DraftIdentity; generation: number; bodyKey: string } | null {
    const record = session.draftRecord();
    if (!record) return null;
    const identity: DraftIdentity = {
      note_id: record.note_id,
      view_id: record.view_id,
      base_revision: record.base_revision,
    };
    return {
      identity,
      generation: this.journal.confirmedGeneration(identity),
      bodyKey: JSON.stringify([record.body, record.selection ?? null]),
    };
  }

  /**
   * 正文提交成功后清理磁盘草稿。
   * `removeConfirmed` 内部会拒绝：generation 已前进（提交期间又有输入）或仍有 pending。
   * 所以这里**不需要**也不允许拿"最新 props revision"来判断。
   */
  confirmCommitted(captured: { identity: DraftIdentity; generation: number }): boolean {
    if (captured.generation < 1) return false;
    return this.journal.removeConfirmed(captured.identity, captured.generation);
  }

  /** A history restore is a user-requested write. Its original request must be
   * durable before saveNote is allowed, without replacing the live editor's
   * current body or an unrelated dirty draft. */
  async prepareHistoryRestore(session:NoteViewSession,request:SaveNoteInput,targetRevision:number):Promise<RestorableDraft>{
    if(session.isDirty||session.isComposing)throw Error('请先保存或保留当前草稿，再恢复历史。');
    await this.journal.start();
    if(['error','conflict'].includes(this.journal.getSnapshot().status))await this.journal.retry();
    else await this.journal.flush();
    const record=historyRestoreRecord(request,session.viewId,targetRevision);
    const key=draftIdentityKey(record),existing=this.journal.getSnapshot().document?.drafts.find(d=>draftIdentityKey(d)===key);
    if(existing){
      if(!hasHistoryRestoreIntent(existing)||historyRequestKey(historyRestoreRequest(existing))!==historyRequestKey(request))throw Error('此笔记视图已有其他待处理草稿或恢复请求，原记录保留；请先核对待恢复草稿。');
    }else{
      if(!this.journal.put(record))throw Error('历史恢复请求尚未确认写盘，原正文保持。');
      await this.journal.flush();
    }
    const saved=this.restorable().filter(value=>!value.trashId).find(item=>draftIdentityKey(item.identity)===key);
    if(!saved||saved.generation<1||historyRequestKey(historyRestoreRequest(saved.draft))!==historyRequestKey(request))throw Error('历史恢复请求写盘回执不匹配，未修改正文。');
    return saved;
  }

  /** A valid canonical ACK does not become a failed restore just because the
   * recovery-record cleanup is denied. Keep the intent visible in that case. */
  async completeHistoryRestore(capture:RestorableDraft,request:SaveNoteInput,result:SaveNoteResult):Promise<boolean>{
    if(!matchingHistoryReceipt(request,result))throw Error('历史恢复正文回执不匹配，待确认记录保留。');
    const current=this.restorable().filter(value=>!value.trashId).find(item=>draftIdentityKey(item.identity)===draftIdentityKey(capture.identity));
    if(!current)return this.journal.getSnapshot().status==='saved'&&this.journal.getSnapshot().pending===0;
    if(current.generation!==capture.generation||historyRequestKey(historyRestoreRequest(current.draft))!==historyRequestKey(request))return false;
    if(!this.journal.removeConfirmed(capture.identity,capture.generation))return false;
    try{await this.journal.flush();return !this.restorable().some(item=>draftIdentityKey(item.identity)===draftIdentityKey(capture.identity));}
    catch{return false;}
  }

  /** Reopen only exposes a pending request. Confirmation is an explicit action,
   * uses its original CAS/key/title/body, and never applies a newer base. */
  async confirmHistoryRestore(item:RestorableDraft,save:(request:SaveNoteInput)=>Promise<SaveNoteResult>):Promise<{result:SaveNoteResult;cleaned:boolean}>{
    if(!hasHistoryRestoreIntent(item.draft))throw Error('这不是待确认历史恢复请求。');
    if(item.generation<1)throw Error('历史恢复请求尚未确认写盘，未写入正文。');
    await this.journal.start();
    const before=this.restorable().filter(value=>!value.trashId).find(value=>draftIdentityKey(value.identity)===draftIdentityKey(item.identity));
    if(!before||before.generation!==item.generation||historyRequestKey(historyRestoreRequest(before.draft))!==historyRequestKey(historyRestoreRequest(item.draft)))throw Error('待确认恢复记录已经变化，请刷新后核对；未提交旧请求。');
    const retryingCleanup=this.journal.hasPendingRemoval(item.identity,item.generation);
    if(['error','conflict'].includes(this.journal.getSnapshot().status))await this.journal.retry();else await this.journal.flush();
    const current=this.restorable().filter(value=>!value.trashId).find(value=>draftIdentityKey(value.identity)===draftIdentityKey(item.identity));
    if(current?(current.generation!==item.generation||historyRequestKey(historyRestoreRequest(current.draft))!==historyRequestKey(historyRestoreRequest(item.draft))):!retryingCleanup)throw Error('待确认恢复记录已经变化，请刷新后核对；未提交旧请求。');
    const request=historyRestoreRequest(item.draft),result=await save(request);
    if(result.status!=='saved')return{result,cleaned:false};
    if(!matchingHistoryReceipt(request,result))throw Error('历史恢复回执不匹配，原请求保留，请核对正文后重试。');
    return{result,cleaned:await this.completeHistoryRestore(item,request,result)};
  }
}

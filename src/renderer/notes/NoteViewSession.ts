/**
 * CW07 NoteViewSession —— 单个笔记视图的编辑会话（每 view 一份）。
 *
 * 职责边界（与 CW02 契约一致）：
 *   - 正文权威只有一个：更新走 CW02 NoteCommitAdapter → 现有 saveNote；
 *     新建走本目录 NewNoteCreator（CW02 适配器要求 note_id 合法非空，无法表达新建，
 *     见 r2 自检记录 DEF-002）。
 *   - 草稿分层：note_id + view_id + base_revision 三级键，落在 CW02 DraftLayer。
 *   - CAS：base_revision 在**首次编辑或首次恢复草稿**时锁定；此后任何 props 上的
 *     revision 前进都不得改写它（旧 NoteEditor 用最新 props revision 提交，
 *     会把另一视图刚提交的正文覆盖掉）。
 *   - 每 view 独立：光标/滚动/选区/焦点/组合态互不共享。
 *   - 提交期间继续输入不清空：靠 DraftLayer 的 generation 校验。
 *
 * r2 修复：
 *   DEF-001 幂等键改为定长确定性摘要（原拼接式可达 200+ 字符，超出
 *           ENTITY_ID_PATTERN 的 96 上限 → 真实 saveNote 判请求无效）。
 *   DEF-002 支持新建笔记（authority.noteId === ""，base_revision = 0），
 *           成功后由服务分配的 note.id 接管会话身份。
 */
import type { DraftLayer, NoteCommitAdapter, SubmitNoteInput } from "../../main/workspace/NoteCommitAdapter";
import type { ExistingNoteService, NewNoteCreator } from "../../main/workspace/NewNoteCreator";
import type { SaveNoteResult } from "../../shared/workspace-api";
import type { VersionedBody } from "../../shared/workspace";

/** 选区（与 CW02 SelectionSchema 同构：from<=to）。 */
export interface Selection {
  from: number;
  to: number;
  [key: string]: unknown;
}

/** 父级传下来的权威快照。revision 可能随时前进（别的视图提交了）。 */
export interface NoteAuthority {
  origin?:import('../../domain/notes/candidate-origin').NoteOrigin;
  /** Presentation hint only; the read-only original is fetched by noteId on click. */
  manualAnswerAvailable?:boolean;
  noteId: string;
  title: string;
  revision: number;
  body: VersionedBody;
}

export type SessionStatus = "idle" | "dirty" | "submitting" | "saved" | "conflict" | "error";

export interface SubmitOutcome {
  status: SessionStatus;
  /** 是否真的把本地草稿标记为已提交（false = 保留草稿） */
  acknowledged: boolean;
  result?: SaveNoteResult;
  message?: string;
}

export interface NoteViewSessionOptions {
  viewId: string;
  authority: NoteAuthority;
  drafts: DraftLayer;
  adapter: Pick<NoteCommitAdapter, "submit">;
  /** 新建笔记时必填；更新已有笔记时可不传。 */
  creator?: NewNoteCreator;
  /**
   * 恢复旧基线草稿时显式锁定 base（默认跟随 authority.revision）。
   * 必须传草稿自己的 base_revision，且小于等于权威 revision。
   */
  baseRevision?: number;
  /** 幂等键工厂，测试可注入确定性实现。返回值必须满足 ENTITY_ID_PATTERN。 */
  keyFactory?: (input: {
    noteId: string;
    viewId: string;
    baseRevision: number;
    generation: number;
  }) => string;
}

/** 实体 ID 契约上限：^[a-zA-Z][a-zA-Z0-9_-]{0,95}$ */
const ENTITY_ID_MAX = 96;

/** FNV-1a 64bit（同步、无依赖、跨端一致），把任意长度身份压成定长。 */
function fnv1a64Hex(text: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, "0");
}

/**
 * 默认幂等键：`nk-` + 16 位十六进制 = 19 字符，恒满足 ENTITY_ID_PATTERN。
 * 同一 (noteId, viewId, baseRevision, generation) 必得同一键 → 重试天然幂等。
 */
export const defaultNoteIdempotencyKey = (input: {
  noteId: string;
  viewId: string;
  baseRevision: number;
  generation: number;
}): string => {
  const digest = fnv1a64Hex(
    `${input.noteId}\u0000${input.viewId}\u0000${input.baseRevision}\u0000${input.generation}`,
  );
  const key = `nk-${digest}`;
  if (key.length > ENTITY_ID_MAX) throw new Error("幂等键超出实体 ID 上限");
  return key;
};

export class NoteViewSession {
  readonly viewId: string;
  /** 新建笔记时为 ""，成功后由服务分配的 id 接管。 */
  private noteIdValue: string;

  private authority: NoteAuthority;
  /** CAS 基准：锁定后不再跟随 props。新建笔记从 0 开始。 */
  private baseRevision: number;
  private baseLocked = false;

  private generation = 0;
  private status: SessionStatus = "idle";
  private composing = false;
  private focused = false;
  private preparingAttachment=false;
  private applyingHistory=false;
  private historyRestoreRetry: (() => Promise<void>) | null = null;
  private readonly historyRestoreListeners = new Set<() => void>();
  private lastMessage = "";

  private selection: Selection | null = null;
  private scrollTop = 0;

  private readonly drafts: DraftLayer;
  private readonly adapter: Pick<NoteCommitAdapter, "submit">;
  private readonly creator?: NewNoteCreator;
  private readonly keyFactory: NonNullable<NoteViewSessionOptions["keyFactory"]>;
  /**
   * 新建笔记的未提交草稿。**不能进 CW02 DraftLayer**：DraftRecordSchema 的
   * base_revision 要求 >=1，而新建的 CAS 基准是 0。故在会话内存暂存；
   * 创建成功后正文已落权威，无需再回灌草稿层。持久化归 CW10（README 已声明）。
   */
  private pendingNew: { body: VersionedBody; selection: Selection | null; idempotencyKey: string; generation: number } | null = null;

  constructor(options: NoteViewSessionOptions) {
    this.viewId = options.viewId;
    this.noteIdValue = options.authority.noteId;
    this.authority = options.authority;
    this.baseRevision = this.isNewNote() ? 0 : (options.baseRevision ?? options.authority.revision);
    // 显式钉住的 base 不允许被后续 props 推进改写（恢复旧稿必须保持旧基线）。
    this.baseLocked = !this.isNewNote() && options.baseRevision !== undefined;
    this.drafts = options.drafts;
    this.adapter = options.adapter;
    this.creator = options.creator;
    this.keyFactory = options.keyFactory ?? defaultNoteIdempotencyKey;

    if (this.isNewNote()) {
      if (!this.creator) {
        throw new Error("新建笔记必须提供 creator（NewNoteCreator）");
      }
      return;
    }

    const restored = this.drafts.capture(this.noteIdValue, this.viewId, this.baseRevision);
    if (restored) {
      this.generation = restored.generation;
      this.selection = restored.draft.selection ?? null;
      this.status = "dirty";
      this.baseLocked = true;
      this.lastMessage = "已恢复上次未提交的草稿";
    }
  }

  /* ------------------------------------------------------------ 只读状态 */

  get noteId(): string {
    return this.noteIdValue;
  }
  get base(): number {
    return this.baseRevision;
  }
  get isNew(): boolean {
    return this.isNewNote();
  }
  get isDirty(): boolean {
    return this.status === "dirty" || this.status === "conflict" || this.status === "error";
  }
  get currentStatus(): SessionStatus {
    return this.status;
  }
  get message(): string {
    return this.lastMessage;
  }
  get currentGeneration(): number {
    return this.generation;
  }
  get isComposing(): boolean {
    return this.composing;
  }
  /** Shared close/commit preparation barrier also covers an unconfirmed history restore. */
  get isPreparingAttachment():boolean{return this.preparingAttachment||this.applyingHistory;}
  setPreparingAttachment(value:boolean):void{this.preparingAttachment=value;}
  get isApplyingHistory():boolean{return this.applyingHistory;}
  get hasHistoryRestoreRetry():boolean{return this.historyRestoreRetry!==null;}
  subscribeHistoryRestore(listener:()=>void):()=>void{
    this.historyRestoreListeners.add(listener);
    return()=>{this.historyRestoreListeners.delete(listener);};
  }
  private notifyHistoryRestore():void{
    for(const listener of [...this.historyRestoreListeners])listener();
  }
  setApplyingHistory(value:boolean):void{
    this.applyingHistory=value;
    if(!value)this.historyRestoreRetry=null;
    this.notifyHistoryRestore();
  }
  setHistoryRestoreRetry(retry:(()=>Promise<void>)|null):void{
    this.historyRestoreRetry=retry;
    this.notifyHistoryRestore();
  }
  async retryHistoryRestore():Promise<void>{
    const retry=this.historyRestoreRetry;
    if(!this.applyingHistory||!retry)return;
    await retry();
  }
  get hasFocus(): boolean {
    return this.focused;
  }

  get displayBody(): VersionedBody {
    if (this.isNewNote()) return this.pendingNew ? this.pendingNew.body : this.authority.body;
    const draft = this.drafts.get(this.noteIdValue, this.viewId, this.baseRevision);
    return draft ? (draft.body as VersionedBody) : this.authority.body;
  }

  get displayTitle(): string {
    return this.authority.title;
  }

  inspect() {
    return {
      viewId: this.viewId,
      noteId: this.noteIdValue,
      isNew: this.isNewNote(),
      baseRevision: this.baseRevision,
      authorityRevision: this.authority.revision,
      baseLocked: this.baseLocked,
      generation: this.generation,
      status: this.status,
      composing: this.composing,
      focused: this.focused,
      dirty: this.isDirty,
      selection: this.selection,
      scrollTop: this.scrollTop,
    };
  }

  /* ------------------------------------------------------------ 焦点与 IME */

  setFocus(focused: boolean): void {
    this.focused = focused;
  }

  beginComposition(): void {
    this.composing = true;
  }

  endComposition(): void {
    this.composing = false;
  }

  /* ------------------------------------------------------------ 本地编辑 */

  edit(input: { body: VersionedBody; selection?: Selection | null }): boolean {
    if(this.applyingHistory){this.lastMessage='历史恢复尚未确认，当前正文保持。';return false;}
    if (!this.focused) {
      this.lastMessage = "该视图未获得焦点，输入已忽略";
      return false;
    }
    this.lockBaseIfNeeded();
    this.generation += 1;
    this.selection = input.selection ?? this.selection;

    const key = this.keyFactory({
      noteId: this.noteIdValue,
      viewId: this.viewId,
      baseRevision: this.baseRevision,
      generation: this.generation,
    });

    if (this.isNewNote()) {
      this.pendingNew = {
        body: input.body,
        selection: this.selection,
        idempotencyKey: key,
        generation: this.generation,
      };
    } else {
      this.drafts.put({
        note_id: this.noteIdValue,
        view_id: this.viewId,
        base_revision: this.baseRevision,
        body: input.body,
        selection: this.selection,
        idempotency_key: key,
      });
    }
    this.status = "dirty";
    this.lastMessage = this.isNewNote() ? "新笔记尚未创建，已保存草稿" : "有未提交修改";
    return true;
  }

  setViewport(input: { selection?: Selection | null; scrollTop?: number }): void {
    if (input.selection !== undefined) this.selection = input.selection;
    if (input.scrollTop !== undefined) this.scrollTop = input.scrollTop;
  }

  /* ------------------------------------------------------------ 权威推进 */

  adoptAuthority(next: NoteAuthority): { followed: boolean; conflictsWithLocalDraft: boolean } {
    if (!this.isNewNote() && next.noteId !== this.noteIdValue) {
      throw new Error("权威快照的 noteId 与本视图不一致");
    }
    if (this.isNewNote()) {
      this.authority = { ...this.authority, title: next.title };
      return { followed: false, conflictsWithLocalDraft: false };
    }

    if(next.revision<this.authority.revision)return {followed:false,conflictsWithLocalDraft:false};
    this.authority = next;

    if (this.isDirty || this.baseLocked) {
      const conflictsWithLocalDraft = next.revision !== this.baseRevision;
      if (conflictsWithLocalDraft) {
        this.status = "conflict";
        this.lastMessage = `权威正文已前进到 rev ${next.revision}，本地草稿基于 rev ${this.baseRevision}，已保留待处理`;
      }
      return { followed: false, conflictsWithLocalDraft };
    }

    this.baseRevision = next.revision;
    return { followed: true, conflictsWithLocalDraft: false };
  }

  /* ------------------------------------------------------------ 提交 */

  async submit(): Promise<SubmitOutcome> {
    if(this.isPreparingAttachment)return{status:this.status,acknowledged:false,message:'笔记内容正在处理，正文尚未提交；请等待当前操作完成或确认。'};
    if (this.composing) {
      return { status: this.status, acknowledged: false, message: "输入法组合中，暂不提交" };
    }

    if (this.isNewNote()) {
      if (!this.pendingNew) {
        return { status: this.status, acknowledged: false, message: "没有待提交的草稿" };
      }
      const pending = this.pendingNew;
      this.status = "submitting";
      const result = await this.creator!.create({
        title: this.authority.title,
        body: pending.body,
        idempotencyKey: pending.idempotencyKey,
      });
      if (result.status === "saved" && result.note) {
        const createdId = result.note.id as string;
        const createdRevision = result.note.revision;
        this.pendingNew = null;
        this.noteIdValue = createdId;
        this.baseRevision = createdRevision;
        this.authority = { ...this.authority, noteId: createdId, revision: createdRevision };
        this.baseLocked = false;
        this.status = "saved";
        this.lastMessage = "已创建笔记";
        return { status: "saved", acknowledged: true, result, message: this.lastMessage };
      }
      this.status = result.status === "conflict" ? "conflict" : "error";
      this.lastMessage = result.message ?? "新建笔记失败；草稿已保留";
      return { status: this.status, acknowledged: false, result, message: this.lastMessage };
    }

    const captured = this.drafts.capture(this.noteIdValue, this.viewId, this.baseRevision);
    if (!captured) {
      return { status: this.status, acknowledged: false, message: "没有待提交的草稿" };
    }
    if (!captured.draft.idempotency_key) {
      return { status: "error", acknowledged: false, message: "草稿缺少幂等键，拒绝提交" };
    }
    this.status = "submitting";

    const payload: SubmitNoteInput = {
      note_id: this.noteIdValue,
      view_id: this.viewId,
      expectedRevision: this.baseRevision,
      idempotencyKey: captured.draft.idempotency_key,
      title: this.authority.title,
    };

    const result = await this.adapter.submit(payload);

    if (result.status === "saved") {
      if(result.note)this.authority={noteId:result.note.id,title:result.note.title,revision:result.note.revision,body:result.note.body};
      const stillDirty = this.drafts.capture(this.noteIdValue, this.viewId, this.baseRevision) !== undefined;
      if (stillDirty) {
        this.status = "dirty";
        this.lastMessage = "已保存上一版，提交期间的新输入仍保留为草稿";
        return { status: "saved", acknowledged: false, result, message: this.lastMessage };
      }
      this.status = "saved";
      this.baseLocked = false;
      this.baseRevision = result.note!.revision;
      this.lastMessage = "已保存";
      return { status: "saved", acknowledged: true, result, message: this.lastMessage };
    }

    if (result.status === "conflict") {
      this.status = "conflict";
      this.lastMessage = result.message ?? "修订冲突：本地草稿已保留";
      return { status: "conflict", acknowledged: false, result, message: this.lastMessage };
    }

    this.status = "error";
    this.lastMessage = result.message ?? "保存失败；草稿已保留，可用原幂等键重试";
    return { status: "error", acknowledged: false, result, message: this.lastMessage };
  }

  /**
   * 当前草稿的 DraftRecord（供磁盘草稿日志）。新建笔记尚无 base>=1，
   * 无法进草稿日志，返回 null。
   */
  draftRecord(): import("../../shared/workspace.ts").DraftRecord | null {
    if (this.isNewNote()) return null;
    return this.drafts.get(this.noteIdValue, this.viewId, this.baseRevision) ?? null;
  }

  hasPendingNewDraft(): boolean {
    return this.isNewNote() && this.pendingNew !== null;
  }

  exportConflictCopy(): {
    noteId: string;
    viewId: string;
    baseRevision: number;
    body: VersionedBody;
    title: string;
  } | null {
    const bodyForCopy = this.isNewNote()
      ? this.pendingNew?.body ?? null
      : this.drafts.get(this.noteIdValue, this.viewId, this.baseRevision)?.body ?? null;
    if (!bodyForCopy) return null;
    return {
      noteId: this.noteIdValue,
      viewId: this.viewId,
      baseRevision: this.baseRevision,
      body: bodyForCopy as VersionedBody,
      title: `${this.authority.title}（视图 ${this.viewId} 的冲突副本）`,
    };
  }

  discardDraft(): void {
    if (this.isNewNote()) {
      this.pendingNew = null;
    } else {
      const draft = this.drafts.capture(this.noteIdValue, this.viewId, this.baseRevision);
      if (draft) {
        this.drafts.acknowledge(this.noteIdValue, this.viewId, this.baseRevision, draft.generation);
      }
    }
    this.status = "idle";
    this.lastMessage = "已放弃本地草稿";
  }

  /** A failed user discard must not turn into an automatic canonical save. */
  pauseAutoCommit(message:string):void{
    this.status='error';this.lastMessage=message;
  }

  /* ------------------------------------------------------------ 内部 */

  private isNewNote(): boolean {
    return this.noteIdValue === "";
  }

  private lockBaseIfNeeded(): void {
    if (this.baseLocked) return;
    this.baseRevision = this.isNewNote() ? 0 : this.authority.revision;
    this.baseLocked = true;
  }
}

export type { ExistingNoteService };

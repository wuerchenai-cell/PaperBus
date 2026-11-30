/**
 * NoteSessionRegistry —— 把「画布视图」接到「笔记会话」的宿主适配层（CW07 r2 补齐项）。
 *
 * 背景：`WorkbenchCanvas` 的 `renderTool(view)` **只给 view**，
 * 而 NoteTool 还需要 `note`（权威快照）与 `session`（每 view 唯一）。
 * 上一版把这些交给调用方自己拼，容易在多视图下建出重复会话、或每次渲染都新建会话
 * 而丢掉 CAS 基准。本注册表把这件事固定下来：
 *
 *   - 同一 view_id 永远返回同一个 session（跨重渲染稳定，base_revision 不丢）；
 *   - 全部视图共享**同一个 DraftLayer**（正文唯一权威、草稿按 view 分层）；
 *   - view 被移除时可 prune，避免会话泄漏到已关闭的视图；
 *   - 提供 `makeRenderNoteTool` 直接产出 `renderTool` 可用的渲染函数。
 */
import { DraftLayer, NoteCommitAdapter } from "../../main/workspace/NoteCommitAdapter";
import { NewNoteCreator, type ExistingNoteService } from "../../main/workspace/NewNoteCreator";
import type { NoteAuthority, NoteViewSession } from "./NoteViewSession";
import { NoteViewSession as Session } from "./NoteViewSession";

export interface NoteSessionRegistryOptions {
  service: ExistingNoteService;
  /** 可在测试或 CW10 接草稿落盘时注入既有 DraftLayer。 */
  drafts?: DraftLayer;
  keyFactory?: ConstructorLikeKeyFactory;
}

type ConstructorLikeKeyFactory =
  | ((input: {
      noteId: string;
      viewId: string;
      baseRevision: number;
      generation: number;
    }) => string)
  | undefined;

export class NoteSessionRegistry {
  readonly drafts: DraftLayer;
  private readonly adapter: NoteCommitAdapter;
  private readonly creator: NewNoteCreator;
  private readonly sessions = new Map<string, NoteViewSession>();
  private readonly keyFactory: ConstructorLikeKeyFactory;

  constructor(options: NoteSessionRegistryOptions) {
    this.drafts = options.drafts ?? new DraftLayer();
    this.adapter = new NoteCommitAdapter(options.service as never, this.drafts);
    this.creator = new NewNoteCreator(options.service);
    this.keyFactory = options.keyFactory;
  }

  /**
   * 取（或首次创建）某 view 的会话。
   * 已存在的会话**不会被新传入的 authority 覆盖基准**——只把权威交给 session 自行判定，
   * 这正是"props revision 前进不得改写脏稿 base"的落点。
   */
  sessionFor(viewId: string, authority: NoteAuthority): NoteViewSession {
    const existing = this.sessions.get(viewId);
    if (existing) {
      if (!existing.isNew) existing.adoptAuthority(authority);
      return existing;
    }
    const session = new Session({
      viewId,
      authority,
      drafts: this.drafts,
      adapter: this.adapter,
      creator: this.creator,
      keyFactory: this.keyFactory,
    });
    this.sessions.set(viewId, session);
    return session;
  }

  /**
   * 以**指定旧 base** 重建某视图的会话（恢复旧基线草稿专用）。
   *
   * 为什么必须重建：会话的 CAS 基准在构造时锁定，运行中不可改写——
   * 否则「恢复旧稿」会拿最新 revision 去提交，等于静默覆盖别人。
   * 旧会话被丢弃，但共享 DraftLayer 里的草稿不受影响。
   */
  restoreAt(viewId: string, authority: NoteAuthority, baseRevision: number): NoteViewSession {
    if (!Number.isInteger(baseRevision) || baseRevision < 1 || baseRevision > authority.revision) {
      throw new RangeError(`恢复基准不合法：base=${baseRevision}，权威 rev=${authority.revision}`);
    }
    this.sessions.delete(viewId);
    const session = new Session({
      viewId,
      authority,
      drafts: this.drafts,
      adapter: this.adapter,
      creator: this.creator,
      keyFactory: this.keyFactory,
      baseRevision,
    });
    this.sessions.set(viewId, session);
    return session;
  }

  /** 关闭视图时清理会话（草稿仍在共享 DraftLayer 中，不丢）。 */
  prune(liveViewIds: readonly string[]): string[] {
    const live = new Set(liveViewIds);
    const removed: string[] = [];
    for (const viewId of [...this.sessions.keys()]) {
      if (!live.has(viewId)) {
        this.sessions.delete(viewId);
        removed.push(viewId);
      }
    }
    return removed;
  }

  existingSession(viewId:string):NoteViewSession|undefined{return this.sessions.get(viewId);}
  get size(): number {
    return this.sessions.size;
  }
  get isComposing(): boolean { return [...this.sessions.values()].some(session=>session.isComposing); }
  get isPreparingAttachment():boolean{return[...this.sessions.values()].some(session=>session.isPreparingAttachment);}
  get isSubmitting(): boolean { return [...this.sessions.values()].some(session=>session.inspect().status==='submitting'); }

  has(viewId: string): boolean {
    return this.sessions.has(viewId);
  }
}

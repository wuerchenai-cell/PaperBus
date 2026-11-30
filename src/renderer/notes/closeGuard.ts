/**
 * closeGuard —— 关闭窗口前的草稿守门。
 *
 * 语义（必须与 preload 的聚合保存者一致）：
 *   - 返回 true 才允许关闭；
 *   - flush 抛错（写失败/只读/冲突）一律返回 false，窗口保留，草稿仍在；
 *   - 不吞掉错误信息：调用方可用 `lastFailure` 显示原因。
 *
 * 独立成模块是为了能在无 Electron 的环境里验证「失败保留、修好后放行」。
 */
import type { DraftSaveState } from "./NoteJournalAdapter";

export interface DraftFlushTarget {
  flush(): Promise<DraftSaveState>;
}

export interface DraftCloseGuard {
  (): Promise<boolean>;
  lastFailure(): string;
}

export function createDraftCloseGuard(target: DraftFlushTarget): DraftCloseGuard {
  let failure = "";
  const guard = async (): Promise<boolean> => {
    try {
      const state = await target.flush();
      const ok = state.persisted || state.pending === 0;
      failure = ok ? "" : state.message || "草稿尚未确认落盘";
      return ok;
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
      return false;
    }
  };
  return Object.assign(guard, { lastFailure: () => failure });
}

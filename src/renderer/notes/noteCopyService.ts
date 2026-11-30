/**
 * noteCopyService —— 「草稿另存为新笔记」的真实落库入口。
 *
 * 为什么单独一层：r1 的 `saveAsCopy` 只调用了 `createNote(title)`，
 * 建出来的是一篇**空正文**的新笔记，草稿内容被丢掉。
 * 这里把 `RestorableDraft` 的正文显式交给 `saveNote`（新建语义：
 * noteId 空 + expectedRevision 0），并保证：
 *   - 原笔记正文绝不被改写（只新建 entity）；
 *   - 幂等键由草稿身份派生，同一份草稿重复点击只会得到同一篇笔记。
 */
import type { SaveNoteResult } from "../../shared/workspace-api";
import type { VersionedBody } from "../../shared/workspace";
import type { RestorableDraft } from "./NoteJournalAdapter";

export interface NoteWriteService {
  saveNote(input: {
    noteId: string;
    title: string;
    body: VersionedBody;
    expectedRevision: number;
    idempotencyKey: string;
  }): Promise<SaveNoteResult>;
}

const ENTITY_ID_MAX = 96;

/** FNV-1a 64bit，与 NoteViewSession 使用同一算法，避免引入依赖。 */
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

/** 草稿副本的标题：带来源线索，但不超过 300 字（saveNote 上限）。 */
export function draftCopyTitle(item: RestorableDraft): string {
  const base = `草稿副本（${item.identity.view_id} · base rev ${item.identity.base_revision}）`;
  return base.length > 300 ? base.slice(0, 300) : base;
}

/** 同一份草稿（identity + generation）恒定得到同一幂等键。 */
export function draftCopyKey(item: RestorableDraft): string {
  const key = `nk-${fnv1a64Hex(
    `copy\u0000${item.identity.note_id}\u0000${item.identity.view_id}\u0000${item.identity.base_revision}\u0000${item.generation}`,
  )}`;
  if (key.length > ENTITY_ID_MAX) throw new Error("幂等键超出实体 ID 上限");
  return key;
}

/**
 * 把一份磁盘草稿另存为**真实新笔记实体**。
 * 失败时不删除草稿，返回原样结果供 UI 如实显示。
 */
export async function saveDraftAsNewNote(
  service: NoteWriteService,
  item: RestorableDraft,
  options: { title?: string; idempotencyKey?: string } = {},
): Promise<SaveNoteResult> {
  const body = structuredClone(item.draft.body) as VersionedBody;
  return service.saveNote({
    noteId: "",
    title: options.title ?? draftCopyTitle(item),
    body,
    expectedRevision: 0,
    idempotencyKey: options.idempotencyKey ?? draftCopyKey(item),
  });
}

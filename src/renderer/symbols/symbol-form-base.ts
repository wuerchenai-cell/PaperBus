/**
 * 符号表单的「基线身份」构造：只产出 JSON 值。
 *
 * 背景：`{ id: prior?.id }` 在没有既有符号时会留下自有属性 `id: undefined`；
 * 真实 structured clone 会保留该属性，随后 `assertJson` 以 `non JSON value` 拒绝整份恢复日记，
 * 导致首次保存被卡住（canonical 无符号、无恢复文件）。这里集中收口：
 * 缺失的 id 直接省略，已有 id/revision 原样保留，绝不改动 revision 语义。
 */
export interface SymbolFormBase {
  key: string;
  id?: string;
  revision: number;
}

export interface SymbolIdentity {
  id: string;
  revision: number;
}

/** 新建/切换目标时的基线；没有既有符号就不带 id 属性。 */
export function createFormBase(key: string, existing?: SymbolIdentity | null): SymbolFormBase {
  const base: SymbolFormBase = { key, revision: existing?.revision ?? 0 };
  if (existing && typeof existing.id === 'string' && existing.id) base.id = existing.id;
  return base;
}

/** 提交/草稿里携带的基线视图：null 归一为「无 id、revision 0」。 */
export function draftBaseOf(base: SymbolFormBase | null | undefined): SymbolFormBase {
  if (!base) return { key: '', revision: 0 };
  const out: SymbolFormBase = { key: typeof base.key === 'string' ? base.key : '', revision: Number.isInteger(base.revision) && base.revision >= 0 ? base.revision : 0 };
  if (typeof base.id === 'string' && base.id) out.id = base.id;
  return out;
}

/** 从恢复稿还原基线（旧草稿可能带 id: undefined，这里顺手规整）。 */
export function restoreFormBase(raw: unknown): SymbolFormBase | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as { key?: unknown; id?: unknown; revision?: unknown };
  const revision = typeof value.revision === 'number' && Number.isInteger(value.revision) && value.revision >= 0 ? value.revision : 0;
  const id = typeof value.id === 'string' && value.id ? value.id : undefined;
  const base: SymbolFormBase = { key: typeof value.key === 'string' ? value.key : '', revision };
  if (id) base.id = id;
  return base;
}

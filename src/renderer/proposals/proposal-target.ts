import type { ToolViewInstance } from '../../shared/workspace';

/**
 * 提案目标 → 画布视图定位。
 *
 * 提案里 `item.target` 是笔记实体 id；画布上同一个笔记可能被放置多次。
 * 这里只做纯解析：找到第一个绑定该实体的笔记视图，交给调用方去 reveal。
 * 找不到就返回 null，由调用方给出“该目标不在画布”的明确提示，绝不假装打开了。
 */
export function findProposalTargetView(views: readonly ToolViewInstance[], entityId: string): ToolViewInstance | null {
  if (typeof entityId !== 'string' || !entityId) return null;
  return views.find(view => view.tool_type === 'note' && view.resource_refs.some(ref => ref.entity_id === entityId)) ?? null;
}

export const PROPOSAL_TARGET_MISSING = '该目标不在当前画布上：采用结果已写入研究库，可在“视图”列表里查找对应笔记。';
export const PROPOSAL_TARGET_OPENED = '已定位提案目标笔记视图。';

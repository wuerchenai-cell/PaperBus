/** PDF 选区纯函数：把 DOM Range 的逐字 client rects 按行/近重叠合并，
 * 只影响来源锚点矩形数量，不改变用户实际选择或文字内容。 */
export interface ClientRectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const MAX_ANCHOR_RECTS = 100;

const finiteRect = (rect: ClientRectLike): boolean =>
  [rect.left, rect.top, rect.right, rect.bottom].every(Number.isFinite)
  && rect.right > rect.left && rect.bottom > rect.top;

/** 合并同一行/近重叠矩形；保留不同行与真正跨栏间隙。不截断、不提高合同上限。 */
export function mergeSelectionRects(rects: readonly ClientRectLike[]): ClientRectLike[] {
  const valid = rects.filter(finiteRect).map((rect) => ({ ...rect })).sort((a, b) => a.top - b.top || a.left - b.left);
  const lines: { rects: ClientRectLike[]; top: number; bottom: number; height: number }[] = [];
  for (const rect of valid) {
    const height = rect.bottom - rect.top;
    let line = lines.find((candidate) => {
      const overlap = Math.min(candidate.bottom, rect.bottom) - Math.max(candidate.top, rect.top);
      const minHeight = Math.max(1, Math.min(candidate.height, height));
      return overlap >= minHeight * 0.5 || Math.abs((candidate.top + candidate.bottom) / 2 - (rect.top + rect.bottom) / 2) <= height * 0.35;
    });
    if (!line) {
      line = { rects: [], top: rect.top, bottom: rect.bottom, height };
      lines.push(line);
    }
    line.rects.push(rect);
    line.top = Math.min(line.top, rect.top);
    line.bottom = Math.max(line.bottom, rect.bottom);
    line.height = Math.max(line.height, height);
  }
  const merged: ClientRectLike[] = [];
  for (const line of lines) {
    const ordered = line.rects.sort((a, b) => a.left - b.left);
    const gapAllowance = Math.max(2, line.height * 0.8);
    for (const rect of ordered) {
      const previous = merged[merged.length - 1];
      if (previous && Math.abs(previous.top - line.top) <= line.height * 0.35
        && rect.left <= previous.right + gapAllowance && rect.bottom >= previous.top) {
        previous.left = Math.min(previous.left, rect.left);
        previous.top = Math.min(previous.top, rect.top);
        previous.right = Math.max(previous.right, rect.right);
        previous.bottom = Math.max(previous.bottom, rect.bottom);
      } else {
        merged.push({ ...rect });
      }
    }
  }
  return merged.sort((a, b) => a.top - b.top || a.left - b.left);
}

export function anchorRectError(rects: readonly ClientRectLike[]): string | null {
  if (!rects.length) return '没有可保存的选区矩形；请重新选择文字或区域。';
  if (rects.length > MAX_ANCHOR_RECTS) {
    return `选区包含 ${rects.length} 个矩形，超过 ${MAX_ANCHOR_RECTS} 个来源锚点上限；请缩小选区后重试，原选择保留。`;
  }
  return null;
}

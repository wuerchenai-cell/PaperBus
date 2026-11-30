/** 纯布局层：把 pdfjs 文字项整理为页文本与段落。
 * 目标：双栏按栏聚合、同位叠印去重、英文词边界保真；不把表格/公式/图注伪装成结构化结果。 */
export interface LayoutTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  font?: string | null;
}

export interface LayoutLine {
  y: number;
  top: number;
  bottom: number;
  x0: number;
  x1: number;
  height: number;
  text: string;
  items: LayoutTextItem[];
}

export interface LayoutParagraph {
  kind: 'paragraph';
  text: string;
  bbox: [number, number, number, number] | null;
}

export interface PageLayout {
  pageText: string;
  blocks: LayoutParagraph[];
  mode: 'single' | 'two';
  gutter: number | null;
  dedupedItems: number;
  lineCount: number;
}

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;
const CJK_PUNCT = /[\u3000-\u303f\uff00-\uffef]/;
const NO_SPACE_BEFORE = /[，。；：、！？）》」』”’·,.;:!?)\]}%]/;
const NO_SPACE_AFTER = /[（《「『“‘([{]/;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;

const clampText = (text: string): string => text.replace(CONTROL, '');
const trimmed = (item: LayoutTextItem): string => item.str.trim();
const isWhitespaceItem = (item: LayoutTextItem): boolean => item.str.length > 0 && item.str.trim() === '';
const lastChar = (text: string): string => (text.length ? text[text.length - 1] : '');
const firstChar = (text: string): string => (text.length ? text[0] : '');

/** 同位叠印去重：同文字且近同位置只保留一次；不同位置的真实重复词保留。 */
export function dedupeOverprinted(items: readonly LayoutTextItem[]): { items: LayoutTextItem[]; removed: number } {
  const accepted: LayoutTextItem[] = [];
  let removed = 0;
  for (const raw of items) {
    const item = { ...raw, str: clampText(raw.str) };
    if (!item.str) continue;
    if (!item.str.trim()) {
      const duplicate = accepted.find((other) => isWhitespaceItem(other)
        && Math.abs(other.x - item.x) <= 0.8 && Math.abs(other.y - item.y) <= 0.8
        && Math.abs(other.width - item.width) <= 0.8);
      if (duplicate) removed += 1;
      else accepted.push(item);
      continue;
    }
    if (!Number.isFinite(item.x) || !Number.isFinite(item.y) || !Number.isFinite(item.width) || !Number.isFinite(item.height)
      || item.width < 0 || item.height <= 0) continue;
    const text = item.str.trim();
    const tolerance = Math.max(0.8, 0.22 * item.height);
    const duplicate = accepted.find((other) => trimmed(other) === text && !isWhitespaceItem(other)
      && Math.abs(other.x - item.x) <= tolerance && Math.abs(other.y - item.y) <= tolerance);
    if (duplicate) {
      const x1 = Math.max(duplicate.x + duplicate.width, item.x + item.width);
      duplicate.width = Math.max(duplicate.width, x1 - duplicate.x);
      duplicate.height = Math.max(duplicate.height, item.height);
      removed += 1;
      continue;
    }
    accepted.push(item);
  }
  return { items: accepted, removed };
}

function lineGroups(items: readonly LayoutTextItem[]): LayoutTextItem[][] {
  const lines: { y: number; items: LayoutTextItem[] }[] = [];
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  for (const item of sorted) {
    const tolerance = Math.max(1.2, 0.22 * Math.max(1, item.height));
    let line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= tolerance);
    if (!line) { line = { y: item.y, items: [] }; lines.push(line); }
    line.items.push(item);
  }
  return lines.sort((a, b) => b.y - a.y).map((line) => line.items.sort((a, b) => a.x - b.x || b.width - a.width));
}

function spaceBetween(previous: LayoutTextItem, next: LayoutTextItem): boolean {
  const previousText = previous.str;
  const nextText = next.str;
  if (!previousText || !nextText) return false;
  if (/\s$/.test(previousText) || /^\s/.test(nextText)) return false;
  if (NO_SPACE_BEFORE.test(firstChar(nextText)) || NO_SPACE_AFTER.test(lastChar(previousText))) return false;
  const gap = next.x - (previous.x + previous.width);
  const threshold = Math.max(0.5, 0.18 * Math.max(previous.height, next.height));
  const previousChar = lastChar(previousText);
  const nextChar = firstChar(nextText);
  const bothCjk = CJK.test(previousChar) && CJK.test(nextChar);
  const cjkBoundary = CJK.test(previousChar) || CJK.test(nextChar) || CJK_PUNCT.test(previousChar) || CJK_PUNCT.test(nextChar);
  if (bothCjk) return gap > threshold * 2.2;
  if (cjkBoundary) return gap > threshold * 1.6;
  return gap > threshold;
}

export function joinLineItems(items: readonly LayoutTextItem[]): string {
  let text = '';
  let previous: LayoutTextItem | null = null;
  for (const item of items) {
    if (!item.str) continue;
    if (previous && spaceBetween(previous, item)) text += ' ';
    text += item.str;
    previous = item;
  }
  return text.replace(/\s+/g, ' ').trim();
}

function makeLine(rawItems: readonly LayoutTextItem[]): LayoutLine | null {
  const textItems = rawItems.filter((item) => item.str.trim());
  if (!textItems.length) return null;
  const text = joinLineItems(rawItems);
  if (!text) return null;
  const x0 = Math.min(...textItems.map((item) => item.x));
  const x1 = Math.max(...textItems.map((item) => item.x + item.width));
  const y = Math.min(...textItems.map((item) => item.y));
  const top = Math.max(...textItems.map((item) => item.y + item.height));
  const heights = textItems.map((item) => item.height).sort((a, b) => a - b);
  return { y, top, bottom: y, x0, x1, height: heights[Math.floor(heights.length / 2)] || 10, text, items: [...rawItems] };
}

function joinLines(lines: readonly LayoutLine[]): string {
  let text = '';
  for (const line of lines) {
    if (!text) { text = line.text; continue; }
    const hyphenated = /-$/.test(text) && /^[a-z]/.test(line.text);
    const previousChar = lastChar(text);
    const nextChar = firstChar(line.text);
    const cjkBoundary = (CJK.test(previousChar) && CJK.test(nextChar)) || CJK_PUNCT.test(previousChar) || CJK_PUNCT.test(nextChar);
    text += (hyphenated || cjkBoundary ? '' : ' ') + line.text;
  }
  return text.replace(/\s+/g, ' ').trim();
}

function paragraphsFrom(lines: readonly LayoutLine[]): LayoutParagraph[] {
  if (!lines.length) return [];
  const sorted = [...lines].sort((a, b) => b.y - a.y);
  const gaps = sorted.slice(0, -1).map((line, index) => Math.abs(line.y - sorted[index + 1].y));
  const median = gaps.length ? [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] : 12;
  const breakAt = Math.max(median * 1.8, median + 4);
  const out: LayoutParagraph[] = [];
  let current: LayoutLine[] = [];
  const flush = () => {
    if (!current.length) return;
    const text = joinLines(current).slice(0, 8000);
    if (text) {
      out.push({
        kind: 'paragraph',
        text,
        bbox: [
          Math.min(...current.map((line) => line.x0)),
          Math.min(...current.map((line) => line.y)),
          Math.max(...current.map((line) => line.x1)),
          Math.max(...current.map((line) => line.top)),
        ],
      });
    }
    current = [];
  };
  for (let index = 0; index < sorted.length; index += 1) {
    current.push(sorted[index]);
    const gap = index < sorted.length - 1 ? Math.abs(sorted[index].y - sorted[index + 1].y) : Infinity;
    if (gap > breakAt) flush();
  }
  flush();
  return out;
}

interface GroupStats {
  textItems: LayoutTextItem[];
  x0: number;
  x1: number;
  crossing: number;
  fill: number;
  gutterSeparated: boolean;
}

function groupStats(group: readonly LayoutTextItem[], center: number, band: number, pageWidth: number): GroupStats {
  const textItems = group.filter((item) => item.str.trim());
  const left = textItems.filter((item) => item.x + item.width / 2 < center);
  const right = textItems.filter((item) => item.x + item.width / 2 >= center);
  const leftX1 = left.length ? Math.max(...left.map((item) => item.x + item.width)) : -Infinity;
  const rightX0 = right.length ? Math.min(...right.map((item) => item.x)) : Infinity;
  // Text approaching the gutter is not spanning it; only actual center crossing counts.
  const crossing = textItems.filter((item) => item.x < center && item.x + item.width > center).length;
  const span = textItems.length ? Math.max(...textItems.map((item) => item.x + item.width)) - Math.min(...textItems.map((item) => item.x)) : 0;
  const fill = span > 0 ? textItems.reduce((sum, item) => sum + item.width, 0) / span : 0;
  return {
    textItems,
    x0: textItems.length ? Math.min(...textItems.map((item) => item.x)) : 0,
    x1: textItems.length ? Math.max(...textItems.map((item) => item.x + item.width)) : 0,
    crossing,
    fill,
    gutterSeparated: left.length > 0 && right.length > 0 && crossing === 0 && rightX0 - leftX1 >= Math.max(6, pageWidth * 0.008),
  };
}

/** 正文双栏行段：同位分栏且字号接近正文的行才按栏拆分；大字号标题/作者保留为跨栏段。 */
function columnRuns(groups: readonly LayoutTextItem[][], center: number, band: number, pageWidth: number): { isColumn: Set<number>; two: boolean; bodyHeight: number } {
  const heights = groups.flatMap((group) => group.filter((item) => item.str.trim()).map((item) => item.height)).filter((height) => height >= 7 && height <= 24).sort((a, b) => a - b);
  const medianHeight = heights.length ? heights[Math.floor(heights.length / 2)] : 10;
  const isColumn = new Set<number>();
  groups.forEach((group, index) => {
    const stats = groupStats(group, center, band, pageWidth);
    const textHeights = group.filter((item) => item.str.trim()).map((item) => item.height).sort((a, b) => a - b);
    const height = textHeights.length ? textHeights[0] : 0;
    if (stats.gutterSeparated && height <= medianHeight * 1.08 && stats.fill >= 0.5) isColumn.add(index);
  });
  return { isColumn, two: isColumn.size >= 5, bodyHeight: medianHeight };
}

export function layoutPage(items: readonly LayoutTextItem[], pageWidth: number, _pageHeight: number = Number.POSITIVE_INFINITY): PageLayout {
  if (!Number.isFinite(pageWidth) || pageWidth <= 0) throw new Error('INVALID_PAGE_WIDTH');
  const deduped = dedupeOverprinted(items);
  const accepted = deduped.items;
  const groups = lineGroups(accepted);
  const center = pageWidth / 2;
  const band = Math.max(4, pageWidth * 0.012);
  const runs = columnRuns(groups, center, band, pageWidth);
  if (!runs.two) {
    const lines = groups.map(makeLine).filter((line): line is LayoutLine => Boolean(line));
    return {
      pageText: lines.map((line) => line.text).join('\n'),
      blocks: paragraphsFrom(lines),
      mode: 'single',
      gutter: null,
      dedupedItems: deduped.removed,
      lineCount: lines.length,
    };
  }
  const spans: LayoutLine[] = [];
  const leftLines: LayoutLine[] = [];
  const rightLines: LayoutLine[] = [];
  const pushLine = (line: LayoutLine | null, side: 'left' | 'right' | 'span') => {
    if (!line) return;
    if (side === 'span') spans.push(line);
    else if (side === 'left') leftLines.push(line);
    else rightLines.push(line);
  };
  groups.forEach((group, index) => {
    const stats = groupStats(group, center, band, pageWidth);
    // Once normal body rows establish two columns, sparse equations must not become spans.
    // Larger word-split titles/authors still span; neither page detection nor true crossings relax.
    const sparseBody = stats.gutterSeparated && stats.textItems.every(item => item.height <= runs.bodyHeight * 1.08);
    if (runs.isColumn.has(index) || sparseBody) {
      pushLine(makeLine(group.filter((item) => item.x + item.width / 2 < center)), 'left');
      pushLine(makeLine(group.filter((item) => item.x + item.width / 2 >= center)), 'right');
      return;
    }
    if (stats.x0 < center - band && stats.x1 > center + band && (stats.x1 - stats.x0) >= pageWidth * 0.12) {
      pushLine(makeLine(group), 'span');
      return;
    }
    pushLine(makeLine(group), stats.x1 <= center ? 'left' : 'right');
  });
  spans.sort((a, b) => b.y - a.y);
  leftLines.sort((a, b) => b.y - a.y);
  rightLines.sort((a, b) => b.y - a.y);
  const sequence: LayoutLine[] = [];
  const blocks: LayoutParagraph[] = [];
  let upper = Infinity;
  const emitBand = (topExclusive: number, bottomExclusive: number) => {
    const inBand = (line: LayoutLine) => line.y < topExclusive - 1 && line.y > bottomExclusive + 1;
    const left = leftLines.filter(inBand), right = rightLines.filter(inBand);
    sequence.push(...left, ...right);
    blocks.push(...paragraphsFrom(left), ...paragraphsFrom(right));
  };
  for (const span of spans) {
    emitBand(upper, span.y);
    sequence.push(span);
    blocks.push(...paragraphsFrom([span]));
    upper = span.y;
  }
  emitBand(upper, -Infinity);
  return {
    pageText: sequence.map((line) => line.text).join('\n'),
    blocks,
    mode: 'two',
    gutter: center,
    dedupedItems: deduped.removed,
    lineCount: sequence.length,
  };
}

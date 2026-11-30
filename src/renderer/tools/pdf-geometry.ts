/** PDF 页面几何纯函数：把视口 CSS 坐标与 PDF 页面裁剪坐标互转，并定义对开双页的页码/导航。
 * 稳定坐标合同沿用现有 `unrotated_crop_top_left_normalized`：
 * x 向右、y 从 CropBox 上边向下，均按 CropBox 宽高归一化；旋转只影响投影，不改变锚点。 */
export type PdfMatrix = readonly [number, number, number, number, number, number];
export type AnchorRect = [number, number, number, number];
export interface PdfCropBox { x: number; y: number; width: number; height: number }
export interface PdfViewportGeometry { width: number; height: number; transform: PdfMatrix; crop: PdfCropBox; rotation: number }
export interface CssRect { left: number; top: number; right: number; bottom: number }
export interface PercentRect { left: number; top: number; width: number; height: number }
export type PdfSpread = 'single' | 'facing';

const EPS = 1e-9;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const finite = (value: number) => Number.isFinite(value);

export function applyPdfMatrix(matrix: PdfMatrix, x: number, y: number): [number, number] {
  return [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];
}

export function invertPdfMatrix(matrix: PdfMatrix): PdfMatrix | null {
  const [a, b, c, d, e, f] = matrix;
  const det = a * d - b * c;
  if (!finite(det) || Math.abs(det) < 1e-12) return null;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export function normalizePdfPoint(x: number, y: number, crop: PdfCropBox): [number, number] {
  return [(x - crop.x) / crop.width, (crop.y + crop.height - y) / crop.height];
}

export function denormalizePdfPoint(nx: number, ny: number, crop: PdfCropBox): [number, number] {
  return [crop.x + nx * crop.width, crop.y + crop.height - ny * crop.height];
}

function rectFromCorners(points: readonly [number, number][]): AnchorRect | null {
  if (!points.length || points.some(([x, y]) => !finite(x) || !finite(y))) return null;
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
  if (right - left <= EPS || bottom - top <= EPS) return null;
  return [left, top, right, bottom];
}

/** CSS 视口矩形（相对页面左上角、未乘工作区画布缩放）→ 稳定 PDF 归一化矩形。 */
export function cssRectToAnchorRect(rect: CssRect, viewport: PdfViewportGeometry): AnchorRect | null {
  if (![rect.left, rect.top, rect.right, rect.bottom, viewport.width, viewport.height,
    viewport.crop.x, viewport.crop.y, viewport.crop.width, viewport.crop.height].every(finite)) return null;
  if (rect.right - rect.left <= EPS || rect.bottom - rect.top <= EPS) return null;
  if (viewport.crop.width <= 0 || viewport.crop.height <= 0) return null;
  const inverse = invertPdfMatrix(viewport.transform);
  if (!inverse) return null;
  const corners = [[rect.left, rect.top], [rect.left, rect.bottom], [rect.right, rect.top], [rect.right, rect.bottom]]
    .map(([x, y]) => applyPdfMatrix(inverse, x, y))
    .map(([x, y]) => normalizePdfPoint(x, y, viewport.crop))
    .map(([x, y]) => [clamp(x, 0, 1), clamp(y, 0, 1)] as [number, number]);
  return rectFromCorners(corners);
}

/** 稳定 PDF 归一化矩形 → 当前视口 CSS 矩形（用于高亮与回跳定位）。 */
export function anchorRectToCssRect(rect: AnchorRect, viewport: PdfViewportGeometry): CssRect | null {
  if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(finite)) return null;
  if (viewport.crop.width <= 0 || viewport.crop.height <= 0 || viewport.width <= 0 || viewport.height <= 0) return null;
  const points = [[rect[0], rect[1]], [rect[2], rect[1]], [rect[0], rect[3]], [rect[2], rect[3]]]
    .map(([x, y]) => denormalizePdfPoint(x, y, viewport.crop))
    .map(([x, y]) => applyPdfMatrix(viewport.transform, x, y))
    .map(([x, y]) => [clamp(x, 0, viewport.width), clamp(y, 0, viewport.height)] as [number, number]);
  const box = rectFromCorners(points);
  return box ? { left: box[0], top: box[1], right: box[2], bottom: box[3] } : null;
}

export function anchorRectToPercent(rect: AnchorRect, viewport: PdfViewportGeometry): PercentRect | null {
  const css = anchorRectToCssRect(rect, viewport);
  if (!css || viewport.width <= 0 || viewport.height <= 0) return null;
  return { left: css.left / viewport.width, top: css.top / viewport.height,
    width: (css.right - css.left) / viewport.width, height: (css.bottom - css.top) / viewport.height };
}

/** Missing cover preference retains the historic 1 / 2-3 arrangement for saved views and callers. */
export function spreadPageIndexes(pageIndex: number, pageCount: number, spread: PdfSpread, coverSeparate = true): { primary: number; secondary: number | null } {
  const count = Math.max(1, Math.floor(Number.isFinite(pageCount) ? pageCount : 1));
  const index = clamp(Math.floor(Number.isFinite(pageIndex) ? pageIndex : 0), 0, count - 1);
  if (spread !== 'facing') return { primary: index, secondary: null };
  if (coverSeparate && index === 0) return { primary: 0, secondary: null };
  const start = coverSeparate ? 1 : 0;
  const primary = start + Math.floor((index - start) / 2) * 2;
  const secondary = primary + 1 < count ? primary + 1 : null;
  return { primary, secondary };
}

export function spreadNavigation(pageIndex: number, direction: -1 | 1, pageCount: number, spread: PdfSpread, coverSeparate = true): number {
  const count = Math.max(1, Math.floor(Number.isFinite(pageCount) ? pageCount : 1));
  const { primary } = spreadPageIndexes(pageIndex, count, spread, coverSeparate);
  if (spread !== 'facing') return clamp(primary + direction, 0, count - 1);
  if (coverSeparate && primary === 0) return direction > 0 && count > 1 ? 1 : 0;
  if (direction < 0) return Math.max(0, primary - 2);
  const next = primary + 2;
  return next < count ? next : primary;
}

export function spreadIndicator(pageIndex: number, pageCount: number, spread: PdfSpread, coverSeparate = true): { from: number; to: number; total: number; text: string } {
  const count = Math.max(1, Math.floor(Number.isFinite(pageCount) ? pageCount : 1));
  const { primary, secondary } = spreadPageIndexes(pageIndex, count, spread, coverSeparate);
  if (secondary === null) return { from: primary + 1, to: primary + 1, total: count, text: `第 ${primary + 1} 页 / 共 ${count} 页` };
  return { from: primary + 1, to: secondary + 1, total: count, text: `第 ${primary + 1}–${secondary + 1} 页 / 共 ${count} 页` };
}

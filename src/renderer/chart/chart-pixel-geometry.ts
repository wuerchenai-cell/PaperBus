/** Chart canvas content-box → stable PDF anchor and unrotated pixel basis.
 * CSS border/padding are excluded before applying PDF.js viewport transform;
 * rotation/crop are handled by the shared pdf-geometry helpers. */
import { applyPdfMatrix, invertPdfMatrix, cssRectToAnchorRect, type AnchorRect, type PdfViewportGeometry } from '../tools/pdf-geometry';

export interface CanvasBox { left: number; top: number; width: number; height: number }
export interface Edges { left: number; top: number; right: number; bottom: number }
export interface BasisPixelSize { width: number; height: number }
export interface BasisPoint { x: number; y: number }

export function canvasContentBox(bounds: DOMRect | { left: number; top: number; width: number; height: number }, edges: Edges, layout?: { width: number; height: number; boxSizing: string }): CanvasBox | null {
  if (layout) {
    const borderWidth = layout.width + (layout.boxSizing === 'border-box' ? 0 : edges.left + edges.right);
    const borderHeight = layout.height + (layout.boxSizing === 'border-box' ? 0 : edges.top + edges.bottom);
    if (![borderWidth, borderHeight, bounds.width, bounds.height].every(Number.isFinite) || borderWidth <= 0 || borderHeight <= 0 || bounds.width <= 0 || bounds.height <= 0) return null;
    const scaleX = bounds.width / borderWidth, scaleY = bounds.height / borderHeight;
    edges = { left: edges.left * scaleX, right: edges.right * scaleX, top: edges.top * scaleY, bottom: edges.bottom * scaleY };
  }
  const left = bounds.left + edges.left;
  const top = bounds.top + edges.top;
  const width = bounds.width - edges.left - edges.right;
  const height = bounds.height - edges.top - edges.bottom;
  if (![left, top, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  return { left, top, width, height };
}

export function pointInsideContent(clientX: number, clientY: number, box: CanvasBox): boolean {
  return clientX >= box.left && clientX <= box.left + box.width && clientY >= box.top && clientY <= box.top + box.height;
}

/** CSS content point → stable normalized CropBox point (x right, y from top). */
export function cssPointToAnchor(clientX: number, clientY: number, box: CanvasBox, viewport: PdfViewportGeometry): [number, number] | null {
  if (!pointInsideContent(clientX, clientY, box)) return null;
  const inverse = invertPdfMatrix(viewport.transform);
  if (!inverse) return null;
  const cssX = ((clientX - box.left) / box.width) * viewport.width;
  const cssY = ((clientY - box.top) / box.height) * viewport.height;
  const [pdfX, pdfY] = applyPdfMatrix(inverse, cssX, cssY);
  const nx = (pdfX - viewport.crop.x) / viewport.crop.width;
  const ny = (viewport.crop.y + viewport.crop.height - pdfY) / viewport.crop.height;
  if (![nx, ny].every(Number.isFinite) || nx < 0 || nx > 1 || ny < 0 || ny > 1) return null;
  return [nx, ny];
}

/** CSS content point → unrotated pixel basis used by calibration and series. */
export function cssPointToBasis(clientX: number, clientY: number, box: CanvasBox, viewport: PdfViewportGeometry, basis: BasisPixelSize): BasisPoint | null {
  const anchor = cssPointToAnchor(clientX, clientY, box, viewport);
  if (!anchor || !(basis.width > 0) || !(basis.height > 0)) return null;
  return { x: anchor[0] * basis.width, y: anchor[1] * basis.height };
}

/** CSS drag rectangle → stable CropBox anchor; four corners are transformed. */
export function cssDragToAnchor(start: { x: number; y: number }, end: { x: number; y: number }, box: CanvasBox, viewport: PdfViewportGeometry): AnchorRect | null {
  if (!pointInsideContent(start.x, start.y, box) || !pointInsideContent(end.x, end.y, box)) return null;
  const contentX = (x: number) => ((x - box.left) / box.width) * viewport.width;
  const contentY = (y: number) => ((y - box.top) / box.height) * viewport.height;
  const rect = { left: contentX(Math.min(start.x, end.x)), top: contentY(Math.min(start.y, end.y)), right: contentX(Math.max(start.x, end.x)), bottom: contentY(Math.max(start.y, end.y)) };
  return cssRectToAnchorRect(rect, viewport);
}

/** Stable anchor → display CSS percentage within the unrotated PDF viewport. */
export function anchorToDisplayPercent(anchor: AnchorRect, viewport: PdfViewportGeometry): [number, number, number, number] | null {
  const inverse = invertPdfMatrix(viewport.transform);
  if (!inverse) return null;
  const points = [[anchor[0], anchor[1]], [anchor[2], anchor[1]], [anchor[0], anchor[3]], [anchor[2], anchor[3]]]
    .map(([nx, ny]) => [viewport.crop.x + nx * viewport.crop.width, viewport.crop.y + viewport.crop.height - ny * viewport.crop.height] as [number, number])
    .map(([x, y]) => applyPdfMatrix(viewport.transform, x, y));
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
  const left = Math.min(...xs) / viewport.width, top = Math.min(...ys) / viewport.height;
  const right = Math.max(...xs) / viewport.width, bottom = Math.max(...ys) / viewport.height;
  return [left, top, right - left, bottom - top];
}

import type { PdfLocalState } from '../../shared/workspace';

export type PdfLayoutMode = 'continuous' | 'single' | 'spread';
export interface PdfPageSize { width: number; height: number }
export interface PdfPagePosition extends PdfPageSize { pageIndex: number; top: number }
export interface PdfDocumentLayout { pages: PdfPagePosition[]; height: number; width: number; scale: number }
export const PDF_PAGE_GAP = 16;
export const PDF_READING_PADDING = 16;

/** Old facing views remain facing; other old views adopt continuous reading. */
export function pdfLayoutMode(state: PdfLocalState): PdfLayoutMode {
  if (state.pdf_layout_mode === 'single' || state.pdf_layout_mode === 'spread' || state.pdf_layout_mode === 'continuous') return state.pdf_layout_mode;
  return state.pdf_spread === 'facing' ? 'spread' : 'continuous';
}

/** Unknown pages use an estimate, never a full-resolution bitmap. */
export function pdfDocumentLayout(count: number, scale: number, sizes: Readonly<Record<number, PdfPageSize>>, fallback: PdfPageSize): PdfDocumentLayout {
  let top = 0, width = 0;
  const pages: PdfPagePosition[] = [];
  for (let pageIndex = 0; pageIndex < count; pageIndex++) {
    const size = sizes[pageIndex] || fallback;
    const page = { pageIndex, top, width: size.width * scale, height: size.height * scale };
    pages.push(page); width = Math.max(width, page.width); top += page.height + PDF_PAGE_GAP;
  }
  return { pages, height: Math.max(0, top - PDF_PAGE_GAP), width, scale };
}

/** The inter-page gap remains a fixed CSS distance during PDF zoom. */
export function pdfPageTopAtScale(layout: PdfDocumentLayout, pageIndex: number, scale: number): number {
  const top = layout.pages[pageIndex].top;
  if (scale === layout.scale) return top;
  const gaps = pageIndex * PDF_PAGE_GAP;
  return (top - gaps) * (scale / layout.scale) + gaps;
}

/** The same sorted page positions can be searched at any requested scale. */
export function pdfPageAtOffset(layout: PdfDocumentLayout, scrollTop: number, scale = layout.scale): PdfPagePosition {
  const offset = Math.max(0, scrollTop - PDF_READING_PADDING);
  let low = 0, high = layout.pages.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (pdfPageTopAtScale(layout, middle, scale) <= offset) low = middle; else high = middle - 1;
  }
  const page = layout.pages[low];
  if (scale === layout.scale) return page;
  const ratio = scale / layout.scale;
  return { ...page, top: pdfPageTopAtScale(layout, low, scale), width: page.width * ratio, height: page.height * ratio };
}

/** Keep only the visible interval and one adjacent page on each side alive. */
export function pdfVisiblePages(layout: PdfDocumentLayout, top: number, height: number): number[] {
  const from = Math.max(0, pdfPageAtOffset(layout, top).pageIndex - 1);
  const to = Math.min(layout.pages.length - 1, pdfPageAtOffset(layout, top + Math.max(1, height)).pageIndex + 1);
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

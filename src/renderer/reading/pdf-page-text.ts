import type { QuicklookDocument } from './pdf-quicklook';

export interface PdfPageText {
  pageIndex: number;
  text: string;
  truncated: boolean;
  noText: boolean;
}
export type ReadPdfPageText = (pageIndex: number, options: { signal: AbortSignal }) => Promise<PdfPageText>;

/** Original text-layer order only. No generated prose, OCR, normalization of
 * formulas or promise of a correct reading order for columns and scripts. */
export async function readPdfPageText(
  document: QuicklookDocument,
  pageIndex: number,
  options: { signal?: AbortSignal } = {},
): Promise<PdfPageText> {
  const active = () => {
    if (options.signal?.aborted) throw new DOMException('文字视图已停止接收', 'AbortError');
  };
  active();
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0 || pageIndex >= document.numPages) {
    throw Error('文字页码无法核对');
  }
  const page = await document.getPage(pageIndex + 1);
  active();
  const content = await page.getTextContent();
  active();
  let text = '';
  let truncated = false;
  const limit = 200000;
  for (let index = 0; index < content.items.length; index++) {
    if (index >= 100000) { truncated = true; break; }
    const item = content.items[index];
    if (!('str' in item) || typeof item.str !== 'string') continue;
    const fragment = item.str + (item.hasEOL ? '\n' : ' ');
    const remaining = limit - text.length;
    if (fragment.length > remaining) {
      text += fragment.slice(0, remaining);
      truncated = true;
      break;
    }
    text += fragment;
  }
  if (text.length && /[\uD800-\uDBFF]/.test(text.at(-1)!)) text = text.slice(0, -1);
  active();
  return { pageIndex, text, truncated, noText: !text.trim() };
}

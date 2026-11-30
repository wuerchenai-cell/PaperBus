import type { PdfLocalState, ToolViewInstance, ViewCommand } from '../../shared/workspace';
const finite = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
/** UI bounds are intentionally narrower than the serialization contract's maximum. */
export function normalizePdfState(value: unknown, pageCount: number): PdfLocalState {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const lastPage = Math.max(0, Math.floor(finite(pageCount, 1)) - 1);
  const mode = ['original', 'skim', 'deep', 'canvas'].includes(String(raw.mode)) ? raw.mode as PdfLocalState['mode'] : 'original';
  const pdf_spread = raw.pdf_spread === 'facing' ? 'facing' : 'single';
  return { ...raw, page_index: clamp(Math.floor(finite(raw.page_index, 0)), 0, lastPage),
    pdf_scale: clamp(finite(raw.pdf_scale, 1), raw.pdf_fit_mode === 'width' ? .001 : .25, 5), scroll_left: clamp(finite(raw.scroll_left, 0), 0, 1e9),
    scroll_top: clamp(finite(raw.scroll_top, 0), 0, 1e9), mode, pdf_spread };
}
export function updatePdfViewState(view: ToolViewInstance, patch: Partial<PdfLocalState>, pageCount: number): Extract<ViewCommand, { type: 'UpdateViewState' }> {
  return { type: 'UpdateViewState', view_id: view.view_id,
    local_state: normalizePdfState({ ...normalizePdfState(view.local_state, pageCount), ...patch }, pageCount) };
}
export function normalizePdfRect(rect: readonly number[], bounds: { left: number; top: number; width: number; height: number }): [number, number, number, number] | null {
  if (rect.length !== 4 || ![...rect, bounds.left, bounds.top, bounds.width, bounds.height].every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0) return null;
  const normalized = rect.map((n, i) => clamp((n - (i % 2 ? bounds.top : bounds.left)) / (i % 2 ? bounds.height : bounds.width), 0, 1)) as [number, number, number, number];
  return normalized[0] < normalized[2] && normalized[1] < normalized[3] ? normalized : null;
}

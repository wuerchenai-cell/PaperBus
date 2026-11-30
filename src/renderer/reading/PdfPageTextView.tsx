import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PdfPageText, ReadPdfPageText } from './pdf-page-text';
import './pdf-page-text.css';

const minimumScale = .75;
const maximumScale = 3;
const clampScale = (scale: number) => Math.max(minimumScale, Math.min(maximumScale, scale));

export function PdfPageTextView({ sourceKey, title, pageIndex, totalPages, readPage, onPage, onClose }: {
  sourceKey: string;
  title: string;
  pageIndex: number;
  totalPages: number;
  readPage: ReadPdfPageText;
  onPage(pageIndex: number): boolean;
  onClose(): void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ phase: 'reading' | 'ready' | 'error' | 'cancelled'; result: PdfPageText | null; message: string }>({ phase: 'reading', result: null, message: '' });
  const [actionMessage, setActionMessage] = useState('');
  const [textScale, setTextScale] = useState(1);
  const root = useRef<HTMLElement>(null);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const returnButton = useRef<HTMLButtonElement>(null);
  const source = JSON.stringify([sourceKey, pageIndex]);
  const resultOwner = useRef('');

  useLayoutEffect(() => { returnButton.current?.focus({ preventScroll: true }); }, []);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const zoom = (event: WheelEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || !Number.isFinite(event.deltaY)) return;
      event.preventDefault();
      event.stopPropagation();
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 200 : 1);
      const factor = Math.exp(-Math.max(-200, Math.min(200, pixels)) * .002);
      setTextScale(value => clampScale(value * factor));
    };
    element.addEventListener('wheel', zoom, { passive: false });
    return () => element.removeEventListener('wheel', zoom);
  }, []);

  useEffect(() => {
    const request = new AbortController();
    const owner = ++generation.current;
    controller.current = request;
    resultOwner.current = '';
    setState({ phase: 'reading', result: null, message: '正在读取本页原文文字层…' });
    setActionMessage('');
    const active = () => generation.current === owner && !request.signal.aborted;
    const timer = setTimeout(() => {
      if (!active()) return;
      request.abort();
      setState({ phase: 'error', result: null, message: '本页文字读取尚未完成，已停止接收。可以重试或返回PDF；没有执行OCR。' });
    }, 6000);
    void Promise.resolve().then(() => readPage(pageIndex, { signal: request.signal })).then(result => {
      if (!active()) return;
      if (result.pageIndex !== pageIndex || typeof result.text !== 'string' || result.text.length > 200000 ||
        typeof result.noText !== 'boolean' || typeof result.truncated !== 'boolean') throw Error('Unexpected text source');
      clearTimeout(timer);
      resultOwner.current = source;
      setState({ phase: 'ready', result, message: result.noText ? '本页没有可提取的文字层，可能是扫描图像。没有执行OCR，请返回PDF查看原图。' : '' });
    }).catch(() => {
      if (active()) setState({ phase: 'error', result: null, message: '本页文字读取失败，原文保留，可以重试或返回PDF。' });
    }).finally(() => { clearTimeout(timer); });
    return () => {
      if (generation.current === owner) generation.current++;
      request.abort();
      clearTimeout(timer);
      if (controller.current === request) controller.current = null;
    };
  }, [source, readPage, attempt]);

  const result = resultOwner.current === source ? state.result : null;
  useEffect(() => {
    if (result && !result.noText && document.activeElement === returnButton.current) {
      field.current?.focus({ preventScroll: true });
    }
  }, [result]);

  function move(next: number) {
    if (next < 0 || next >= totalPages) return;
    try {
      if (!onPage(next)) setActionMessage('页码变更未确认，当前文字保留，请核对保存状态。');
    } catch {
      setActionMessage('页码变更未确认，当前文字保留，请核对保存状态。');
    }
  }

  return <section ref={root} className="pdf-page-text-view" role="region" aria-label="本页原文文字"
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      event.preventDefault(); event.stopPropagation(); onClose();
    }}>
    <header><div><strong>本页文字 · 第 {pageIndex + 1} / {totalPages} 页</strong><small>{title}</small></div>
      <button ref={returnButton} type="button" onClick={onClose}>返回排版PDF</button></header>
    <p>文字直接来自这页PDF。双栏顺序、公式和上下标可能不完整，请与排版原文对照。可用键盘选取并复制，复制不会自动生成来源锚点。</p>
    <nav aria-label="文字页码导航">
      <button type="button" disabled={pageIndex <= 0} onClick={() => move(pageIndex - 1)}>上一页文字</button>
      <button type="button" disabled={pageIndex + 1 >= totalPages} onClick={() => move(pageIndex + 1)}>下一页文字</button>
      {state.phase === 'reading' ? <button type="button" onClick={() => {
        controller.current?.abort();
        setState({ phase: 'cancelled', result: null, message: '已停止接收本页文字，原文保留；底层读取可能仍在收尾。' });
      }}>取消本页文字读取</button> : <button type="button" onClick={() => setAttempt(value => value + 1)}>重新读取本页文字</button>}
    </nav>
    <div className="pdf-page-text-size" role="group" aria-label="本页文字大小">
      <button type="button" aria-label="缩小本页文字" title="缩小本页文字" aria-disabled={textScale <= minimumScale}
        onClick={() => setTextScale(value => clampScale(value / 1.15))}>−</button>
      <button type="button" aria-label="重置本页文字大小" title="重置本页文字大小" onClick={() => setTextScale(1)}>
        {Math.round(textScale * 100)}%
      </button>
      <button type="button" aria-label="放大本页文字" title="放大本页文字" aria-disabled={textScale >= maximumScale}
        onClick={() => setTextScale(value => clampScale(value * 1.15))}>+</button>
      <small>Ctrl+滚轮也可调整文字大小</small>
    </div>
    {state.message && <p role={state.phase === 'error' ? 'alert' : 'status'}>{state.message}</p>}
    {result && !result.noText && <textarea ref={field} aria-label={title + ' 第 ' + (pageIndex + 1) + ' 页文字'}
      readOnly spellCheck={false} value={result.text} wrap="soft" style={{ fontSize: 16 * textScale }} />}
    {result?.truncated && <p>本页文字量超过显示范围，已截短；其余内容请返回PDF查看，不会把截短文字当作完整原文。</p>}
    {actionMessage && <p role="alert">{actionMessage}</p>}
  </section>;
}

import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {ImageLocalStateSchema, type ToolViewInstance, type ViewCommand} from '../../shared/workspace';
import type {PaperAsset} from '../../shared/workspace-api';
import {checkedImageSource} from './image-view';
import './image-tool.css';

/** Decodes only the confirmed PNG/JPEG original. No URL, HTML or arbitrary path. */
export function ImageTool({view, paper, onCommand, readAsset = window.paperbusWorkspace.readAsset}: {
 view: ToolViewInstance; paper: PaperAsset | null;
 onCommand: (command: ViewCommand) => unknown; readAsset?: (id: string) => Promise<Uint8Array>;
}) {
 const local = ImageLocalStateSchema.parse(view.local_state), container = useRef<HTMLDivElement>(null);
 const [retry, setRetry] = useState(0), [size, setSize] = useState({width: 500, height: 350});
 const snapshot = useRef(local); snapshot.current = local;
 let source: ReturnType<typeof checkedImageSource> | null = null;
 try { source = checkedImageSource(view, paper); } catch {}
 const assetId = source?.assetId, sha = source?.sha256, format = source?.format;
 const owner = useMemo(() => ({}), [view.view_id, assetId, sha, format, retry, readAsset]);
 const currentOwner = useRef(owner); currentOwner.current = owner;
 const [loaded, setLoaded] = useState({owner, url: '', message: '正在读取图片原件…', retryable: false, width: 0, height: 0});
 const [action, setAction] = useState({owner, message: ''});
 const visible = loaded.owner === owner ? loaded : {owner, url: '', message: '正在读取图片原件…', retryable: false, width: 0, height: 0};
 const natural = {width: visible.width, height: visible.height}, url = visible.url;
 useEffect(() => {
  let disposed = false, objectUrl = '', timer: ReturnType<typeof setTimeout> | undefined;
  const live = () => !disposed && currentOwner.current === owner;
  const publish = (patch: Partial<typeof loaded>) => { if (live()) setLoaded(state => ({...state, ...patch, owner})); };
  setLoaded({owner, url: '', message: '正在读取图片原件…', retryable: false, width: 0, height: 0});
  setAction({owner, message: ''});
  if (!assetId || !sha) { publish({message: '图片原件的来源绑定不可用，资料和视图位置保留。'}); return; }
  timer = setTimeout(() => publish({message: '图片原件读取等待较久，仍在等待；可继续等待或重试，原图片与视图保持。', retryable: true}), 30_000);
  void (async () => {
   try {
    const bytes = new Uint8Array(await readAsset(assetId));
    if (!live()) return;
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(b => b.toString(16).padStart(2, '0')).join('');
    if (!live()) return;
    if (digest !== sha) throw Error('IMAGE_SHA_MISMATCH');
    objectUrl = URL.createObjectURL(new Blob([bytes.buffer], {type: format === 'png' ? 'image/png' : 'image/jpeg'}));
    publish({url: objectUrl, message: '', retryable: false});
   } catch { publish({message: '图片原件未能读取或校验，请检查资料库；没有改用其他图片。', retryable: true}); }
   finally { clearTimeout(timer); }
  })();
  return () => { disposed = true; clearTimeout(timer); if (objectUrl) URL.revokeObjectURL(objectUrl); };
 }, [owner, assetId, sha, format, readAsset]);
 useLayoutEffect(() => {
  const node = container.current; if (!node) return;
  const measure = () => setSize({width: node.clientWidth || 500, height: node.clientHeight || 350});
  measure(); const observer = new ResizeObserver(measure); observer.observe(node); return () => observer.disconnect();
 }, []);
 useLayoutEffect(() => {
  const node = container.current;
  if (node && natural.width > 0) { node.scrollLeft = local.scroll_left; node.scrollTop = local.scroll_top; }
 }, [url, natural.width, natural.height, local.image_scale, local.fit_mode, local.scroll_left, local.scroll_top]);
 const update = (patch: Partial<typeof local>) => {
  try {
   if (onCommand({type: 'UpdateViewState', view_id: view.view_id, local_state: {...snapshot.current, ...patch}}) !== false) {
    setAction({owner, message: ''}); return;
   }
  } catch {}
  setAction({owner, message: '图片视图操作尚未保存，已保留原倍率与位置；请检查保存状态后重试。'});
  if (container.current) { container.current.scrollLeft = snapshot.current.scroll_left; container.current.scrollTop = snapshot.current.scroll_top; }
 };
 const fit = natural.width > 0 ? Math.min((size.width - 20) / natural.width, (size.height - 20) / natural.height) : 1;
 const scale = local.fit_mode === 'fit' ? Math.max(.01, fit) : local.image_scale;
 return <section className="wb-image-tool nodrag nowheel nopan" aria-label="图片原件视图">
  <div className="wb-image-toolbar"><strong>图片原件</strong>
   <button type="button" aria-label="缩小图片" onClick={() => update({image_scale: Math.max(.001, scale / 1.2), fit_mode: 'manual'})}>−</button>
   <output>{Math.round(scale * 100)}%</output>
   <button type="button" aria-label="放大图片" onClick={() => update({image_scale: Math.min(16, Math.max(.001, scale * 1.2)), fit_mode: 'manual'})}>＋</button>
   <button type="button" aria-pressed={local.fit_mode === 'fit'} onClick={() => update({fit_mode: 'fit', scroll_left: 0, scroll_top: 0})}>适合窗口</button>
   <button type="button" onClick={() => update({image_scale: 1, fit_mode: 'manual'})}>100%</button>
  </div>
  <div ref={container} className="wb-image-scroll" onScroll={e => {
   if (natural.width === 0) return;
   const n = e.currentTarget, s = snapshot.current;
   if (Math.abs(n.scrollLeft - s.scroll_left) > .5 || Math.abs(n.scrollTop - s.scroll_top) > .5) update({scroll_left: n.scrollLeft, scroll_top: n.scrollTop});
  }}>
   {visible.message && <p role="status">{visible.message}</p>}
   {visible.retryable && <button type="button" onClick={() => setRetry(value => value + 1)}>重试读取图片</button>}
   {action.owner === owner && action.message && <p role="status">{action.message}</p>}
   {url && <img key={url} src={url} alt={paper?.fileName ?? '图片原件'} draggable={false}
    style={natural.width ? {width: natural.width * scale, height: natural.height * scale} : undefined}
    onLoad={e => { if (currentOwner.current === owner) { const width = e.currentTarget.naturalWidth, height = e.currentTarget.naturalHeight; setLoaded(state => ({...state, width, height})); } }}
    onError={() => { if (currentOwner.current === owner) setLoaded(state => ({...state, message: '原始图片无法解码，未声称已识别图片内容。', retryable: true})); }}/>
   }
  </div>
  <small>原始 {format?.toUpperCase() ?? '图片'} · 同一资料可重复放置 · 倍率与滚动独立</small>
 </section>;
}

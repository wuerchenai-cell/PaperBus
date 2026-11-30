import {PdfRenderReadScope} from './PdfRenderReadScope';
import {usePdfScrollLink} from './pdf-scroll-link';
import {linkedReadingProgress,linkedReadingPosition} from './pdf-scroll-link-position';
import {PdfAnnotationMarkLayer,annotationMarksForPaper} from './pdf-annotation-marks';
import type {AnnotationSession} from '../annotations/AnnotationSession';
import type {AnnotationRecord} from '../../shared/annotation-api';
import {PdfDefinitionPopover,type ReadingDefinitions} from '../reading/PdfDefinitionPopover';
import {PdfPageTextView} from '../reading/PdfPageTextView';
import {readPdfPageText} from '../reading/pdf-page-text';
import{zoomPdfAtPointer}from'./pdf-wheel';
/// <reference types="vite/client" />
import{OriginalSourcePanel}from'../artifacts/OriginalSourcePanel';
import {PdfReadingHelp,type ReadingQuestionKind} from '../reading/PdfReadingHelp';
import {PdfQuicklook} from '../reading/PdfQuicklook';
import type {QuicklookDecisionControls} from '../reading/QuicklookDecision';
import {readPdfPageCaptions} from '../reading/pdf-quicklook';
import {PdfSelectionActions,type SelectionNoteTarget} from './PdfSelectionActions';
import {capturePdfRegion} from '../evidence/capture-pdf-region';
import {ImageProcessingDialog} from '../notes/ImageProcessingDialog';
import {validNoteImageAsset,type NoteImageAsset} from '../../shared/note-image-api';
import type {SymbolReviewApi} from '../../shared/symbol-review-api';
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import{ToolVisibilityContext}from'./tool-visibility';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { EvidenceAnchor, PdfLocalState, ToolViewInstance, ViewCommand } from '../../shared/workspace';
import type { PaperAsset } from '../../shared/workspace-api';
import { normalizePdfState, updatePdfViewState } from './pdf-instance-state';
import { anchorRectError, mergeSelectionRects } from './pdf-selection';
import { anchorRectToCssRect, anchorRectToPercent, cssRectToAnchorRect, spreadIndicator, spreadNavigation, spreadPageIndexes, type AnchorRect, type PdfCropBox, type PdfMatrix, type PdfViewportGeometry } from './pdf-geometry';
import 'pdfjs-dist/web/pdf_viewer.css';
import './pdf-tool.css';
import {sourceAnchorForView} from '../evidence/source-view';
import type {EvidenceSession} from '../evidence/EvidenceSession';
import type {EvidenceRecord} from '../../shared/evidence-api';
import {PdfSavedMarkLayer,savedMarksForPaper} from './pdf-saved-marks';
import { pdfDocumentLayout, pdfLayoutMode, pdfPageAtOffset, pdfPageTopAtScale, pdfVisiblePages, PDF_READING_PADDING, type PdfLayoutMode, type PdfPageSize } from './pdf-continuous';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
export interface PdfEvidenceSelection {
  view_id: string;
  anchor: EvidenceAnchor;
  captureContext: {
    schema_version: 1; kind: 'text' | 'region'; coordinate_space: 'viewport_css_pixels';
    pageWidth: number; pageHeight: number; pdfZoom: number; canvasZoom: number; dpr: number;
    pageBounds: { x: number; y: number; width: number; height: number }; sourceRects: number[][];
    view_id: string; rotation: number;
  };
}
export interface PdfToolProps {
  showClose?:boolean;
  view: ToolViewInstance;
  asset: PaperAsset | null;
  onCommand: (command: ViewCommand) => boolean | void;
  readAsset?: (assetId: string) => Promise<Uint8Array>;
  onEvidence?: (selection: PdfEvidenceSelection) => boolean | void | Promise<boolean|void>;
  onAnnotate?:(selection:PdfEvidenceSelection)=>boolean;
  savedAnnotations?:Pick<AnnotationSession,'subscribe'|'get'|'start'>;
  savedEvidence?: Pick<EvidenceSession,'subscribe'|'getSnapshot'|'start'>;
  noteTargets?:SelectionNoteTarget[];
  onInsertSelection?:(selection:PdfEvidenceSelection,target:string|null,image?:NoteImageAsset)=>Promise<{ok:boolean;message:string}>;
  onShowReferences?:(selection:PdfEvidenceSelection)=>Promise<void>;
  readingContent?:React.ReactNode;
  quicklookDecision?:QuicklookDecisionControls;
  onModeChange?:(mode:PdfLocalState['mode'])=>void;
  readingDefinitions?:ReadingDefinitions;
  readingHelpApi?:Pick<SymbolReviewApi,'listSymbolReview'>;
  onQuestion?:(selection:PdfEvidenceSelection,kind:ReadingQuestionKind,phrase:string,concern?:string)=>Promise<boolean>;
}
function PdfNumberField({ label, value, min, max, step, disabled, onCommit }: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled: boolean;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  function commit() {
    if (draft === null) return;
    setDraft(null);
    const next = Number(draft);
    if (draft.trim() && Number.isFinite(next)) onCommit(Math.max(min, Math.min(max, next)));
  }
  return <input aria-label={label} title="输入后按 Enter 确认，按 Esc 取消" type="number"
    min={min} max={max} step={step} value={draft ?? value} disabled={disabled}
    onChange={event => setDraft(event.currentTarget.value)}
    onBlur={commit}
    onKeyDown={event => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        commit();
      } else if (event.key === 'Escape' && draft !== null) {
        event.preventDefault();
        event.stopPropagation();
        setDraft(null);
      }
    }} />;
}

const MODES = [{ value: 'original', label: '原文' }, { value: 'skim', label: '粗读' },
  { value: 'deep', label: '精读' }, { value: 'canvas', label: '概念图' }] as const;
const emptyAnnotations:readonly AnnotationRecord[]=[];
const emptyEvidence:readonly EvidenceRecord[]=[];
const subscribeNoEvidence=()=>()=>{};

interface SlotMeta {
  token: number;
  pageIndex: number;
  scale: number;
  width: number;
  height: number;
  rotation: number;
  crop: PdfCropBox;
  viewport: PdfViewportGeometry;
}

function normalizeRotation(value: number): number {
  const rounded = Math.round((Number.isFinite(value) ? value : 0) / 90) * 90;
  return ((rounded % 360) + 360) % 360;
}

function selectedEvidence(value: unknown, viewId: string, asset: PaperAsset | null, page: number): PdfEvidenceSelection | null {
  if (!value || typeof value !== 'object' || !asset) return null;
  const candidate = value as PdfEvidenceSelection;
  return candidate.view_id === viewId && candidate.anchor?.paper_version_id === asset.paperVersionId &&
    candidate.anchor.asset_sha256 === asset.sha256 && candidate.anchor.page_index === page &&
    candidate.anchor.coordinate_space === 'unrotated_crop_top_left_normalized' &&
    Array.isArray(candidate.anchor.rectangles) && candidate.anchor.rectangles.length > 0 &&
    candidate.anchor.rectangles.every(rect => Array.isArray(rect) && rect.length === 4 && rect.every(n => Number.isFinite(n) && n >= 0 && n <= 1) && rect[0] < rect[2] && rect[1] < rect[3]) ? candidate : null;
}

/** One DOM/worker owner per view_id; every visible page has its own canvas/text layer. */
export function PdfTool({showClose=true, view, asset, onCommand, readAsset, onEvidence,onAnnotate,savedAnnotations,savedEvidence,noteTargets=[],onInsertSelection,onShowReferences,readingContent,quicklookDecision,onModeChange,readingDefinitions,readingHelpApi,onQuestion }: PdfToolProps) {
  const visible=useContext(ToolVisibilityContext);
  const [doc, setDoc] = useState<pdfjs.PDFDocumentProxy | null>(null);
  const captionDocument=useRef<{document:pdfjs.PDFDocumentProxy;assetId:string;sha256:string;viewId:string}|null>(null);
  const readCaptions=useCallback(async(pageIndex:number,options:{signal:AbortSignal})=>{
    const owner=captionDocument.current;
    if(!doc||!asset||!owner||owner.document!==doc||owner.assetId!==asset.assetId||owner.sha256!==asset.sha256||owner.viewId!==view.view_id)throw Error('原文身份尚未确认');
    const result=await readPdfPageCaptions(doc,pageIndex,options);
    if(captionDocument.current!==owner)throw new DOMException('原文已切换','AbortError');
    return result;
  },[doc,asset?.assetId,asset?.sha256,view.view_id]);
  const readTextPage=useCallback(async(pageIndex:number,options:{signal:AbortSignal})=>{
    const owner=captionDocument.current;
    if(!doc||!asset||!owner||owner.document!==doc||owner.assetId!==asset.assetId||owner.sha256!==asset.sha256||owner.viewId!==view.view_id)throw Error('原文身份尚未确认');
    const result=await readPdfPageText(doc,pageIndex,options);
    if(captionDocument.current!==owner)throw new DOMException('原文已切换','AbortError');
    return result;
  },[doc,asset?.assetId,asset?.sha256,view.view_id]);
  const[textOpen,setTextOpen]=useState(false);
  useEffect(()=>{setTextOpen(false);},[asset?.assetId,asset?.sha256,view.view_id]);
  const closeText=()=>{setTextOpen(false);requestAnimationFrame(()=>scroll.current?.focus({preventScroll:true}));};
  const sourceTextJump=JSON.stringify((view.local_state as Record<string,unknown>).source_jump??null);
  useEffect(()=>{if(sourceTextJump!=='null')setTextOpen(false);},[sourceTextJump]);
  const [ready, setReady] = useState(false), [error, setError] = useState('');
  const [loading, setLoading] = useState(false), [retry, setRetry] = useState(0);
  const [renderWaiting,setRenderWaiting]=useState(false);
  const [loadStage,setLoadStage]=useState('正在读取原件'),[labelsUnavailable,setLabelsUnavailable]=useState(false);
  const [regionMode, setRegionMode] = useState(false), [selectionNotice, setSelectionNotice] = useState('');
  const [viewSaveNotice,setViewSaveNotice]=useState('');
  const [helpOpen,setHelpOpen]=useState(false);
  const [selectionPosition,setSelectionPosition]=useState<{left:number;top:number}|null>(null),[selectionBusy,setSelectionBusy]=useState(false);
  const selectionActionLock=useRef(false);
  const [regionPreparing,setRegionPreparing]=useState(false),regionController=useRef<AbortController|null>(null);
  useEffect(()=>()=>{regionController.current?.abort();},[asset?.assetId,asset?.sha256,view.view_id]);
  const runSelectionAction=useCallback(async(action:()=>Promise<void>)=>{if(selectionActionLock.current)return false;selectionActionLock.current=true;setSelectionBusy(true);try{await action();return true;}finally{selectionActionLock.current=false;setSelectionBusy(false);}},[]);
  async function placeSelected(selection:PdfEvidenceSelection,target:string|null){
    if(!onInsertSelection)return{ok:false,message:'当前没有笔记插入入口。'};
    if(selection.captureContext.kind!=='region')return onInsertSelection(selection,target);
    if(!asset||!window.paperbusWorkspace?.writeAsset)return{ok:false,message:'当前缺少区域图片写入能力，原文与选择保留。'};
    const controller=new AbortController();regionController.current=controller;setRegionPreparing(true);
    let interrupt!:(error:Error)=>void;const interrupted=new Promise<never>((_,reject)=>{interrupt=reject;}),cancel=()=>interrupt(Error('已取消区域图片插入，原文与笔记保持。'));controller.signal.addEventListener('abort',cancel,{once:true});const timeout=setTimeout(()=>controller.abort(),15000);
    let image:NoteImageAsset;
    try{
      const bytes=await Promise.race([capturePdfRegion({anchor:selection.anchor,assetId:asset.assetId,readAsset:readAsset??window.paperbusWorkspace.readAsset,signal:controller.signal}),interrupted]);
      const saved=await Promise.race([window.paperbusWorkspace.writeAsset({bytes}),interrupted]);if(saved.status!=='saved')throw Error(saved.message);if(!validNoteImageAsset(saved))throw Error('区域图片回执不匹配，未修改笔记。');image=saved;
    }finally{clearTimeout(timeout);controller.signal.removeEventListener('abort',cancel);if(regionController.current===controller){regionController.current=null;setRegionPreparing(false);}}
    if(controller.signal.aborted)throw Error('区域图片插入已取消。');return onInsertSelection(selection,target,image);
  }

  const [pageMetrics, setPageMetrics] = useState<{ sizes: Record<number, PdfPageSize>; fallback: PdfPageSize }>({ sizes: {}, fallback: { width: 600, height: 800 } });
  const [viewportHeight, setViewportHeight] = useState(450);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [showSavedMarks,setShowSavedMarks]=useState(true);
  const readAnnotations=useCallback(()=>savedAnnotations?.get().items??emptyAnnotations,[savedAnnotations]);
  const annotationItems=useSyncExternalStore(savedAnnotations?.subscribe??subscribeNoEvidence,readAnnotations);
  const annotationMarks=useMemo(()=>annotationMarksForPaper(annotationItems,asset),[annotationItems,asset]);
  const readSavedItems=useCallback(()=>savedEvidence?.getSnapshot().items??emptyEvidence,[savedEvidence]);
  const savedItems=useSyncExternalStore(savedEvidence?.subscribe??subscribeNoEvidence,readSavedItems);
  const savedMarks=useMemo(()=>savedMarksForPaper(savedItems,asset,annotationItems),[savedItems,asset,annotationItems]);
  useEffect(()=>{if(visible&&savedEvidence)void savedEvidence.start();},[visible,savedEvidence]);
  const [quicklookOpen,setQuicklookOpen]=useState(false);
  const quicklookToggle=useRef<HTMLButtonElement>(null);
  const closeQuicklook=()=>{setQuicklookOpen(false);requestAnimationFrame(()=>scroll.current?.focus({preventScroll:true}));};
  const toolsToggle = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (!visible) setToolsOpen(false); }, [visible]);
  const canvasRefs = useRef<Array<HTMLCanvasElement | null>>([]);
  const textRefs = useRef<Array<HTMLDivElement | null>>([]);
  const frameRefs = useRef<Array<HTMLDivElement | null>>([]);
  const slotMeta = useRef<Array<SlotMeta | null>>([]);
  const painted=useRef(new Map<number,{identity:string;sourceIdentity:string;meta:SlotMeta;surface:HTMLCanvasElement}>());const[,bumpPaint]=useState(0);
  const sourceIdentity=asset?asset.assetId+':'+asset.sha256:'';
  const paintIdentity=sourceIdentity?sourceIdentity+':'+stateScale(view.local_state):'';
  function stateScale(local:unknown){return normalizePdfState(local,asset?.pageCount||1).pdf_scale;}
  const renderTaskRefs = useRef<Array<pdfjs.RenderTask | null>>([]);
  const textLayerRefs = useRef<Array<pdfjs.TextLayer | null>>([]);
  const scroll = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const renderQueue = useRef<Promise<void>>(Promise.resolve());
  const readyRef = useRef(false), restoring = useRef(false), restoreFrame = useRef(0);
  const restoreTarget = useRef({ left: 0, top: 0 });
  const pageLabels = useRef<string[] | null>(null);
  const dragStart = useRef<{ x: number; y: number; slot: number } | null>(null);
  const count = doc?.numPages || asset?.pageCount || 1;
  const state = normalizePdfState(view.local_state, count);
  useEffect(()=>{setQuicklookOpen(false);},[asset?.assetId,asset?.sha256,visible,state.mode]);
  const layoutMode = pdfLayoutMode(state);
  const continuous = layoutMode === 'continuous';
  const spread = layoutMode === 'spread' ? 'facing' : 'single';
  // Absent in saved spread views means the original cover arrangement. The
  // explicit layout action below supplies false for a newly selected spread.
  const coverSeparate = state.pdf_cover_separate !== false;
  const spreadPlan = spreadPageIndexes(state.page_index, count, spread, coverSeparate);
  const documentLayout = useMemo(() => pdfDocumentLayout(count, state.pdf_scale, pageMetrics.sizes, pageMetrics.fallback), [count, state.pdf_scale, pageMetrics]);
  const pendingJump = state.source_jump && typeof state.source_jump === 'object' ? (state.source_jump as { anchor?: { page_index?: number } }).anchor?.page_index : undefined;
  const visibleTop = typeof pendingJump === 'number' ? PDF_READING_PADDING + (documentLayout.pages[pendingJump]?.top ?? 0) : state.scroll_top;
  const slotPages = continuous ? pdfVisiblePages(documentLayout, visibleTop, viewportHeight) : spreadPlan.secondary === null ? [spreadPlan.primary] : [spreadPlan.primary, spreadPlan.secondary];
  const renderPagesKey = slotPages.join(',');
  // Fit uses the selected page arrangement immediately, not the last completed paint.
  const baseWidth=doc?(continuous?(pageMetrics.sizes[state.page_index]??pageMetrics.fallback).width:slotPages.reduce((n,index)=>n+(pageMetrics.sizes[index]??pageMetrics.fallback).width,0)):0;
  const current = useRef({ view, state, count, onCommand, readAsset, visible, layoutMode, documentLayout, pageMetrics, baseWidth });
  current.current = { view, state, count, onCommand, readAsset, visible, layoutMode, documentLayout, pageMetrics, baseWidth };
  const supported = view.tool_type === 'pdf' && view.tool_version === '1.0.0' && view.state_version === 1;
  const resource = view.resource_refs.find(ref => ref.entity_type === 'paper_version');
  const mismatched = !!asset && !!resource && ((resource.paper_version_id || resource.entity_id) !== asset.paperVersionId ||
    (!!resource.asset_sha256 && resource.asset_sha256 !== asset.sha256));

  const restoreScroll = useCallback((left: number, top: number) => {
    if (!scroll.current) return;
    restoring.current = true;
    cancelAnimationFrame(restoreFrame.current);
    scroll.current.scrollLeft = left;
    scroll.current.scrollTop = top;
    // Read the clamped DOM values. Only our own restoration event is suppressed;
    // intentional user scrolling must survive even before the next two frames.
    restoreTarget.current = { left: scroll.current.scrollLeft, top: scroll.current.scrollTop };
    restoreFrame.current = requestAnimationFrame(() => {
      restoreFrame.current = requestAnimationFrame(() => { restoring.current = false; });
    });
  }, []);

  const patch = useCallback((value: Partial<PdfLocalState>) => {
    const latest = current.current;
    try {
      const command = updatePdfViewState({ ...latest.view, local_state: latest.state }, value, latest.count);
      if (latest.onCommand(command) !== false) {
        // Consecutive events use the last accepted state before the parent renders.
        latest.state = command.local_state as PdfLocalState;
        setViewSaveNotice('');
        return true;
      }
    } catch {
      // Event handlers and initial layout writes share the same recoverable path.
      // A layout rejection must not be reported as a damaged PDF original.
    }
    restoreScroll(latest.state.scroll_left, latest.state.scroll_top);
    setViewSaveNotice('阅读位置未保存：当前布局只读、发生冲突或尚未就绪；原位置与倍率保留。请先处理保存状态后重试。');
    return false;
  }, [restoreScroll]);

  const linkActive=Boolean(asset&&doc&&visible&&supported&&!mismatched&&!error&&!loading&&state.mode==='original'&&!readingContent&&!textOpen&&!quicklookOpen&&!state.selection&&!regionMode&&!selectionBusy);
  const scrollLink=usePdfScrollLink({id:view.view_id,identity:JSON.stringify([asset?.paperVersionId,asset?.sha256,asset?.assetId]),label:(asset?.fileName??'未绑定原文')+' · '+view.view_id.slice(-6),active:linkActive},progress=>{
    const latest=current.current;
    if(!linkActive||!latest.visible||latest.state.mode!=='original'||latest.state.selection)return false;
    const nativeSelection=scroll.current?.ownerDocument.getSelection();
    if(nativeSelection&&!nativeSelection.isCollapsed&&nativeSelection.anchorNode&&scroll.current?.contains(nativeSelection.anchorNode))return true;
    const next=linkedReadingPosition(progress,latest.documentLayout,latest.state);
    if(!next)return false;
    if(next.page_index===latest.state.page_index&&Math.abs((next.scroll_top??0)-latest.state.scroll_top)<1&&!latest.state.source_jump)return true;
    if(!patch(next))return false;
    setSelectionPosition(null);
    restoreScroll(latest.state.scroll_left,next.scroll_top??0);
    return true;
  });
  function publishReadingProgress(){const latest=current.current;scrollLink.publish(linkedReadingProgress(latest.state,latest.documentLayout));}

  useEffect(() => {
    const node = scroll.current; if (!node) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey || !Number.isFinite(event.deltaY)) return;
      event.preventDefault(); event.stopPropagation();
      const latest = current.current, box = node.getBoundingClientRect();
      const fittedWidth = latest.layoutMode === 'spread' && latest.documentLayout.pages.length > 1 ? latest.baseWidth : latest.pageMetrics.sizes[latest.state.page_index]?.width || latest.pageMetrics.fallback.width;
      const spreadPages = latest.layoutMode === 'spread' ?
        spreadPageIndexes(latest.state.page_index, latest.count, 'facing', latest.state.pdf_cover_separate !== false) : null;
      const gap = spreadPages && spreadPages.secondary !== null ? 16 : 0;
      const scale = latest.state.pdf_fit_mode === 'width' && fittedWidth > 0 ? Math.max(.001, Math.min(5, (node.clientWidth - 32 - gap) / fittedWidth)) : latest.state.pdf_scale;
      // A second wheel event can arrive before React applies the first offset.
      // Scroll events and accepted zoom commands both update this same view state.
      const {scroll_left: left, scroll_top: top} = latest.state;
      const input = { scale, left, top, clientX: event.clientX, clientY: event.clientY,
        deltaY: event.deltaY, deltaMode: event.deltaMode, box, width: node.clientWidth, height: node.clientHeight };
      const proposed = zoomPdfAtPointer(input); if (!proposed) return;
      let origin = { left: 16, top: 16, nextLeft: 16, nextTop: 16 };
      if (latest.layoutMode === 'continuous') {
        const pointerY = (event.clientY - box.top) * node.clientHeight / box.height;
        const page = pdfPageAtOffset(latest.documentLayout, top + pointerY, scale);
        const nextPageTop = pdfPageTopAtScale(latest.documentLayout, page.pageIndex, proposed.pdf_scale);
        origin = { ...origin, top: PDF_READING_PADDING + page.top, nextTop: PDF_READING_PADDING + nextPageTop };
      } else if (spreadPages && spreadPages.secondary !== null) {
        const pointerX = (event.clientX - box.left) * node.clientWidth / box.width + left;
        // The rendered bitmap can lag behind the view's accepted scale.
        const leftPageSize = latest.pageMetrics.sizes[spreadPages.primary] ?? latest.pageMetrics.fallback;
        const leftWidth = leftPageSize.width * scale;
        if (pointerX > 16 + leftWidth + 8) origin = { ...origin, left: 32 + leftWidth, nextLeft: 32 + leftWidth * proposed.pdf_scale / scale };
      }
      const next = zoomPdfAtPointer({ ...input, origin });
      if (!next) return;
      if (latest.layoutMode === 'continuous') {
        const page = pdfPageAtOffset(latest.documentLayout, next.scroll_top, next.pdf_scale);
        patch({ ...next, page_index: page.pageIndex, pdf_page_offset: Math.max(0, next.scroll_top - PDF_READING_PADDING - page.top) });
      } else {
        patch({ ...next, pdf_page_offset: next.scroll_top });
      }
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [patch]);
  useLayoutEffect(() => {
    const node = scroll.current; if (!node) return;
    const measure = () => setViewportHeight(node.clientHeight || 450);
    measure(); if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure); observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const setReadingScale = useCallback((scale: number, mode: 'manual' | 'width') => {
    const {state: latest, layoutMode, documentLayout} = current.current;
    if (Math.abs(scale - latest.pdf_scale) <= .0001) {
      return latest.pdf_fit_mode === mode || patch({pdf_fit_mode: mode});
    }
    const continuous = layoutMode === 'continuous';
    const previousTop = PDF_READING_PADDING + pdfPageTopAtScale(documentLayout, latest.page_index, latest.pdf_scale);
    const offset = continuous ? latest.pdf_page_offset ?? Math.max(0, latest.scroll_top - previousTop) : latest.scroll_top;
    const nextOffset = offset * scale / latest.pdf_scale;
    const pageTop = continuous && (latest.page_index !== 0 || latest.scroll_top !== 0)
      ? PDF_READING_PADDING + pdfPageTopAtScale(documentLayout, latest.page_index, scale) : 0;
    return patch({pdf_scale: scale, pdf_fit_mode: mode, pdf_page_offset: nextOffset, scroll_top: pageTop + nextOffset});
  }, [patch]);
  const fitReadingWidth = useCallback(() => {
    const element = scroll.current;
    const {state: latest, visible, count, baseWidth, layoutMode} = current.current;
    if (!element || !visible || !baseWidth) return;
    const paired = layoutMode === 'spread' &&
      spreadPageIndexes(latest.page_index, count, 'facing', latest.pdf_cover_separate ?? true).secondary !== null;
    const available = element.clientWidth - 2 * PDF_READING_PADDING - (paired ? PDF_READING_PADDING : 0);
    const scale = available > 0 ? Math.max(.001, Math.min(5, available / baseWidth)) : latest.pdf_scale;
    setReadingScale(scale, 'width');
  }, [setReadingScale]);
  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element || !visible || state.pdf_fit_mode !== 'width' || !baseWidth) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    fitReadingWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (current.current.state.pdf_fit_mode === 'width') fitReadingWidth();
      }, 80);
    });
    observer.observe(element);
    return () => { observer.disconnect(); clearTimeout(timer); };
  }, [visible, baseWidth, state.pdf_fit_mode, layoutMode, slotPages.length, fitReadingWidth]);



  useEffect(() => {
    let active = true;
    const reads=new PdfRenderReadScope();
    let disposedTask=false;
    const waiting=(phase:string)=>({milliseconds:30000,message:phase+'等待超时',onTimeout:()=>{if(active)setError(phase+'等待超时，仍在等待当前任务；原文件与视图保持，可继续等待，或点击重试重新读取。');}});
    const disposeLoadingTask=()=>{if(!loadingTask||disposedTask)return;disposedTask=true;const failed=()=>{disposedTask=false;if(active)setError(text=>(text||'PDF读取尚未确认。')+' 资源释放尚未确认，请关闭本视图后重试。');};try{void Promise.resolve(loadingTask.destroy()).catch(failed);}catch{failed();}};
    let loadingTask: pdfjs.PDFDocumentLoadingTask | null = null;
    captionDocument.current=null;setLoadStage('正在读取原件');setLabelsUnavailable(false);setViewSaveNotice('');
    setDoc(null); setReady(false); readyRef.current = false; setError(''); setRenderWaiting(false); setLoading(!!asset);
    setRegionMode(false); setSelectionNotice(''); pageLabels.current = null;
    painted.current.clear();slotMeta.current = []; renderTaskRefs.current = []; textLayerRefs.current = [];
    generation.current++;
    if (asset && supported && !mismatched) {
      (async () => {
        const reader = current.current.readAsset || window.paperbusWorkspace?.readAsset;
        if (!reader) throw new Error('工作区缺少资产读取接口');
        const bytes = await reads.read(()=>reader(asset.assetId),waiting('读取原件'));
        if (!active) return;
        setError('');setLoadStage('正在解析PDF');
        loadingTask = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false });
        const ownedTask=loadingTask;
        const document = await reads.read(()=>ownedTask.promise,waiting('PDF解析'));
        if(!active)return;
        setError('');setLoadStage('正在准备首页');
        const labelsPromise=reads.read(()=>document.getPageLabels(),{milliseconds:2000,message:'原文件页码标签读取超时'}).catch(()=>{if(active)setLabelsUnavailable(true);return null;});
        const initial = current.current.state;
        const pageIndex = Math.min(document.numPages - 1, initial.page_index);
        const [labels,initialPage] = await Promise.all([labelsPromise,reads.read(()=>document.getPage(pageIndex + 1),waiting('PDF首页准备'))]);
        const initialViewport = initialPage.getViewport({ scale: 1 });
        if (!active) return;
        const fallback = { width: initialViewport.width, height: initialViewport.height };
        const metrics = { sizes: { [pageIndex]: fallback }, fallback };
        setPageMetrics(metrics);
        if (current.current.layoutMode === 'continuous') {
          const layout = pdfDocumentLayout(document.numPages, initial.pdf_scale, metrics.sizes, fallback);
          const offset = initial.pdf_page_offset ?? initial.scroll_top;
          const top = pageIndex === 0 && offset === 0 ? 0 : 16 + layout.pages[pageIndex].top + offset;
          patch({ pdf_layout_mode: 'continuous', page_index: pageIndex, pdf_page_offset: offset, scroll_top: top });
        }
        pageLabels.current = labels;
        captionDocument.current={document,assetId:asset.assetId,sha256:asset.sha256,viewId:view.view_id};
        setDoc(document);setError('');setLoading(false);
      })().catch(reason => { if (active) { setError('PDF 读取失败：' + String(reason?.message || reason)); setLoading(false);reads.cancel();disposeLoadingTask(); } });
    } else setLoading(false);
    return () => {
      active = false;reads.cancel();generation.current++;readyRef.current = false;
      captionDocument.current=null;
      renderTaskRefs.current.forEach(task => task?.cancel());
      textLayerRefs.current.forEach(layer => layer?.cancel());
      cancelAnimationFrame(restoreFrame.current);
      disposeLoadingTask();
    };
  }, [asset?.assetId, asset?.sha256, view.view_id, supported, mismatched, retry, patch]);

  useEffect(() => {
    if (!doc || !asset || mismatched || !supported) return;
    const token = ++generation.current;
    const reads=new PdfRenderReadScope();
    readyRef.current = false; setReady(false); setError(''); setRenderWaiting(false); setSelectionNotice('');
    const waiting=(phase:string)=>({
      milliseconds:30000,message:phase+'等待超时',
      onTimeout:()=>{if(token===generation.current){
        setRenderWaiting(true);
        setError(phase+'等待超时，仍在等待当前任务；原文件与已有画面保留，可继续等待，或点击重试重新读取。');
      }},
    });
    // A queued generation must also explain why it has not started. A Canvas
    // task is never released early: its actual settlement still owns the queue.
    let queueWaitTimer:ReturnType<typeof setTimeout>|null=setTimeout(waiting('PDF绘制队列').onTimeout,30000);
    let paintWaitTimer:ReturnType<typeof setTimeout>|null=null;
    const clearQueueWait=()=>{if(queueWaitTimer!==null){clearTimeout(queueWaitTimer);queueWaitTimer=null;}};
    const clearPaintWait=()=>{if(paintWaitTimer!==null){clearTimeout(paintWaitTimer);paintWaitTimer=null;}};
    renderTaskRefs.current.forEach(task => task?.cancel());
    textLayerRefs.current.forEach(layer => layer?.cancel());
    renderTaskRefs.current = []; textLayerRefs.current = []; slotMeta.current = [];
    const pages = renderPagesKey.split(',').map(Number);
    for(const page of painted.current.keys())if(!pages.includes(page))painted.current.delete(page);
    const scale = state.pdf_scale;
    // This queue includes cancellation settlement. No two tasks can reuse one Canvas concurrently.
    renderQueue.current = renderQueue.current.catch(() => {}).then(async () => {
      clearQueueWait();
      let totalBaseWidth = 0;
      const measuredSizes: Record<number, PdfPageSize> = {};
      for (let index = 0; index < pages.length; index += 1) {
        if (token !== generation.current) return;
        const pageIndex = pages[index];
        const page = await reads.read(()=>doc.getPage(pageIndex + 1),waiting('PDF页面准备'));
        if (token !== generation.current) return;
        const viewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio > 0 ? window.devicePixelRatio : 1,Math.sqrt(16_000_000/(viewport.width*viewport.height)),8192/Math.max(viewport.width,viewport.height));
        const surface = canvasRefs.current[index], layerHost = textRefs.current[index], pageFrame = frameRefs.current[index];
        if (!surface || !layerHost || !pageFrame) throw new Error('PDF 页面容器不可用');
        const identity=asset.assetId+':'+asset.sha256+':'+scale,cached=painted.current.get(pageIndex);
        if(cached?.identity===identity&&cached.surface===surface){slotMeta.current[index]={...cached.meta,token};totalBaseWidth+=viewport.width/scale;continue;}
        const preparedSurface = document.createElement('canvas');
        const context = preparedSurface.getContext('2d');
        if (!context) throw new Error('无法创建 PDF 绘图上下文');
        const crop: PdfCropBox = { x: page.view[0], y: page.view[1], width: page.view[2] - page.view[0], height: page.view[3] - page.view[1] };
        if (![crop.x, crop.y, crop.width, crop.height].every(Number.isFinite) || crop.width <= 0 || crop.height <= 0) throw new Error('PDF 页面裁剪框无效');
        const transform = viewport.transform as unknown as number[];
        if (!Array.isArray(transform) || transform.length !== 6 || !transform.every(Number.isFinite)) throw new Error('PDF 页面变换矩阵无效');
        const geometry: SlotMeta = {
          token, pageIndex, scale, width: viewport.width, height: viewport.height,
          rotation: normalizeRotation(page.rotate),
          crop,
          viewport: { width: viewport.width, height: viewport.height, transform: transform as unknown as PdfMatrix, crop, rotation: normalizeRotation(page.rotate) },
        };
        preparedSurface.width = Math.ceil(viewport.width * dpr); preparedSurface.height = Math.ceil(viewport.height * dpr);
        const preparedText=document.createElement('div');
        preparedText.className='textLayer';
        preparedText.style.setProperty('--scale-factor',String(scale));
        try {
          const task = page.render({ canvasContext: context, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
          renderTaskRefs.current[index] = task;
          paintWaitTimer=setTimeout(waiting('PDF页面绘制').onTimeout,30000);
          try{await task.promise;}finally{clearPaintWait();}
          if (renderTaskRefs.current[index] === task) renderTaskRefs.current[index] = null;
          if (token !== generation.current) return;
          const content = await reads.read(()=>page.getTextContent(),waiting('PDF文字提取'));
          if (token !== generation.current) return;
          const layer = new pdfjs.TextLayer({ textContentSource: content, container: preparedText, viewport });
          textLayerRefs.current[index] = layer;
          await reads.read(()=>layer.render(),waiting('PDF文字层准备'));
          if (token !== generation.current) { layer.cancel(); return; }
          const output=surface.getContext('2d');
          if(!output)throw new Error('无法显示已绘制的 PDF 页面');
          // Publish the matching bitmap, text and geometry in one synchronous turn.
          surface.width=preparedSurface.width;surface.height=preparedSurface.height;
          output.drawImage(preparedSurface,0,0);
          surface.style.width=viewport.width+'px';surface.style.height=viewport.height+'px';
          pageFrame.style.width=viewport.width+'px';pageFrame.style.height=viewport.height+'px';
          layerHost.replaceChildren(preparedText);
          slotMeta.current[index] = geometry;
          painted.current.set(pageIndex,{identity,sourceIdentity:asset.assetId+':'+asset.sha256,meta:geometry,surface});
          bumpPaint(n=>n+1);
        } finally {
          preparedSurface.width=0;preparedSurface.height=0;
        }
        totalBaseWidth += viewport.width / scale;
        measuredSizes[pageIndex] = { width: viewport.width / scale, height: viewport.height / scale };
      }
      if (token !== generation.current) return;
      const latest = current.current;
      const sizes = { ...latest.pageMetrics.sizes, ...measuredSizes };
      if (Object.entries(measuredSizes).some(([index, size]) => latest.pageMetrics.sizes[Number(index)]?.width !== size.width || latest.pageMetrics.sizes[Number(index)]?.height !== size.height)) {
        const metrics = { ...latest.pageMetrics, sizes };
        const nextLayout = pdfDocumentLayout(latest.count, latest.state.pdf_scale, sizes, metrics.fallback);
        setPageMetrics(metrics);
        // A newly measured preceding page can change its estimate. Keep the
        // reader's current page and its local offset stable while correcting it.
        if (latest.layoutMode === 'continuous') {
          const page = latest.documentLayout.pages[latest.state.page_index];
          const offset = latest.state.pdf_page_offset ?? Math.max(0, latest.state.scroll_top - 16 - page.top);
          const top = latest.state.scroll_top === 0 && latest.state.page_index === 0 ? 0 : 16 + nextLayout.pages[latest.state.page_index].top + offset;
          if (Math.abs(top - latest.state.scroll_top) > .5) patch({ scroll_top: top, pdf_page_offset: offset });
        }
      }

      readyRef.current = true;
      setError('');setRenderWaiting(false);
      setReady(true);
    }).catch(reason => {
      if (token === generation.current && reason?.name !== 'RenderingCancelledException') {
        readyRef.current = false; setRenderWaiting(false); setError('PDF 页面绘制失败：' + String(reason?.message || reason));
      }
    });
    return () => {
      generation.current++;
      clearQueueWait();clearPaintWait();
      reads.cancel();
      renderTaskRefs.current.forEach(task => task?.cancel());
      textLayerRefs.current.forEach(layer => layer?.cancel());
    };
  }, [doc, renderPagesKey, state.pdf_scale, layoutMode, asset?.assetId, view.view_id, mismatched, supported, patch]);

  useLayoutEffect(() => {
    if (!ready || !asset || mismatched || !supported) return;
    const jump = current.current.state.source_jump as { anchor?: unknown } | null | undefined;
    const raw = jump?.anchor as { page_index?: unknown } | undefined;
    const target = typeof raw?.page_index === 'number' ? sourceAnchorForView(raw, asset, raw.page_index) : null;
    const slotIndex = target ? slotMeta.current.findIndex(meta => meta?.token === generation.current && meta.pageIndex === target.page_index) : -1;
    const meta = slotIndex >= 0 ? slotMeta.current[slotIndex] : null;
    const frame = slotIndex >= 0 ? frameRefs.current[slotIndex] : null;
    const css = target && meta ? anchorRectToCssRect(target.rectangles[0] as AnchorRect, meta.viewport) : null;
    if (target && meta && frame && css) {
      const pageTop = continuous ? 16 + (documentLayout.pages[target.page_index]?.top ?? 0) : spread === 'facing' ? frame.offsetTop : 0;
      restoreScroll(Math.max(0, css.left - 20 + (spread === 'facing' && slotIndex > 0 ? frame.offsetLeft : 0)),
        Math.max(0, css.top - 20 + pageTop));
      patch({ page_index: target.page_index, pdf_page_offset: Math.max(0, css.top - 20), scroll_left: scroll.current?.scrollLeft ?? 0, scroll_top: scroll.current?.scrollTop ?? 0, source_jump: null });
    } else {
      restoreScroll(current.current.state.scroll_left, current.current.state.scroll_top);
    }
    readyRef.current = true;
  }, [ready, asset?.assetId, asset?.sha256, mismatched, supported, state.pdf_scale, layoutMode, restoreScroll, patch, spread, documentLayout]);

  useEffect(() => {
    if ((readyRef.current || continuous && doc) && scroll.current && (Math.abs(scroll.current.scrollLeft - state.scroll_left) > 1 ||
      Math.abs(scroll.current.scrollTop - state.scroll_top) > 1)) restoreScroll(state.scroll_left, state.scroll_top);
  }, [state.scroll_left, state.scroll_top, continuous, doc, documentLayout, restoreScroll]);

  // External page buttons update the page identity, without knowing the actual
  // heights of all preceding pages. Resolve that page into this view's layout.
  useEffect(()=>{if(!doc||!continuous||!scroll.current)return;const latest=current.current,page=pdfPageAtOffset(latest.documentLayout,latest.state.scroll_top);if(page.pageIndex!==latest.state.page_index){const top=16+latest.documentLayout.pages[latest.state.page_index].top+(latest.state.pdf_page_offset??0);restoreScroll(latest.state.scroll_left,top);patch({scroll_top:top});}},[doc,continuous,state.page_index,restoreScroll,patch]);

  function makeSelection(rects: number[][], quote: string, kind: 'text' | 'region', slotIndex: number, meta: SlotMeta, prefix = '', suffix = '') {
    if (!asset) return;
    if(!readyRef.current){setSelectionNotice('页面正在重绘，暂时无法保存新选区；原选择保留，请在页面就绪后重试。');return;}
    const frame = frameRefs.current[slotIndex];
    if (!frame) return;
    const bounds = frame.getBoundingClientRect();
    const layoutWidth = frame.offsetWidth > 0 ? frame.offsetWidth : meta.width;
    const layoutHeight = frame.offsetHeight > 0 ? frame.offsetHeight : meta.height;
    if (bounds.width <= 0 || bounds.height <= 0 || layoutWidth <= 0 || layoutHeight <= 0) {
      setSelectionNotice('页面尚未完成布局，无法保存选区；原选择保留。'); return;
    }
    const canvasZoom = bounds.width / layoutWidth;
    if (!Number.isFinite(canvasZoom) || canvasZoom <= 0) { setSelectionNotice('页面缩放无效，无法保存选区；原选择保留。'); return; }
    const merged = mergeSelectionRects(rects.map(rect => ({ left: rect[0], top: rect[1], right: rect[2], bottom: rect[3] })));
    const viewportRects = merged.map(rect => ({
      left: (rect.left - bounds.left) / canvasZoom, top: (rect.top - bounds.top) / canvasZoom,
      right: (rect.right - bounds.left) / canvasZoom, bottom: (rect.bottom - bounds.top) / canvasZoom,
    }));
    const rectangles = viewportRects.map(rect => cssRectToAnchorRect(rect, meta.viewport)).filter((rect): rect is AnchorRect => rect !== null);
    if (!rectangles.length) { setSelectionNotice('无法把选区转换到稳定页面坐标；原选择保留。'); return; }
    const rectError = anchorRectError(rectangles.map(([left, top, right, bottom]) => ({ left, top, right, bottom })));
    if (rectError) { setSelectionNotice(rectError); return; }
    const selection: PdfEvidenceSelection = { view_id: view.view_id,
      anchor: { paper_version_id: asset.paperVersionId, asset_sha256: asset.sha256, page_index: meta.pageIndex,
        page_label: pageLabels.current?.[meta.pageIndex] ?? null, coordinate_space: 'unrotated_crop_top_left_normalized', rectangles,
        quote, prefix, suffix },
      captureContext: { schema_version: 1, kind, coordinate_space: 'viewport_css_pixels', pageWidth: meta.width / meta.scale,
        pageHeight: meta.height / meta.scale, pdfZoom: meta.scale, canvasZoom,
        dpr: window.devicePixelRatio || 1, pageBounds: { x: bounds.left, y: bounds.top, width: bounds.width, height: bounds.height },
        sourceRects: merged.map(rect => [rect.left, rect.top, rect.right, rect.bottom]), view_id: view.view_id, rotation: meta.rotation } };
    if(!patch({selection})){setSelectionPosition(null);return;}
    const content=scroll.current?.parentElement;
    if(content){
      const box=content.getBoundingClientRect(),width=content.clientWidth||box.width||view.rect.width,height=content.clientHeight||box.height||view.rect.height;
      const scaleX=box.width>0?box.width/width:1,scaleY=box.height>0?box.height/height:scaleX;
      const first=merged[0],last=merged[merged.length-1];
      const above=(first.top-box.top)/scaleY-44,top=above>=8?above:(last.bottom-box.top)/scaleY+8;
      setSelectionPosition({left:Math.max(8,Math.min((first.left-box.left)/scaleX,Math.max(8,width-330))),top:Math.max(8,Math.min(top,Math.max(8,height-58)))});
    }
    setSelectionNotice(kind === 'text' ? '文字已选择。' : '区域已选择。');
  }

  function slotForNode(node: Node | null): number {
    if (!node) return -1;
    return frameRefs.current.findIndex(frame => frame && frame.contains(node));
  }

  function selectText() {
    if (regionMode) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return;
    const startSlot = slotForNode(selection.anchorNode), endSlot = slotForNode(selection.focusNode);
    if (startSlot < 0 || endSlot < 0) return;
    if (startSlot !== endSlot) {
      setSelectionNotice('跨页选区暂不能保存为单一来源；请分别摘录左右两页。');
      return;
    }
    const meta = slotMeta.current[startSlot], layer = textRefs.current[startSlot];
    if (!meta || !layer) {setSelectionNotice('页面文字层正在准备，暂时无法保存新选区；原选择保留，请稍后重试。');return;}
    const range = selection.getRangeAt(0), before = range.cloneRange(), after = range.cloneRange();
    before.selectNodeContents(layer); before.setEnd(range.startContainer, range.startOffset);
    after.selectNodeContents(layer); after.setStart(range.endContainer, range.endOffset);
    makeSelection(Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0)
      .map(rect => [rect.left, rect.top, rect.right, rect.bottom]), selection.toString(), 'text', startSlot, meta, before.toString().slice(-80), after.toString().slice(0, 80));
  }
  function regionStart(slotIndex: number, event: React.PointerEvent<HTMLDivElement>) {
    if (!regionMode) return;
    if(!readyRef.current){setSelectionNotice('页面正在重绘，暂时无法框选；原选择保留，请在页面就绪后重试。');return;}
    event.preventDefault(); event.stopPropagation();
    dragStart.current = { x: event.clientX, y: event.clientY, slot: slotIndex };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function regionEnd(slotIndex: number, event: React.PointerEvent<HTMLDivElement>) {
    const start = dragStart.current; dragStart.current = null;
    if (!regionMode || !start || start.slot !== slotIndex) return;
    event.preventDefault(); event.stopPropagation();
    const meta = slotMeta.current[slotIndex];
    if (!meta) return;
    makeSelection([[Math.min(start.x, event.clientX), Math.min(start.y, event.clientY), Math.max(start.x, event.clientX), Math.max(start.y, event.clientY)]], '', 'region', slotIndex, meta);
    setRegionMode(false);
  }
  function pageAlreadyAtStart(page:number) {
    const latest=current.current.state;
    return page===latest.page_index&&pdfLayoutMode(latest)!=='continuous'&&latest.scroll_top===0&&latest.scroll_left===0&&(latest.pdf_page_offset??0)===0&&!latest.source_jump;
  }
  function changePage(next: number, clearSourceHighlight=false) {
    if (!Number.isFinite(next)) return false;
    const bounded = Math.max(0, Math.min(count - 1, Math.floor(next)));
    const { primary } = spreadPageIndexes(bounded, count, spread, coverSeparate);
    const accepted=patch({ page_index: primary, scroll_left: 0, scroll_top: continuous ? 16 + documentLayout.pages[primary].top : 0,
      pdf_page_offset: 0, selection: null, source_jump: null,...(clearSourceHighlight?{source_highlight:null}:{}) });
    if(accepted)publishReadingProgress();
    return accepted;
  }
  function navigate(direction: -1 | 1) {
    changePage(spreadNavigation(current.current.state.page_index, direction, current.current.count, spread, coverSeparate));
  }
  function changeLayout(next: PdfLayoutMode) {
    const latest = current.current;
    const page = latest.documentLayout.pages[latest.state.page_index];
    const offset = latest.layoutMode === 'continuous' ? Math.max(0, latest.state.scroll_top - 16 - page.top) : latest.state.scroll_top;
    const nextSpread = next === 'spread' ? 'facing' : 'single';
    const nextCoverSeparate = latest.state.pdf_cover_separate ?? (latest.layoutMode === 'spread');
    const { primary } = spreadPageIndexes(latest.state.page_index, latest.count, nextSpread, nextCoverSeparate);
    patch({ pdf_layout_mode: next, pdf_spread: nextSpread, page_index: primary,
      ...(latest.layoutMode === 'spread' ? { pdf_cover_separate: nextCoverSeparate } : {}),
      ...(next === 'spread' ? { pdf_cover_separate: nextCoverSeparate, pdf_fit_mode: 'width', scroll_left: 0 } : {}),
      pdf_page_offset: offset, scroll_top: next === 'continuous' ? 16 + latest.documentLayout.pages[primary].top + offset : offset, source_jump: null });
  }
  function changeCoverSeparate(next: boolean) {
    const latest = current.current;
    const { primary } = spreadPageIndexes(latest.state.page_index, latest.count, 'facing', next);
    patch({ pdf_cover_separate: next, page_index: primary, pdf_fit_mode: 'width', scroll_left: 0, source_jump: null });
  }

  const selectedBySlot = slotPages.map(pageIndex => selectedEvidence(state.selection, view.view_id, asset, pageIndex));
  const sourceBySlot = slotPages.map(pageIndex => sourceAnchorForView(state.source_highlight, asset, pageIndex));
  const selected = selectedBySlot.find((value): value is PdfEvidenceSelection => Boolean(value)) ?? null;
  useEffect(()=>{setSelectionPosition(null);},[state.pdf_scale,state.mode,view.rect.width,view.rect.height,asset?.sha256]);
  useEffect(()=>{
    const dismiss=(event:PointerEvent)=>{if(!(event.target instanceof Element)||!event.target.closest('.pdf-selection-actions'))setSelectionPosition(null);};
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')setSelectionPosition(null);};
    document.addEventListener('pointerdown',dismiss);document.addEventListener('keydown',escape);
    return()=>{document.removeEventListener('pointerdown',dismiss);document.removeEventListener('keydown',escape);};
  },[]);
  const id = view.view_id;
  const inputOwner = JSON.stringify([id, asset?.paperVersionId, sourceIdentity]);
  const indicator = spreadIndicator(state.page_index, count, spread, coverSeparate);
  const canPrevious = spreadPlan.primary > 0;
  const canNext = spreadNavigation(state.page_index, 1, count, spread, coverSeparate) !== spreadPlan.primary;

  const modeControl=(<nav className="pdf-tool-modebar" aria-label={`${id} 阅读方式`}>
    <label><span>阅读方式</span> <select aria-label={`${id} 阅读模式`} value={state.mode} disabled={!supported || mismatched} onChange={event => {const mode=event.currentTarget.value as PdfLocalState['mode'];if(onModeChange)onModeChange(mode);else patch({mode});}}>
        {MODES.map(mode => <option key={mode.value} value={mode.value}>{mode.label}</option>)}</select></label>

  </nav>);
  const pager=(<><button type="button" title="上一页" className="pdf-page-navigation" aria-label={`${id} 上一页`} disabled={!asset || !canPrevious || loading} onClick={() => navigate(-1)}><span className="pdf-page-arrow" aria-hidden="true">‹</span><span className="pdf-page-label">上一页</span></button>
      <label>页 <PdfNumberField key={inputOwner} label={id + ' 页码'} min={1} max={count}
        value={state.page_index + 1} disabled={!asset || loading} onCommit={value => changePage(value - 1)} /></label>
      <button type="button" className="pdf-page-navigation" title="下一页" aria-label={`${id} 下一页`} disabled={!asset || !canNext || loading} onClick={() => navigate(1)}><span className="pdf-page-arrow" aria-hidden="true">›</span><span className="pdf-page-label">下一页</span></button>
      <span data-testid={`pdf-page-indicator-${id}`} title={indicator.text}>{indicator.text}</span></>);
  const options=(<div className="pdf-tool-options">{readingDefinitions&&<button type="button" aria-label="显示本篇符号释义" aria-pressed={state.pdf_hover_definitions!==false} title="悬停符号，或选中后按 Alt+Enter 查看本篇已记录释义；此偏好只影响当前视图" onClick={()=>patch({pdf_hover_definitions:state.pdf_hover_definitions===false})}>符号释义</button>}
      {scrollLink.controls}
      {(savedMarks.count+annotationMarks.count)>0&&state.mode==='original'&&!mismatched&&<button type="button" aria-label="显示摘录与个人批注标记" aria-pressed={showSavedMarks} className={showSavedMarks?'is-active':''} title="仅控制此窗口的已存摘录与个人批注标记" onClick={()=>setShowSavedMarks(value=>!value)}>阅读标记 · {savedMarks.count+annotationMarks.count}</button>}
      <label>倍率 <PdfNumberField key={inputOwner} label={id + ' PDF倍率'} min={25} max={500} step={25}
        value={Math.round(state.pdf_scale * 100)} disabled={!asset || loading}
        onCommit={value => setReadingScale(value / 100, 'manual')} />%</label>
      <button type="button" aria-label={id + ' 适宽'} aria-pressed={state.pdf_fit_mode==='width'}
        title="跟随当前视图宽度；手动调整倍率后停止跟随" disabled={!baseWidth} onClick={fitReadingWidth}>适宽</button>
      <label>排版 <select aria-label={`${id} 页面排版`} value={layoutMode} onChange={event => changeLayout(event.currentTarget.value as PdfLayoutMode)}>
        <option value="continuous">连续滚动</option><option value="single">单页</option><option value="spread">双页</option>
      </select></label>
      {layoutMode === 'spread' && <label className="pdf-cover-option"><input aria-label={`${id} 封面单独显示`} type="checkbox" checked={coverSeparate}
        disabled={!asset || loading} onChange={event => changeCoverSeparate(event.currentTarget.checked)} />封面单独显示</label>}

      <button type="button" className={regionMode ? 'is-active' : ''} aria-label={`${id} 框选区域`} aria-pressed={regionMode}
        disabled={!ready} onClick={() => setRegionMode(!regionMode)}>框选</button>
      <button type="button" aria-label={`${id} 摘录来源`} disabled={!selected || !ready || !onEvidence || selectionBusy}
        onMouseDown={event => event.preventDefault()} onClick={() => {if(selected)void runSelectionAction(async()=>{try{const accepted=await onEvidence?.(selected);setSelectionNotice(accepted===false?'摘录未保存：服务拒绝或存储失败；选区保留，可重试。':accepted===true?'摘录已保存，可从摘录侧栏回到原文。':'摘录已提交，请查看保存状态。');}catch(error){setSelectionNotice(error instanceof Error?error.message:'摘录未确认；选区保留，请重试。');}});}}>摘录</button>
      {showClose&&<button type="button" aria-label={`${id} 关闭视图`} onClick={() => onCommand({ type: 'RemoveView', view_id: id })}>×</button>}
    </div>);
  return <article className="pdf-tool nodrag nowheel nopan" data-view-id={id} data-page-index={state.page_index}
    data-secondary-page-index={spreadPlan.secondary ?? ''} data-pdf-spread={spread} data-pdf-layout={layoutMode} data-pdf-scale={state.pdf_scale} data-mode={state.mode} data-ready={ready} onWheel={event => {event.stopPropagation();setSelectionPosition(null);}}
    onDoubleClick={event => event.stopPropagation()}>
    <div className="pdf-tool-toolbar" aria-label={`${id} PDF阅读工具`} role="group" onKeyDown={event => {
      if (!toolsOpen || event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
      setToolsOpen(false);
      toolsToggle.current?.focus();
    }}>
      <div className="pdf-tool-page-controls">
        {state.mode==='original'&&!textOpen&&pager}
        {state.mode==='original'&&<button type="button" className="pdf-quicklook-toggle" ref={quicklookToggle} aria-label="快速浏览" title="快览原文摘要、图表与结论线索" disabled={!doc||loading} aria-expanded={quicklookOpen} onClick={()=>{setToolsOpen(false);setTextOpen(false);setQuicklookOpen(value=>!value);}}>快览</button>}
        {state.mode==='original'&&<button type="button" className="pdf-quicklook-toggle" aria-label="本页文字视图" title="查看可用键盘选择的当前页原文文字" disabled={!doc||loading} aria-expanded={textOpen} onClick={()=>{if(textOpen){closeText();return;}setToolsOpen(false);setQuicklookOpen(false);setSelectionPosition(null);setTextOpen(true);}}>文字</button>}
        <button type="button" className="pdf-tools-toggle" aria-label="阅读工具" title="阅读工具：倍率、排版与来源" ref={toolsToggle} aria-expanded={toolsOpen} aria-controls={`pdf-settings-${id}`} onClick={() => setToolsOpen(open => !open)}><span className="pdf-tools-full-label">阅读工具</span><span className="pdf-tools-short-label" aria-hidden="true">工具</span></button>
      </div>
      <div className="pdf-tool-settings" id={`pdf-settings-${id}`} data-open={toolsOpen}>
        <button type="button" className="pdf-settings-close" aria-label="收起阅读工具" onClick={()=>{setToolsOpen(false);toolsToggle.current?.focus();}}>收起工具 ×</button>
        {state.mode==='original'&&<OriginalSourcePanel paper={asset} api={window.paperbusWorkspace} compact/>}
        {modeControl}
        {state.mode==='original'&&options}
        {state.mode==='original'&&selected&&readingHelpApi&&onQuestion&&<div className="pdf-selection-help-action"><button type="button" onMouseDown={event=>event.preventDefault()} onClick={()=>setHelpOpen(value=>!value)} aria-expanded={helpOpen}>{helpOpen?'收起本篇释义':selected.captureContext?.kind==='region'?'解释框选的图或公式':'查本篇释义 / 公式疑问'}</button></div>}
        {state.mode==='original'&&selected&&helpOpen&&readingHelpApi&&onQuestion&&<PdfReadingHelp key={JSON.stringify([view.view_id,asset?.paperVersionId,asset?.sha256,selected.anchor.page_index,selected.anchor.rectangles,selected.anchor.quote])} selection={selected} api={readingHelpApi} onQuestion={onQuestion} readCaptions={readCaptions} pageCount={count} onOpenPage={page=>{if(!asset||page<0||page>=count)return false;const ok=(pageAlreadyAtStart(page)&&!current.current.state.source_highlight)||changePage(page,true);if(ok){setToolsOpen(false);setHelpOpen(false);}return ok;}} onOpenDefinition={anchor=>{if(!asset||anchor.paper_version_id!==asset.paperVersionId||anchor.asset_sha256!==asset.sha256||anchor.page_index>=count)return false;setToolsOpen(false);return patch({page_index:anchor.page_index,source_highlight:structuredClone(anchor),source_jump:{anchor:structuredClone(anchor)}});}}/>}
      </div>
    </div>
    {state.mode !== 'original' && !readingContent&&<p className="pdf-tool-notice">{MODES.find(mode => mode.value === state.mode)?.label}内容尚未接入，原文保持可读。</p>}
    {(!supported || mismatched) && <p role="alert">{!supported ? '此 PDF 工具版本暂不支持，原状态已保留。' : '视图引用与文件版本不匹配，请重新选择文献。'}</p>}
    {error && <div className="pdf-tool-error" role="alert">{error}<button type="button" onClick={() => setRetry(n => n + 1)}>重试</button></div>}
    {loading && <p role="status">{loadStage}…</p>}
    {labelsUnavailable&&doc&&<p className="pdf-tool-notice" role="status">原文件页码标签暂不可用，当前按文件页序阅读。</p>}
    {!asset && <p className="pdf-tool-empty">导入或选择一篇 PDF 后即可阅读。</p>}
    <span id={`pdf-keyboard-help-${id}`} className="pdf-tool-sr-only">原文阅读区：使用方向键、Page Up 和 Page Down 滚动；Ctrl 加滚轮调整文献倍率。</span>
    <div className="pdf-tool-content"><div ref={scroll} className="pdf-tool-scroll nowheel nopan" data-testid={`pdf-scroll-${id}`}
      role="region" aria-label={`${asset?.fileName??'PDF'} 原文阅读区`} aria-describedby={`pdf-keyboard-help-${id}`}
      aria-busy={loading||renderWaiting||Boolean(doc&&!ready&&!error)} tabIndex={visible&&asset&&!readingContent&&!quicklookOpen&&!textOpen&&!error?0:-1}
      aria-hidden={!visible||Boolean(readingContent)||quicklookOpen||textOpen} style={{visibility:readingContent||quicklookOpen||textOpen?'hidden':'visible'}} onScroll={event => {
      setSelectionPosition(null);
      if (textOpen || !doc || !continuous && !readyRef.current) return;
      if (restoring.current) {
        if (Math.abs(event.currentTarget.scrollLeft - restoreTarget.current.left) <= 1 &&
          Math.abs(event.currentTarget.scrollTop - restoreTarget.current.top) <= 1) return;
        cancelAnimationFrame(restoreFrame.current);
        restoring.current = false;
      }
      const top = event.currentTarget.scrollTop;
      const movedVertically = Math.abs(top-current.current.state.scroll_top)>=1;
      const page = pdfPageAtOffset(documentLayout, top);
      const accepted=patch({ scroll_left: event.currentTarget.scrollLeft, scroll_top: top, ...(continuous ? {
        page_index: page.pageIndex, pdf_layout_mode: 'continuous', pdf_page_offset: Math.max(0, top - 16 - page.top),
      } : { pdf_page_offset: top }) });
      if(accepted&&movedVertically)publishReadingProgress();
    }}>
      <div className="pdf-tool-pages" data-spread={spread} data-layout={layoutMode}
        style={continuous ? { height: documentLayout.height, width: documentLayout.width } : undefined}>
        {slotPages.map((pageIndex, index) => {
          const visiblePaint = painted.current.get(pageIndex);
          const meta = visiblePaint?.sourceIdentity===sourceIdentity ? visiblePaint.meta : null;
          const displayScale=meta?state.pdf_scale/meta.scale:1;
          const selectedPercents = meta ? (selectedBySlot[index]?.anchor.rectangles ?? []).map(rect => anchorRectToPercent(rect as AnchorRect, meta.viewport)).filter((rect): rect is NonNullable<typeof rect> => rect !== null) : [];
          const sourcePercents = meta ? (sourceBySlot[index]?.rectangles ?? []).map(rect => anchorRectToPercent(rect as AnchorRect, meta.viewport)).filter((rect): rect is NonNullable<typeof rect> => rect !== null) : [];
          const annotations=visible&&showSavedMarks&&!mismatched&&state.mode==='original'?annotationMarks.pages.get(pageIndex):undefined;
          const marks=visible&&showSavedMarks&&!mismatched&&state.mode==='original'?savedMarks.pages.get(pageIndex):undefined;
          const pageLayout = documentLayout.pages[pageIndex];
          return <div key={pageIndex} ref={element => { frameRefs.current[index] = element; }} className={`pdf-tool-page${regionMode ? ' is-region' : ''}`}
            data-slot-index={index} data-slot-page={pageIndex} data-page-rotation={meta?.rotation ?? ''} aria-hidden={!meta}
            style={{ visibility: meta ? 'visible' : 'hidden', width: pageLayout.width, height: pageLayout.height,
              ...(continuous ? { position: 'absolute', top: pageLayout.top, left: 0 } : {}) }}
            onMouseUp={selectText} onKeyUp={selectText}
            onPointerDown={event => regionStart(index, event)} onPointerUp={event => regionEnd(index, event)} onPointerCancel={() => { dragStart.current = null; }}>
            <canvas ref={element => { canvasRefs.current[index] = element; }} aria-label={`${id} PDF页面`} style={{transform:`scale(${displayScale})`,transformOrigin:'0 0'}} />
            {meta&&marks&&<PdfSavedMarkLayer marks={marks} viewport={meta.viewport}/>}
            {meta&&annotations&&<PdfAnnotationMarkLayer marks={annotations} viewport={meta.viewport}/>}
            <div ref={element => { textRefs.current[index] = element; }} className="pdf-tool-text-host" style={{transform:`scale(${displayScale})`,pointerEvents:visiblePaint?.identity===paintIdentity?'auto':'none'}} />
            {selectedPercents.map((rect, rectIndex) => <div key={'selected-' + rectIndex} className="pdf-tool-highlight" style={{ left: rect.left * 100 + '%', top: rect.top * 100 + '%', width: rect.width * 100 + '%', height: rect.height * 100 + '%' }} />)}
            {sourcePercents.map((rect, rectIndex) => <div key={'source-' + rectIndex} data-testid="source-highlight" className="pdf-tool-highlight is-source" style={{ left: rect.left * 100 + '%', top: rect.top * 100 + '%', width: rect.width * 100 + '%', height: rect.height * 100 + '%' }} />)}
          </div>;
        })}
      </div>
    </div>{doc && !ready && !error && !readingContent&&!quicklookOpen&&!textOpen && <div className="pdf-page-loading" role="status">正在绘制当前页面…</div>}{readingContent&&<div className="pdf-reading-overlay">{readingContent}</div>}
    {quicklookOpen&&doc&&state.mode==='original'&&<div className="pdf-reading-overlay"><PdfQuicklook key={asset?.paperVersionId+":"+sourceIdentity} document={doc} title={asset?.fileName} decision={quicklookDecision} onClose={closeQuicklook} onOpenPage={page=>{const opened=pageAlreadyAtStart(page)||changePage(page);if(opened)closeQuicklook();return opened;}}/></div>}
    {textOpen&&visible&&doc&&asset&&state.mode==='original'&&<div className="pdf-reading-overlay"><PdfPageTextView sourceKey={sourceIdentity+':'+id} title={asset.fileName} pageIndex={state.page_index} totalPages={count} readPage={readTextPage} onClose={closeText} onPage={page=>{
      if(!Number.isSafeInteger(page)||page<0||page>=count)return false;
      return patch({page_index:page,scroll_left:0,scroll_top:continuous?16+documentLayout.pages[page].top:0,pdf_page_offset:0,selection:null,source_jump:null});
    }}/></div>}
    {selected&&state.mode==='original'&&!readingContent&&!quicklookOpen&&!textOpen&&<PdfSelectionActions selection={selected} position={ready?selectionPosition:null} busy={selectionBusy} targets={noteTargets} onAnnotate={onAnnotate} onCapture={onEvidence} onReferences={onShowReferences} onInsert={onInsertSelection?placeSelected:undefined} onHelp={readingHelpApi&&onQuestion?()=>{setHelpOpen(true);setToolsOpen(true);setSelectionPosition(null);}:undefined} onClose={()=>setSelectionPosition(null)} onNotice={setSelectionNotice} run={runSelectionAction}/>}</div>
    {asset&&readingDefinitions&&<PdfDefinitionPopover container={scroll} source={readingDefinitions} paper={asset} positionKey={JSON.stringify([view.view_id,state.page_index,state.pdf_scale,state.pdf_layout_mode,state.pdf_page_offset,view.rect.x,view.rect.y,view.rect.width,view.rect.height])} enabled={state.pdf_hover_definitions!==false&&visible&&ready&&state.mode==='original'&&!readingContent&&!quicklookOpen&&!textOpen} onOpen={anchor=>{if(!sourceAnchorForView(anchor,asset,anchor.page_index))return false;setHelpOpen(false);setSelectionPosition(null);return patch({page_index:anchor.page_index,pdf_page_offset:0,source_highlight:structuredClone(anchor),source_jump:{anchor:structuredClone(anchor)}});}} onMissing={selected&&readingHelpApi&&onQuestion?()=>{setHelpOpen(true);setToolsOpen(true);setSelectionPosition(null);}:undefined}/>}
    {regionPreparing&&<ImageProcessingDialog title="正在从原件生成区域图片…" onCancel={()=>regionController.current?.abort()}/>}
    <p className="pdf-tool-selection-status" role="status">{viewSaveNotice || selectionNotice || ''}</p>
  </article>;
}

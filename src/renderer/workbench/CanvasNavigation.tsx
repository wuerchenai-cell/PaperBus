import{useRef,useState}from'react';
import'./canvas-navigation.css';
export function CanvasNavigation({zoom,onZoom,onFit,onUndo,onRedo,onFocusReading}:{zoom:number;onZoom:(zoom:number)=>void;onFit:()=>void;onUndo?:()=>void;onRedo?:()=>void;onFocusReading?:()=>void}){
 const[draft,setDraft]=useState<string|null>(null),cancel=useRef(false);
 const commit=()=>{if(cancel.current){cancel.current=false;setDraft(null);return;}if(draft===null)return;const value=Number(draft);if(draft.trim()!==''&&Number.isFinite(value))onZoom(Math.min(2,Math.max(.2,value/100)));setDraft(null);};
 return<div className="wb-canvas-navigation is-compact nodrag nowheel nopan" role="toolbar" aria-label="画布缩放控制">
 <button type="button" aria-label="撤销画布" title="撤销画布（Ctrl+Z）" disabled={!onUndo} onClick={onUndo}>↶</button><button type="button" aria-label="重做画布" title="重做画布（Ctrl+Shift+Z）" disabled={!onRedo} onClick={onRedo}>↷</button>
 <button type="button" aria-label="聚焦阅读窗口" title="聚焦所选或当前阅读窗口；没有明确目标时先选择。Esc返回原位置" disabled={!onFocusReading} onClick={onFocusReading}>↗</button><button type="button" aria-label="缩小画布" title="缩小画布" disabled={zoom<=.2} onClick={()=>onZoom(Math.max(.2,zoom/1.2))}>−</button>
 <input aria-label="画布倍率百分比" inputMode="decimal" value={draft??String(Math.round(zoom*1000)/10)} onFocus={()=>{cancel.current=false;}} onChange={e=>setDraft(e.target.value)} onBlur={commit} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur();}if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel.current=true;setDraft(null);e.currentTarget.blur();}}}/><span>%</span>
 <button type="button" aria-label="放大画布" title="放大画布" disabled={zoom>=2} onClick={()=>onZoom(Math.min(2,zoom*1.2))}>＋</button>
 <button type="button" aria-label="适应全部" title="显示全部画布窗口" onClick={onFit}>⛶</button></div>;
}

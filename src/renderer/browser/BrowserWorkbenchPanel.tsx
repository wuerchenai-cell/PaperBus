import{browserPresentationWidth,occupiedSidebarWidth}from'../workbench/workbench-space';
import{BrowserTabs}from'./BrowserTabs';
import type{BrowserBookmark}from'../../shared/browser-bookmarks';import{useEffect,useRef,useState}from'react';import type{ToolViewInstance}from'../../shared/workspace';import type{WebToolState}from'../../shared/web-tool-api';import{WebToolPane}from'./WebToolPane';import'./browser-workbench.css';
type WidthDrag={id:number;startX:number;available:number;startWidth:number;initial:number};
const clampFraction=(value:number)=>Math.min(.75,Math.max(.25,value));
function draggedFraction(drag:WidthDrag,clientX:number){
 if(!Number.isFinite(clientX)||clientX===drag.startX)return drag.initial;
 const requested=clampFraction((drag.startWidth+drag.startX-clientX)/drag.available);
 return browserPresentationWidth(drag.available,0,requested)===drag.startWidth?drag.initial:requested;
}
/** Fixed sibling of the DOM workbench, never a CSS-scaled canvas node. */
export function BrowserWorkbenchPanel({searchEngine,onSearchEngineChange,bookmarks,onBookmarksChange,views,onSelectTab,onNewTab,onCloseTab,view,flush,onReading,onDismiss,onCloseReady,occluded=false,onFraction,onSnapshotReady,onNotice}:{searchEngine?:'baidu'|'bing';onSearchEngineChange?:(engine:'baidu'|'bing')=>boolean;views?:readonly ToolViewInstance[];onSelectTab?:(id:string)=>void;onNewTab?:()=>void;onCloseTab?:(id:string)=>void;bookmarks?:readonly BrowserBookmark[];onBookmarksChange?:(items:BrowserBookmark[])=>boolean;onSnapshotReady?:(save:(()=>Promise<boolean>)|null)=>void;view:ToolViewInstance;flush:()=>Promise<void>;onReading:(state:WebToolState)=>unknown;onNotice?:(message:string)=>void;onDismiss:()=>void;onCloseReady:(save:(()=>Promise<boolean>)|null)=>void;occluded?:boolean;onFraction?:(fraction:number)=>void}){
 const stored=(view.local_state as Record<string,unknown>).browser_panel_fraction,[fraction,setFraction]=useState(typeof stored==='number'?clampFraction(stored):.4),[dragging,setDragging]=useState(false),panel=useRef<HTMLElement>(null),drag=useRef<WidthDrag|null>(null),current=useRef(fraction),saveFraction=useRef(onFraction);
 current.current=fraction;
 saveFraction.current=onFraction;
 const[space,setSpace]=useState<{total:number;occupied:number}|null>(null);
 useEffect(()=>{const parent=panel.current?.parentElement;if(!parent)return;const measure=()=>{const total=parent.clientWidth||parent.getBoundingClientRect().width;if(total>0){const occupied=occupiedSidebarWidth(parent);setSpace(old=>old?.total===total&&old.occupied===occupied?old:{total,occupied});}};measure();const observer=typeof ResizeObserver==='function'?new ResizeObserver(measure):null;if(observer){observer.observe(parent);for(const sibling of parent.children)if(sibling!==panel.current)observer.observe(sibling);}else window.addEventListener('resize',measure);return()=>{observer?.disconnect();window.removeEventListener('resize',measure);};},[]);
 const park=useRef<(()=>Promise<boolean>)|null>(null),[collapsing,setCollapsing]=useState(false),collapsePending=useRef(false);
 const capturePark=(save:(()=>Promise<boolean>)|null)=>{park.current=save;onCloseReady(save);};
 const collapse=async()=>{if(collapsePending.current||!park.current)return;collapsePending.current=true;setCollapsing(true);try{if(await park.current())onDismiss();}finally{collapsePending.current=false;setCollapsing(false);}};
 useEffect(()=>{if(drag.current===null&&typeof stored==='number')setFraction(clampFraction(stored));},[stored]);
 useEffect(()=>{
  const move=(event:PointerEvent)=>{
   const active=drag.current;
   if(active?.id===event.pointerId)setFraction(draggedFraction(active,event.clientX));
  };
  const end=(event:PointerEvent)=>{
   const active=drag.current;
   if(active?.id!==event.pointerId)return;
   drag.current=null;
   setDragging(false);
   const value=draggedFraction(active,event.clientX);
   setFraction(value);
   if(value!==active.initial)saveFraction.current?.(value);
  };
  const cancel=(event:Event)=>{
   const active=drag.current;
   if(!active||event.type==='pointercancel'&&(event as PointerEvent).pointerId!==active.id)return;
   drag.current=null;
   setDragging(false);
   setFraction(active.initial);
  };
  window.addEventListener('pointermove',move);
  window.addEventListener('pointerup',end);
  window.addEventListener('pointercancel',cancel);
  window.addEventListener('blur',cancel);
  return()=>{
   window.removeEventListener('pointermove',move);
   window.removeEventListener('pointerup',end);
   window.removeEventListener('pointercancel',cancel);
   window.removeEventListener('blur',cancel);
  };
 },[]);
 return <aside ref={panel} className="pb-browser-workbench" style={{width:space?browserPresentationWidth(space.total,space.occupied,fraction):fraction*100+'%'}} aria-label="浏览器并排工作区"><div className="pb-browser-resizer" role="separator" tabIndex={0} aria-label="调整浏览器与阅读区比例" aria-orientation="vertical" aria-valuemin={25} aria-valuemax={75} aria-valuenow={Math.round(fraction*100)} onDoubleClick={()=>{setFraction(.4);onFraction?.(.4);}} title="拖动调整比例；双击恢复默认" onPointerDown={e=>{
  const parent=panel.current?.parentElement;
  if(e.button!==0||drag.current||!parent)return;
  const available=(parent.clientWidth||parent.getBoundingClientRect().width)-occupiedSidebarWidth(parent);
  if(available<=0)return;
  const initial=current.current;
  drag.current={id:e.pointerId,startX:e.clientX,available,startWidth:browserPresentationWidth(available,0,initial),initial};
  e.preventDefault();
  e.currentTarget.focus({preventScroll:true});
  e.currentTarget.setPointerCapture?.(e.pointerId);
  setDragging(true);
 }} onKeyDown={e=>{if(e.key==='Home'){e.preventDefault();setFraction(.4);onFraction?.(.4);return;}if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();const f=Math.min(.75,Math.max(.25,fraction+(e.key==='ArrowLeft'?1:-1)*(e.shiftKey?.05:.01)));setFraction(f);onFraction?.(f);}}}/><BrowserTabs views={views??[view]} active={view.view_id} onSelect={onSelectTab??(()=>{})} onNew={onNewTab} onClose={onCloseTab} onCollapse={()=>void collapse()} disabled={collapsing}/><WebToolPane searchEngine={searchEngine} onSearchEngineChange={onSearchEngineChange} onNewTab={onNewTab} bookmarks={bookmarks} onBookmarksChange={onBookmarksChange} view={view} placement="side" dismissInTabs occluded={occluded||dragging} flush={flush} onReading={onReading} onDismiss={onDismiss} onCloseReady={capturePark} onSnapshotReady={onSnapshotReady} onNotice={onNotice}/></aside>;
}

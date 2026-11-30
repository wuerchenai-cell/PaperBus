import {useEffect,useRef} from 'react';

export const sidebarWidth=(value:number)=>Math.min(520,Math.max(200,Number.isFinite(value)?value:264));
type Drag={id:number;startX:number;displayed:number;preferred:number;maximum:number};

function resizeWidth(drag:Drag,x:number){
 const width=Math.min(drag.maximum,sidebarWidth(drag.displayed+x-drag.startX));
 return width===drag.displayed?drag.preferred:width;
}

export function SidebarResizeHandle({width,preferredWidth=width,maximumWidth=520,onChange,onCommit}:{
 width:number;
 preferredWidth?:number;
 maximumWidth?:number;
 onChange:(value:number)=>void;
 onCommit:(value:number)=>void;
}){
 const drag=useRef<Drag|null>(null),callbacks=useRef({onChange,onCommit});
 callbacks.current={onChange,onCommit};
 useEffect(()=>{
  const move=(event:PointerEvent)=>{
   const active=drag.current;
   if(active&&active.id===event.pointerId)callbacks.current.onChange(resizeWidth(active,event.clientX));
  };
  const end=(event:PointerEvent)=>{
   const active=drag.current;
   if(!active||active.id!==event.pointerId)return;
   drag.current=null;
   const width=resizeWidth(active,event.clientX);
   callbacks.current.onChange(width);
   if(width!==active.preferred)callbacks.current.onCommit(width);
  };
  const cancel=(event:Event)=>{
   const active=drag.current;
   if(!active||event.type==='pointercancel'&&(event as PointerEvent).pointerId!==active.id)return;
   drag.current=null;
   callbacks.current.onChange(active.preferred);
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
 const commit=(value:number)=>{
  onChange(value);
  onCommit(value);
 };
 return <div className="wb-sidebar-resizer" role="separator" tabIndex={0} aria-label="调整资料库宽度"
   aria-orientation="vertical" aria-valuemin={200} aria-valuemax={Math.round(maximumWidth)} aria-valuenow={Math.round(width)}
   title="拖动调整资料库宽度，双击恢复默认"
   onPointerDown={event=>{
    if(event.button!==0||drag.current)return;
    event.preventDefault();
    drag.current={id:event.pointerId,startX:event.clientX,displayed:width,preferred:preferredWidth,maximum:maximumWidth};
    event.currentTarget.focus({preventScroll:true});
    event.currentTarget.setPointerCapture?.(event.pointerId);
   }}
   onKeyDown={event=>{
    if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
     event.preventDefault();
     const next=Math.min(maximumWidth,sidebarWidth(width+(event.key==='ArrowRight'?1:-1)*(event.shiftKey?24:8)));
     if(next!==width)commit(next);
    }else if(event.key==='Home'){
     event.preventDefault();
     commit(264);
    }
   }}
   onDoubleClick={()=>commit(264)}/>;
}

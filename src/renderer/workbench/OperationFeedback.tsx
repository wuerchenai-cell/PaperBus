import{useEffect,useRef,useState}from'react';
export function OperationFeedback({message,onDismiss,onUndo,transient=false}:{message:string;onDismiss:()=>void;onUndo?:()=>void;transient?:boolean}){
 const latest=useRef(onDismiss);latest.current=onDismiss;const[hovered,setHovered]=useState(false),[focused,setFocused]=useState(false);
 useEffect(()=>{if(!message||!transient||hovered||focused)return;const timer=setTimeout(()=>latest.current(),6000);return()=>clearTimeout(timer);},[message,transient,hovered,focused]);
 useEffect(()=>{setHovered(false);setFocused(false);},[message]);
 if(!message)return null;
 return<div className="wb-operation-feedback nodrag nowheel nopan" role="status" aria-live="polite" data-testid="operation-feedback" onMouseEnter={()=>setHovered(true)} onMouseLeave={()=>setHovered(false)} onFocusCapture={()=>setFocused(true)} onBlurCapture={event=>{if(!(event.relatedTarget instanceof Node)||!event.currentTarget.contains(event.relatedTarget))setFocused(false);}}><span>{message}</span>{onUndo&&<button type="button" className="wb-feedback-undo" onClick={onUndo} title="撤销最近的工作区操作（Ctrl+Z）">撤销</button>}<button type="button" aria-label="关闭操作提示" title="关闭提示" onClick={onDismiss}>×</button></div>;
}

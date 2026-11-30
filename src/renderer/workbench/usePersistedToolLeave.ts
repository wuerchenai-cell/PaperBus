import{useLayoutEffect,useRef}from'react';
import type{ToolLeaveRegistry}from'./ToolLeaveRegistry';
export interface PersistedToolLeaveOptions{
 canPrepare:()=>boolean;isQueued:()=>boolean;signature:()=>string;
 persist:()=>boolean;flush?:()=>Promise<void>;
}
/** Reads refs synchronously, including IME events before React commits.
 * A disk ACK only authorizes the exact input snapshot it flushed. */
export function usePersistedToolLeave(registry:ToolLeaveRegistry|undefined,viewId:string,options:PersistedToolLeaveOptions){
 const current=useRef(options),composing=useRef(false);current.current=options;
 useLayoutEffect(()=>{
  if(!registry)return;
  const ready=()=>!composing.current&&current.current.canPrepare()&&current.current.isQueued();
  return registry.register(viewId,{ready,prepare:async()=>{
   if(composing.current||!current.current.canPrepare())return false;
   const signature=current.current.signature();
   try{if(!current.current.persist())return false;await current.current.flush?.();return ready()&&current.current.signature()===signature;}catch{return false;}
  }});
 },[registry,viewId]);
 return{onCompositionStartCapture:()=>{composing.current=true;},onCompositionEndCapture:()=>{composing.current=false;}};
}

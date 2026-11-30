import{useEffect,useRef,useState}from'react';
import type{CanvasSessionSnapshot}from'./CanvasSession';
import{canvasDiagnosticText}from'../../shared/canvas-diagnostic';
import'./canvas-save-feedback.css';
export function CanvasSaveFeedback({state,onRetry}:{state:CanvasSessionSnapshot;onRetry:()=>Promise<void>}){
 const[copied,setCopied]=useState(false),[selectable,setSelectable]=useState(false),text=useRef<HTMLTextAreaElement>(null);
 const[copying,setCopying]=useState(false),alive=useRef(true),pending=useRef<object|null>(null);
 const[retrying,setRetrying]=useState(false),[retryMessage,setRetryMessage]=useState(''),retryPending=useRef<object|null>(null);
 const diagnostic=state.diagnostic||state.code?canvasDiagnosticText(state):'';
 const owner=useRef({diagnostic});if(owner.current.diagnostic!==diagnostic){owner.current={diagnostic};pending.current=null;}
 useEffect(()=>{setCopied(false);setSelectable(false);setCopying(false);setRetrying(false);setRetryMessage('');retryPending.current=null;},[diagnostic]);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;pending.current=null;retryPending.current=null;};},[]);
 useEffect(()=>{if(selectable){text.current?.focus();text.current?.select();}},[selectable]);
 if(!['error','conflict','read_only','loading','closing'].includes(state.status))return null;
 async function copy(){
  if(pending.current)return;
  const source=owner.current,attempt={};pending.current=attempt;setCopying(true);
  const current=()=>alive.current&&owner.current===source&&pending.current===attempt;
  try{if(!navigator.clipboard?.writeText)throw Error('Clipboard unavailable');await navigator.clipboard.writeText(source.diagnostic);if(current())setCopied(true);}
  catch{if(current())setSelectable(true);}
  finally{if(current()){pending.current=null;setCopying(false);}}
 }
 async function retry(){
  if(retryPending.current)return;
  const source=owner.current,attempt={};retryPending.current=attempt;setRetrying(true);setRetryMessage('');
  const current=()=>alive.current&&owner.current===source&&retryPending.current===attempt;
  try{await onRetry();}
  catch{if(current())setRetryMessage(state.document?'布局保存仍未确认，当前修改保留；请检查状态后重试。':'布局仍未能读取，原文件保留；请重新读取。');}
  finally{if(current()){retryPending.current=null;setRetrying(false);}}
 }
 return <div className="wb-save-notice wb-save-feedback" role="status" data-testid="canvas-save-feedback">
  <div className="wb-save-feedback-message"><span>{state.message||(state.status==='closing'?'正在保存并准备关闭…':'正在恢复工作区…')}</span>{state.code&&<code>{state.code}</code>}
   {selectable&&<label className="wb-save-diagnostic-select">可选择以下信息后复制<textarea ref={text} aria-label="布局诊断信息" value={diagnostic} readOnly rows={7}/></label>}{retryMessage&&<p role="alert">{retryMessage}</p>}
  </div>
  <div className="wb-save-feedback-actions">{diagnostic&&<button aria-label="复制诊断信息" disabled={copying} aria-busy={copying} onClick={()=>void copy()}>{copied?'已复制':'复制诊断信息'}</button>}{state.status==='error'&&<button disabled={retrying} aria-busy={retrying} onClick={()=>void retry()}>{state.document?'重试布局保存':'重新读取布局'}</button>}</div>
 </div>;
}

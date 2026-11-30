import {useEffect,useRef,useState} from 'react';
import type {ImportBatchSnapshot} from '../../shared/import-api';
import{WorkbenchIcon}from'../workbench/WorkbenchIcons';
import './import-queue.css';

const labels:Record<string,string>={queued:'等待',importing:'导入中',imported:'成功',duplicate:'已在库中',error:'失败',cancelled:'已取消'};
export function ImportQueue({onComplete,onRegisterStart,compact=false}:{compact?:boolean;onComplete?:(batch:ImportBatchSnapshot)=>void;onRegisterStart?:(start:(()=>Promise<void>)|null)=>void}){
 const [batch,setBatch]=useState<ImportBatchSnapshot|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const callback=useRef(onComplete),completed=useRef(''),mounted=useRef(true),starting=useRef(false),formats=useRef<HTMLDetailsElement>(null);callback.current=onComplete;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{const dismiss=(event:PointerEvent)=>{if(formats.current&&!formats.current.contains(event.target as Node))formats.current.open=false;};document.addEventListener('pointerdown',dismiss);return()=>document.removeEventListener('pointerdown',dismiss);},[]);
 useEffect(()=>{
  if(!batch||batch.status!=='running'){
   if(batch&&completed.current!==batch.job_id){completed.current=batch.job_id;callback.current?.(batch);}
   return;
  }
  let stopped=false,failures=0,timer:ReturnType<typeof setTimeout>;
  async function poll(){
   try{const next=await window.paperbusWorkspace.importPdfBatch({job_id:batch!.job_id});if(stopped)return;if(!('job_id'in next))throw Error('Progress receipt unavailable');setMessage('');setBatch(next);}
   catch{if(!stopped){setMessage('导入进度暂未读取，正在重试；原文件保留。');timer=setTimeout(()=>void poll(),Math.min(2000,400*2**failures++));}}
  }
  timer=setTimeout(()=>void poll(),200);return()=>{stopped=true;clearTimeout(timer);};
 },[batch]);
 async function start(files?:File[],kind:'all'|'pdf'|'image'|'text'='all'){
  if(starting.current||busy||batch?.status==='running')return;
  if(files&&!files.length){setMessage('未找到可导入的本地文件，请拖入原文件。');return;}
  starting.current=true;setBusy(true);setMessage('');if(formats.current)formats.current.open=false;
  try{const next=files?await window.paperbusWorkspace.importDroppedDocuments(files):kind==='all'?await window.paperbusWorkspace.importLocalBatch():kind==='text'?await window.paperbusWorkspace.importTextBatch():kind==='image'?await window.paperbusWorkspace.importDocumentBatch():await window.paperbusWorkspace.importPdfBatch();if(mounted.current){if('job_id'in next)setBatch(next);else setMessage('已取消选择，原文件未修改。');}}
  catch{if(mounted.current)setMessage('无法开始导入，请选择1至100个可读取的本地文件。');}
  finally{starting.current=false;if(mounted.current)setBusy(false);}
 }
 async function cancel(){if(!batch)return;try{const next=await window.paperbusWorkspace.importPdfBatch({job_id:batch.job_id,cancel:true});if(mounted.current&&'job_id'in next)setBatch(next);}catch{if(mounted.current)setMessage('取消请求失败，正在继续核对导入进度。');}}
 useEffect(()=>{onRegisterStart?.(()=>start());return()=>onRegisterStart?.(null);});
 const running=busy||batch?.status==='running',totals=(status:string)=>batch?.items.filter(item=>item.status===status).length??0;
 return <section className="cw-import nodrag nowheel nopan" aria-label="导入资料" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void start(Array.from(e.dataTransfer.files));}}>
  <div className="cw-import-controls"><button className={compact?"wb-icon-action":"cw-import-primary"} aria-label="导入资料" title="导入本地资料：PDF、图片或文档，也可直接拖入画布" type="button" disabled={running} onClick={()=>void start()}>{compact?<WorkbenchIcon name="import"/>:'导入资料'}</button>
   <details className="cw-import-formats" ref={formats} onKeyDown={e=>{if(e.key==='Escape'){e.currentTarget.open=false;e.currentTarget.querySelector('summary')?.focus();}}}><summary className={compact?'wb-icon-action':undefined} aria-label="指定导入格式" title="指定导入格式：PDF、图片或文档">{compact?<WorkbenchIcon name="chevron" size={14}/>:'指定格式'}</summary><div className="cw-import-format-menu"><button type="button" disabled={running} onClick={()=>void start(undefined,'pdf')}>导入 PDF</button><button type="button" disabled={running} onClick={()=>void start(undefined,'image')}>导入图片</button><button type="button" disabled={running} onClick={()=>void start(undefined,'text')}>导入文档</button></div></details>
   <span className="cw-import-hint">可混合选择或拖入 · 原件保留</span>{batch?.status==='running'&&<button type="button" onClick={()=>void cancel()}>取消等待项</button>}
   {batch&&<output aria-label="导入汇总">成功 {totals('imported')} · 重复 {totals('duplicate')} · 失败 {totals('error')} · 取消 {totals('cancelled')}</output>}
  </div>
  {message&&<p role="status">{message}</p>}
  {batch&&<details className="cw-import-results" open={batch.status==='running'}><summary>导入明细（{batch.items.length}）</summary><p className="cw-import-supported">支持 PDF、PNG、JPEG、UTF-8 TXT、Markdown 和受支持的 DOCX。复杂 DOCX 请先另存 PDF。</p><ul>{batch.items.map(item=><li key={item.id}><span>{item.file_name}</span><strong data-status={item.status}>{labels[item.status]??item.status}</strong>{item.message&&<small>{item.message}</small>}</li>)}</ul></details>}
 </section>;
}

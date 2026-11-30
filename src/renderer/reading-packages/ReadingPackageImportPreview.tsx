import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {ReadingPackageImportSession} from './ReadingPackageImportSession';
import{IconAction}from'../workbench/WorkbenchToolbar';
import {ReadingContentReview} from './ReadingContentReview';
import './reading-package-import.css';
export function ReadingPackageImportPreview({onImported,onDropReady,onRegisterChoose,compact=false}:{compact?:boolean;onImported?:()=>void|Promise<void>;onRegisterChoose?:(choose:(()=>Promise<void>)|null)=>void;onDropReady?:(drop:((files:File[])=>Promise<boolean>)|null)=>void}){
 const callback=useRef(onImported);callback.current=onImported;
 const [session]=useState(()=>new ReadingPackageImportSession(window.paperbusWorkspace,{onComplete:()=>callback.current?.()})),state=useSyncExternalStore(session.subscribe,session.get),[expanded,setExpanded]=useState(false);
 useEffect(()=>{session.activate();return()=>session.dispose();},[session]);
 useEffect(()=>{onDropReady?.(async files=>{if(['choosing','preparing','ready','committing'].includes(session.get().phase))return false;setExpanded(true);await session.drop(files);return !['error','idle','cancelled'].includes(session.get().phase);});return()=>onDropReady?.(null);},[session,onDropReady]);
 useEffect(()=>{onRegisterChoose?.(async()=>{setExpanded(true);await session.choose('file');});return()=>onRegisterChoose?.(null);},[session,onRegisterChoose]);
 const busy=['choosing','preparing','ready','committing'].includes(state.phase),visible=expanded&&state.phase!=='idle',preview=state.preview;
 return <section className="reading-package-import nodrag nowheel nopan" aria-label="论文成果包导入" onDragOver={e=>{e.preventDefault();e.stopPropagation();}} onDrop={e=>{e.preventDefault();e.stopPropagation();setExpanded(true);void session.drop(Array.from(e.dataTransfer.files));}}>
  {compact?<IconAction label="导入论文包" icon="package" title="导入论文包（ZIP）：原文、粗读、细读、导图与交互讲解" expanded={visible} onClick={()=>{setExpanded(true);if(!busy)void session.choose('file');}}/>:<button type="button" aria-expanded={visible} onClick={()=>{setExpanded(true);if(!busy)void session.choose('file');}}>导入论文包</button>}
  {compact?<IconAction label="选包目录" icon="folder" title="选择论文包目录（包含 manifest.json）" disabled={busy} onClick={()=>{setExpanded(true);void session.choose('directory');}}/>:<button type="button" className="reading-package-folder" disabled={busy} onClick={()=>{setExpanded(true);void session.choose('directory');}} title="选择包含 manifest.json 的普通目录，Agent不必创建ZIP">选包目录</button>}
  {visible&&<div className="reading-package-preview" role="region" aria-label="论文包导入预览">
   <div className="reading-package-preview-heading"><strong>{preview?.title??'导入论文成果包'}</strong><button type="button" disabled={state.phase==='committing'} onClick={()=>setExpanded(false)} aria-label="收起论文包预览">收起</button></div>
   <p role="status">{state.message}</p>
   {state.job&&state.phase==='preparing'&&<p>已处理 {state.job.completedFiles}{state.job.totalFiles!==null?' / '+state.job.totalFiles+' 项':''}</p>}
   {preview&&<><p>{preview.mode==='comparison'?'两篇比较':'单篇阅读'} · 原文 {preview.counts.papers} · 成果 {preview.counts.provided} · 未提供 {preview.counts.notProvided} · 复用原件 {preview.counts.reusedOriginals}</p><p className="reading-package-unverified">外部内容未核验。字节检查不代表科学结论正确；原文件与已有编辑会保留。</p><ul>{preview.changes.map((c,i)=><li key={i}><span>{c.artifactKey}</span>：{c.message}</li>)}</ul>{preview.warnings.length>0&&<details open><summary>提示与缺项（{preview.warnings.length}）</summary><ul>{preview.warnings.map((w,i)=><li key={i}>{w.message}</li>)}</ul></details>}</>}
   {preview&&<ReadingContentReview preview={preview}/>}
   {state.failure&&<div role="alert"><p>{state.failure.message}</p><p>{state.failure.nextAction}</p><details><summary>原因详情</summary><code>{state.failure.code}</code></details></div>}
   <div className="reading-package-preview-actions">
    {state.phase==='ready'&&<button className="reading-package-confirm" type="button" onClick={()=>void session.commit()}>确认导入资料库</button>}
    {['preparing','ready'].includes(state.phase)&&<button type="button" onClick={()=>void session.cancel()}>取消此包</button>}
    {state.phase==='error'&&state.request&&<button type="button" onClick={()=>void session.commit()}>用原请求重试核对</button>}
    {state.phase==='error'&&state.job&&!state.request&&<><button type="button" onClick={()=>void session.retryStatus()}>重试读取状态</button><button type="button" onClick={()=>void session.cancel()}>重试取消</button></>}
    {state.phase==='completed'&&<button type="button" onClick={()=>setExpanded(false)}>完成</button>}
   </div>
  </div>}
 </section>;
}

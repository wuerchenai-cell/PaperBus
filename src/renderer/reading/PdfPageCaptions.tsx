import {useEffect,useRef,useState} from 'react';
import type {PdfPageCaptionsResult} from './pdf-quicklook';

export interface CaptionSource {paperVersionId:string;assetSha256:string;pageIndex:number;selectionKey?:string}
export type ReadPageCaptions=(pageIndex:number,options:{signal:AbortSignal})=>Promise<PdfPageCaptionsResult>;
export function PdfPageCaptions({source,readPage,onOpenPage,onQuestion,disabled=false}:{source:CaptionSource;readPage:ReadPageCaptions;onOpenPage:(page:number)=>boolean|void;onQuestion:(context:string)=>Promise<boolean>;disabled?:boolean}){
 const key=JSON.stringify(source),current=useRef({key,readPage});current.current={key,readPage};
 const epoch=useRef(0),running=useRef<AbortController|null>(null),alive=useRef(true);
 const [state,setState]=useState<{phase:'idle'|'reading'|'ready'|'error';message:string;result:PdfPageCaptionsResult|null}>({phase:'idle',message:'',result:null});
 const [pageError,setPageError]=useState('');
 const [asking,setAsking]=useState(false),askLock=useRef(false);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;epoch.current++;running.current?.abort();};},[]);
 useEffect(()=>{epoch.current++;running.current?.abort();running.current=null;askLock.current=false;setAsking(false);setPageError('');setState({phase:'idle',message:'',result:null});},[key,readPage]);
 function cancel(){epoch.current++;running.current?.abort();running.current=null;setState({phase:'idle',message:'已取消接收本页图注，原图与选区保留。',result:null});}
 async function read(){
  if(running.current||askLock.current||disabled)return;const controller=new AbortController(),generation=++epoch.current,owner={...current.current};running.current=controller;
  const active=()=>alive.current&&generation===epoch.current&&!controller.signal.aborted&&current.current.key===owner.key&&current.current.readPage===owner.readPage;
  setState({phase:'reading',message:'正在读取这页原文文字层…',result:null});
  const timer=setTimeout(()=>{if(!active())return;controller.abort();running.current=null;epoch.current++;setState({phase:'error',message:'本页图注读取尚未完成，已停止接收结果。原图保留，可重试或直接阅读。',result:null});},6000);
  try{
   const result=await owner.readPage(source.pageIndex,{signal:controller.signal});if(!active())return;
   if(result.pageIndex!==source.pageIndex||!Array.isArray(result.cues)||result.cues.length>10||result.cues.some(c=>c.pageIndex!==source.pageIndex||!['figure','table'].includes(c.kind)||typeof c.text!=='string'||c.text.length>901))throw Error('Caption identity mismatch');
   setState({phase:'ready',message:result.noText?'本页没有可提取的文字，可能是扫描图像；没有执行OCR。':result.cues.length?'':'本页未找到可识别的图表标题，请回原图核对。',result});
  }catch{if(active())setState({phase:'error',message:'本页图注读取未确认，原图和选区保持，可以重试。',result:null});}
  finally{clearTimeout(timer);if(running.current===controller)running.current=null;}
 }
 async function question(text:string){
  if(askLock.current||state.phase!=='ready'||disabled)return;const owner={...current.current},generation=epoch.current;askLock.current=true;setAsking(true);
  const active=()=>alive.current&&epoch.current===generation&&current.current.key===owner.key&&current.current.readPage===owner.readPage;
  try{const ok=await onQuestion('用户主动选择的本页图注线索（尚未核对是否对应所选区域；文字层短摘段，可能不完整）：\n'+text);if(active())setState(s=>({...s,message:ok?'已把所选图注线索放入疑问，未自动发送；请先核对图号、区域和问题。':'疑问尚未准备，原图与图注保留，请先确认其他未完成操作。'}));}
  catch{if(active())setState(s=>({...s,message:'图注疑问准备未确认，原图与线索保留。'}));}
  finally{if(active()){askLock.current=false;setAsking(false);}}
 }
 function openPage(){
  if(askLock.current||disabled)return;
  setPageError('');
  try{if(onOpenPage(source.pageIndex)===false)throw Error('Not located');}
  catch{setPageError('原文页尚未打开，当前图注与选区保留，请重试。');}
 }
 return <section className="pdf-page-captions" aria-label="本页图注线索">
  <button type="button" disabled={state.phase==='reading'||asking||disabled} onClick={()=>void read()}>{state.result||state.phase==='error'?'重新读取本页图注':'查看本页图注'}</button>
  {state.phase==='reading'&&<button type="button" onClick={cancel}>取消图注读取</button>}
  {state.message&&<p role="status">{state.message}</p>}
  {pageError&&<p role="alert">{pageError}</p>}
  {state.result&&<><small>第 {source.pageIndex+1} 页的文字层候选，未自动判断与框选区域的对应。先核对图号、条件与原图；这些文字不替代对图的解释。</small>
   {state.result.limited&&<p>本页文字较多，仅检查前12000字符；未列出的图注请回原文查看。</p>}
   {state.result.cues.map((cue,i)=><article key={cue.kind+':'+cue.label+':'+i}><strong>{cue.label}</strong><p className="pdf-caption-excerpt">{cue.text}</p>{cue.truncated&&<small>短线索可能不完整，请核对完整图注。</small>}<div><button type="button" disabled={asking||disabled} aria-label={'回原文第 '+(source.pageIndex+1)+' 页核对'+cue.label} onClick={openPage}>回本页核对</button><button type="button" disabled={asking||disabled} aria-label={'围绕'+cue.label+'图注提问'} onClick={()=>void question(cue.text)}>围绕此图注提问</button></div></article>)}
  </>}
 </section>;
}

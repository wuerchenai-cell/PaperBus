import {useEffect,useRef,useState} from 'react';
import {figureReference} from './figure-reference';
import type {ReadPageCaptions} from './PdfPageCaptions';
import type {QuicklookCue} from './pdf-quicklook';
type Result={phase:'idle'|'reading'|'ready';message:string;found:QuicklookCue[];failed:number;empty:number;limited:number;checked:number;total:number};
const initial:Result={phase:'idle',message:'',found:[],failed:0,empty:0,limited:0,checked:0,total:0};
/** Explicit, local scan of text-layer caption candidates. It does not locate image geometry. */
export function PdfFigureLookup({quote,pageCount,currentPage,readPage,onOpenPage}:{quote:string;pageCount:number;currentPage:number;readPage:ReadPageCaptions;onOpenPage:(page:number)=>boolean|void}){
 const [query,setQuery]=useState(quote.slice(0,200)),[state,setState]=useState<Result>(initial);
 const generation=useRef(0),controller=useRef<AbortController|null>(null),alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++;controller.current?.abort();};},[]);
 useEffect(()=>{generation.current++;controller.current?.abort();controller.current=null;setState(initial);setQuery(quote.slice(0,200));},[quote,pageCount,currentPage,readPage]);
 function cancel(){generation.current++;controller.current?.abort();controller.current=null;setState(s=>({...s,phase:'ready',message:'已取消，选区保留；未检查的页面可能仍有图注。'}));}
 async function readOne(index:number,parent:AbortSignal){
  const child=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
  const abort=()=>child.abort();parent.addEventListener('abort',abort,{once:true});if(parent.aborted)child.abort();
  try{return await Promise.race([
   Promise.resolve().then(()=>readPage(index,{signal:child.signal})),
   new Promise<never>((_,reject)=>{const stop=()=>reject(new DOMException('取消','AbortError'));child.signal.addEventListener('abort',stop,{once:true});if(child.signal.aborted)stop();timer=setTimeout(()=>{child.abort();},3000);}),
  ]);}finally{if(timer)clearTimeout(timer);parent.removeEventListener('abort',abort);child.abort();}
 }
 async function search(){
  if(controller.current)return;const reference=figureReference(query);if(!reference){setState({...initial,phase:'ready',message:'请在选区或输入框中写明图号或表号，例如 Fig. 3、图 3 或 Table IV。'});return;}
  if(!Number.isSafeInteger(pageCount)||pageCount<1||!Number.isSafeInteger(currentPage)||currentPage<0||currentPage>=pageCount){setState({...initial,phase:'ready',message:'文献页数尚未确认，请稍后重试。'});return;}
  const ctrl=new AbortController(),id=++generation.current;controller.current=ctrl;const active=()=>alive.current&&generation.current===id&&!ctrl.signal.aborted;
  const total=Math.min(pageCount,500),pages=Array.from({length:total},(_,i)=>(currentPage+i)%pageCount);
  let next:Result={...initial,phase:'reading',total,message:'正在查找本篇的文字层图注…'},consecutive=0;setState(next);
  for(const pageIndex of pages){
   try{
    const result=await readOne(pageIndex,ctrl.signal);if(!active())return;
    if(result.pageIndex!==pageIndex||!Array.isArray(result.cues)||result.cues.length>10||result.cues.some(c=>c.pageIndex!==pageIndex||typeof c.text!=='string'||c.text.length>901))throw Error('图注来源不一致');
    consecutive=0;next={...next,checked:next.checked+1,empty:next.empty+(result.noText?1:0),limited:next.limited+(result.limited?1:0),found:[...next.found,...result.cues.filter(c=>c.kind===reference.kind&&c.label.toUpperCase()===reference.label.toUpperCase())].slice(0,20)};
   }catch{if(!active())return;consecutive++;next={...next,checked:next.checked+1,failed:next.failed+1};}
   if(!active())return;setState(next);if(consecutive>=3)break;
  }
  if(!active())return;controller.current=null;setState({...next,phase:'ready',message:next.found.length?'找到图注线索，请回原文核对图号、图片与完整图注。':'没有找到匹配的图注线索；不代表原文没有此图或表。'});
 }
 function open(page:number){try{if(onOpenPage(page)===false)throw Error('未定位');}catch{setState(s=>({...s,message:'原文页尚未打开，当前线索保留，请重试。'}));}}
 return <section className="pdf-page-captions" aria-label="查找图表位置">
  <label>图号或表号<input aria-label="图号或表号" value={query} maxLength={200} disabled={state.phase==='reading'} onChange={e=>{setQuery(e.target.value);setState(initial);}}/></label>
  <button type="button" disabled={state.phase==='reading'} onClick={()=>void search()}>查找图表位置</button>
  {state.phase==='reading'&&<button type="button" onClick={cancel}>取消查找</button>}
  {state.message&&<p role="status">{state.message}</p>}
  {state.total>0&&<small>文字层可能漏读；每页最多提取 10 条图注，最多显示 20 条匹配线索，请回原文核对。</small>}
  {state.total>0&&<p>已检查 {state.checked} / {state.total} 页{pageCount>500?'（最多检查500页）':''}；{state.failed} 页读取失败；{state.empty} 页无文字层；{state.limited} 页内容截断。{state.checked<state.total&&state.phase==='ready'?' 未检查页面仍可能有结果。':''}</p>}
  {state.found.map((cue,i)=><article key={cue.pageIndex+':'+cue.label+':'+i}><strong>{cue.label} · 第 {cue.pageIndex+1} 页</strong><p>{cue.text}</p>{cue.truncated&&<small>这里只是短摘段，完整图注以原文为准。</small>}<button type="button" aria-label={'回原文第 '+(cue.pageIndex+1)+' 页核对'+cue.label} onClick={()=>open(cue.pageIndex)}>回原文核对</button></article>)}
 </section>;
}

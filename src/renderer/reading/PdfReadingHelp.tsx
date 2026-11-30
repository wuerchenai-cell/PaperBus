import {PdfPageCaptions,type ReadPageCaptions} from './PdfPageCaptions';
import {PdfFigureLookup} from './PdfFigureLookup';
import {figureReference} from './figure-reference';
import {definitionsAtText} from './definition-matches';
import {useEffect,useRef,useState} from 'react';
import type {SymbolReviewApi,SymbolRecord} from '../../shared/symbol-review-api';
import type {EvidenceAnchor} from '../../shared/workspace';
import type {PdfEvidenceSelection} from '../tools/PdfTool';
import './pdf-reading-help.css';
import type {ReadingQuestionKind} from './reading-question-content';
export type {ReadingQuestionKind} from './reading-question-content';

export function PdfReadingHelp({selection,api,onOpenDefinition,onQuestion,readCaptions,onOpenPage,pageCount}:{pageCount?:number;readCaptions?:ReadPageCaptions;onOpenPage?:(page:number)=>boolean|void;selection:PdfEvidenceSelection;api:Pick<SymbolReviewApi,'listSymbolReview'>;onOpenDefinition:(anchor:EvidenceAnchor)=>unknown;onQuestion:(selection:PdfEvidenceSelection,kind:ReadingQuestionKind,phrase:string,concern?:string)=>Promise<boolean>}){
 const [query,setQuery]=useState((selection.anchor.quote??'').trim().slice(0,200)),[symbols,setSymbols]=useState<SymbolRecord[]>([]),[message,setMessage]=useState('正在读取本篇已记录的说明…'),[busy,setBusy]=useState(false);

 const [lookup,setLookup]=useState<'loading'|'ready'|'error'|'cancelled'>('loading');
 const [lookupRevision,setLookupRevision]=useState(0);
 const selectionKey=JSON.stringify([selection.view_id,selection.anchor]);
 const [included,setIncluded]=useState<{selectionKey:string;symbols:string[]}>({selectionKey:'',symbols:[]});
 const lookupEpoch=useRef(0),lookupTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 useEffect(()=>{
  let active=true;
  const generation=++lookupEpoch.current;
  const current=()=>active&&lookupEpoch.current===generation;
  setSymbols([]);setLookup('loading');setMessage('正在读取本篇已记录的说明…');
  const timer=setTimeout(()=>{
   if(!current())return;
   active=false;lookupEpoch.current++;lookupTimer.current=null;
   setLookup('error');setMessage('本篇释义读取尚未完成，已停止接收本次结果；选区和输入保留，可以重试。');
  },6000);
  lookupTimer.current=timer;
  const finish=()=>{clearTimeout(timer);if(lookupTimer.current===timer)lookupTimer.current=null;};
  // Promise entry also catches a synchronous local host failure.
  void Promise.resolve().then(()=>api.listSymbolReview()).then(result=>{
   if(!current())return;
   finish();
   if(result.status!=='ready'){setLookup('error');setMessage(result.message);return;}
   setSymbols(result.snapshot.symbols.filter(item=>
    item.paperVersionId===selection.anchor.paper_version_id&&
    item.anchor.paper_version_id===selection.anchor.paper_version_id&&
    item.anchor.asset_sha256===selection.anchor.asset_sha256));
   setLookup('ready');setMessage('');
  }).catch(()=>{
   if(!current())return;
   finish();setLookup('error');setMessage('本篇释义暂时无法读取；选区和输入保留，可以重试或准备疑问。');
  });
  return()=>{active=false;if(lookupEpoch.current===generation)lookupEpoch.current++;finish();};
 },[api,selection.anchor.paper_version_id,selection.anchor.asset_sha256,lookupRevision]);
 function cancelLookup(){
  lookupEpoch.current++;
  if(lookupTimer.current)clearTimeout(lookupTimer.current);
  lookupTimer.current=null;setLookup('cancelled');setSymbols([]);
  setMessage('已停止接收本次释义，原选区和输入保留。主进程读取可能仍在结束，可主动重试。');
 }

 const text=query.trim(),notationMatches=new Set(definitionsAtText(symbols,text,null));
 const matches=text?symbols.filter(item=>notationMatches.has(item)||item.meaning.includes(text)).slice(0,20):[];
 const includedKeys=included.selectionKey===selectionKey?included.symbols:[];
 const selectedSymbols=matches.filter(item=>includedKeys.includes(item.id+':'+item.revision));
 const definitionContext=selectedSymbols.length?[
  '我选择附上的本篇本地记录（待核对，并非已验证的原文结论）：',
  ...selectedSymbols.map(item=>[
   item.notation+' · 修订 '+item.revision+' · 定义原文第 '+(item.anchor.page_index+1)+' 页',
   '含义：'+item.meaning,
   item.unit?'单位：'+item.unit:'',
   item.domain?'条件：'+item.domain:'',
   item.sectionScope?'范围：'+item.sectionScope:'',
  ].filter(Boolean).join('\n')),
 ].join('\n\n'):'';
 const contextTooLong=definitionContext.length>800;
 const questionLock=useRef(false),[concern,setConcern]=useState(''),[actionMessage,setActionMessage]=useState(''),composing=useRef(false);
 async function question(kind:ReadingQuestionKind,phrase=text,detail?:string){
  if(questionLock.current||composing.current||kind==='formula'&&contextTooLong)return false;
  const context=kind==='formula'&&definitionContext?definitionContext:detail;
  questionLock.current=true;setBusy(true);
  try{
   const ok=await(context===undefined?onQuestion(selection,kind,phrase):onQuestion(selection,kind,phrase,context));
   setActionMessage(ok?'已带原文位置准备疑问，未自动发送。请在摘录中核对问题；若已有原问题会优先保留，附加说明请在问题中确认。':'疑问尚未准备，原选区保留。请先处理当前未保存的操作。');
   return ok;
  }catch{
   setActionMessage('疑问准备未确认，原选区和输入保留，请稍后重试。');return false;
  }finally{
   questionLock.current=false;setBusy(false);
  }
 }
 async function openDefinition(anchor:EvidenceAnchor){if(questionLock.current||composing.current)return;questionLock.current=true;setBusy(true);try{const result=onOpenDefinition(anchor);if(result&&typeof(result as{then?:unknown}).then==='function'){if(await result===false)throw Error('Not located');}else if(result===false)throw Error('Not located');setActionMessage('已请求定位定义原文；请在原文核对，所记释义不等于已验证结论。');}catch{setActionMessage('定义原文尚未定位，原选区和输入保留。请稍后重试或从资料库打开原文。');}finally{questionLock.current=false;setBusy(false);}}
 return <section className="pdf-reading-help" aria-label="本篇术语与公式帮助">
  <label>查本篇已记录释义<input aria-label="本篇释义关键词" maxLength={200} value={query} onChange={event=>setQuery(event.target.value)} placeholder="符号或术语，区分大小写"/></label>
  {message&&<p role="status">{message}</p>}
  <div className="pdf-reading-help-actions" role="group" aria-label="本篇释义读取操作">
   {lookup==='loading'?<button type="button" disabled={busy} onClick={cancelLookup}>取消释义读取</button>:<button type="button" disabled={busy} onClick={()=>setLookupRevision(value=>value+1)}>{lookup==='ready'?'重新读取本篇释义':'重试读取本篇释义'}</button>}
  </div>
  {!message&&!matches.length&&<p>本篇尚未记录这处术语或公式的解释。不会自动套用其他论文的同名符号；可带原文准备疑问。</p>}
  {matches.map(item=><article key={item.id}><strong>{item.notation}</strong><p>{item.meaning}</p><small>{[item.sectionScope,item.unit&&'单位：'+item.unit,item.domain&&'条件：'+item.domain].filter(Boolean).join(' · ')} · 已记录说明，需回原文核对</small><button disabled={busy} type="button" onClick={()=>void openDefinition(item.anchor)}>回到此定义原文</button>
   <label><input type="checkbox" aria-label={'提问时附上 '+item.notation+' 的记录'} disabled={busy||lookup!=='ready'} checked={includedKeys.includes(item.id+':'+item.revision)}
    onChange={event=>{
     const id=item.id+':'+item.revision,checked=event.currentTarget.checked;
     setIncluded({selectionKey,symbols:checked?[...includedKeys.filter(key=>key!==id),id]:includedKeys.filter(key=>key!==id)});
    }}/>公式提问时附上这条记录</label>
  </article>)}
  {definitionContext&&<details open><summary>将附 {selectedSymbols.length} 条本地说明 · {definitionContext.length}/800 字符</summary>
   <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{definitionContext}</pre>
   {contextTooLong&&<p role="alert">说明超过提问长度，请减少勾选后再准备问题。当前选择保留。</p>}
  </details>}
  {selection.captureContext?.kind==='text'&&readCaptions&&onOpenPage&&pageCount&&<details open={Boolean(figureReference(selection.anchor.quote??''))}><summary>查找图表位置</summary><p>根据选中的图号或表号，在本篇文字层查找图注线索；请回原文核对。</p><PdfFigureLookup quote={selection.anchor.quote} pageCount={pageCount} currentPage={selection.anchor.page_index} readPage={readCaptions} onOpenPage={onOpenPage}/></details>}
  {selection.captureContext?.kind==='region'&&readCaptions&&onOpenPage&&<PdfPageCaptions source={{paperVersionId:selection.anchor.paper_version_id,assetSha256:selection.anchor.asset_sha256,pageIndex:selection.anchor.page_index,selectionKey:JSON.stringify(selection.anchor.rectangles)}} readPage={readCaptions} onOpenPage={onOpenPage} disabled={busy} onQuestion={context=>question('figure',context)}/>}
  <div className="pdf-reading-help-actions"><button disabled={busy} type="button" onClick={()=>void question('term')}>把这处术语变成疑问</button><button disabled={busy||contextTooLong} type="button" onClick={()=>void question('formula')}>公式再解释一步</button>
   {selection.captureContext?.kind==='region'&&<button disabled={busy} type="button" onClick={()=>void question('figure')}>读图：解释坐标、图例和结论</button>}
  </div>
  {selection.captureContext?.kind==='text'&&selection.anchor.quote.trim()&&<details className="pdf-sentence-help"><summary>这句话没看懂</summary><p>使用完整选区准备分句、指代和条件关系的解释问题；不会在本机生成答案，也不会自动发给网页 AI。</p><label>这句话具体哪里不懂<textarea aria-label="这句话具体哪里不懂" value={concern} rows={2} maxLength={800} disabled={busy} placeholder="可选：哪个指代、条件、术语或推理卡住了？" onChange={e=>setConcern(e.target.value)} onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;}}/></label><button type="button" disabled={busy} onClick={()=>void question('sentence',selection.anchor.quote,concern)}>带原句准备解释问题</button></details>}
  {actionMessage&&<p role="status">{actionMessage}</p>}
 </section>;
}

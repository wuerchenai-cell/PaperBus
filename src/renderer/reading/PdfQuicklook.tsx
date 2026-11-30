import {useEffect,useRef,useState} from 'react';
import {collectPdfQuicklook,type PdfQuicklook as Quicklook,type QuicklookDocument} from './pdf-quicklook';
import './pdf-quicklook.css';
import {QuicklookDecision,type QuicklookDecisionControls} from './QuicklookDecision';

export function PdfQuicklook({document,title,decision,onClose,onOpenPage}:{document:QuicklookDocument;title?:string;decision?:QuicklookDecisionControls;onClose:()=>void;onOpenPage:(pageIndex:number)=>void|boolean}){
  const [result,setResult]=useState<Quicklook|null>(null),[error,setError]=useState(''),[progress,setProgress]=useState('');
  const [attempt,setAttempt]=useState(0),[pageError,setPageError]=useState(''),host=useRef<HTMLElement>(null);
  function openPage(page:number){setPageError('');try{if(onOpenPage(page)===false)setPageError('原文页尚未打开，请确认阅读布局可保存后重试。');}catch{setPageError('原文页尚未打开，请确认阅读布局后重试。');}}
  useEffect(()=>{host.current?.focus({preventScroll:true});},[]);
  useEffect(()=>{
    const controller=new AbortController();
    setResult(null);setError('');setProgress('正在读取本机原文文字层…');
    void collectPdfQuicklook(document,{signal:controller.signal,onProgress:(done,total)=>{
      if(!controller.signal.aborted)setProgress('正在读取原文取样页 '+done+' / '+total+'…');
    }}).then(value=>{if(!controller.signal.aborted){setResult(value);setProgress('');}})
      .catch(()=>{if(!controller.signal.aborted){setError('快览暂时无法读取。可以重试，或回到原文继续阅读。');setProgress('');}});
    return()=>controller.abort();
  },[document,attempt]);
  const labels={first_page:'首页摘段',abstract:'摘要摘段',conclusion:'结论摘段'};
  return <section ref={host} tabIndex={-1} className="pdf-quicklook" aria-label="原文快速浏览" onKeyDown={event=>{
    if(event.key==='Escape'&&!event.nativeEvent.isComposing){event.preventDefault();event.stopPropagation();onClose();}
  }}>
    <header><strong>快速浏览</strong><button type="button" onClick={onClose}>回到阅读</button></header>
    {title&&<h2 className="pdf-quicklook-title">{title}</h2>}
    <p>先扫一眼作者的摘要、结论和关键图，再决定是否细读。</p>
    {decision&&<QuicklookDecision controls={decision}/>}
    <details className="pdf-quicklook-questions"><summary>第一次读，可以问这五件事</summary><ol><li>这是哪类研究？</li><li>它从哪些工作或理论出发？</li><li>关键假设有道理吗？</li><li>作者贡献了什么？</li><li>哪一步还没有讲清楚？</li></ol></details>
    <p className="pdf-quicklook-context">以下按 PDF 文字层顺序摘录。双栏顺序、公式和图表请点页码回原文核对。</p>
    {progress&&<p role="status">{progress}</p>}
    {pageError&&<p role="alert">{pageError}</p>}
    {error&&<p role="alert">{error}<button type="button" onClick={()=>setAttempt(value=>value+1)}>重试</button></p>}
    {result&&<>
      <small>已取样 {result.sampledPages.length} / {result.totalPages} 页</small>
      {!result.blocks.length&&<p role="status">{result.failedPages.length?'取样页有读取失败，暂未得到可显示摘段。':'取样页没有可提取文字，可能是扫描图像。'}可回原文阅读、框选图表或请外部 Agent 准备解释。</p>}
      {result.blocks.filter(block=>block.kind!=='first_page'||!result.blocks.some(item=>item.kind==='abstract')).map(block=><article key={block.kind}>
        <h3>{labels[block.kind]}<button type="button" onClick={()=>openPage(block.pageIndex)}>第 {block.pageIndex+1} 页 ↗</button></h3>
        <p>{block.text}</p>
        {block.truncated&&<small>摘段已截短，完整上下文见原文。</small>}
      </article>)}
      {result.blocks.some(block=>block.kind==='abstract')&&result.blocks.filter(block=>block.kind==='first_page').map(block=><details key={block.kind}><summary>查看首页摘段</summary><p>{block.text}</p><button type="button" onClick={()=>openPage(block.pageIndex)}>打开首页 ↗</button></details>)}
      {!result.blocks.some(block=>block.kind==='abstract')&&result.blocks.length>0&&<p>取样中未识别到独立摘要标题，可先读首页或回原文目录查找。</p>}
      {!result.blocks.some(block=>block.kind==='conclusion')&&result.blocks.length>0&&<p>取样中未识别到结论标题，可在原文后半部查找。</p>}
      <section aria-label="图表线索">
        <h2>先看一张关键图，再回到方法</h2>
        <p className="pdf-quicklook-context">以下是取样页中的图表标题与短摘段，不是完整图注。点击原文核对坐标、图例、实验条件及作者的解释。</p>
        {result.cues.filter(cue=>cue.kind!=='references').map(cue=><article key={cue.kind+':'+cue.label+':'+cue.pageIndex}>
          <h3>{cue.label}<button type="button" aria-label={'查看'+cue.label+'原文，第 '+(cue.pageIndex+1)+' 页'} onClick={()=>openPage(cue.pageIndex)}>第 {cue.pageIndex+1} 页 ↗</button></h3>
          <p>{cue.text}</p>{cue.truncated&&<small>线索已截短，完整图表与上下文见原文。</small>}
        </article>)}
        {!result.cues.some(cue=>cue.kind!=='references')&&<p>取样中未找到清晰的图表标题。可先从原文中的图1或方法示意图开始核对。</p>}
      </section>
      <section aria-label="参考来源线索">
        <h2>不懂的前置知识，从哪里接着读</h2>
        <p className="pdf-quicklook-context">参考文献只按原文字层摘录，未做题录校正，也没有自动联网查找。</p>
        {result.cues.filter(cue=>cue.kind==='references').map(cue=><article key={'references:'+cue.pageIndex}>
          <h3>参考文献开头<button type="button" aria-label={'查看参考文献原文，第 '+(cue.pageIndex+1)+' 页'} onClick={()=>openPage(cue.pageIndex)}>第 {cue.pageIndex+1} 页 ↗</button></h3>
          <p>{cue.text}</p>{cue.truncated&&<small>仅显示开头，完整条目见原文。</small>}
        </article>)}
        {!result.cues.some(cue=>cue.kind==='references')&&<p>取样中未找到参考文献标题，可在原文末尾查找。</p>}
      </section>
      {result.failedPages.length>0&&<p>读取失败的物理页 {result.failedPages.map(page=>page+1).join('、')}。<button type="button" onClick={()=>setAttempt(value=>value+1)}>重新读取</button></p>}
      <details><summary>读完这一遍，先回答三个问题</summary><ol>
        <li>作者想解决什么问题？现有方法卡在哪里？</li>
        <li>核心做法是什么，需要什么条件？</li>
        <li>哪张图或哪个结果最能支持它？还有哪里没看懂？</li>
      </ol><p>可以先把不懂的原文选成摘录，再带出处准备问题。</p></details>
    </>}
  </section>;
}

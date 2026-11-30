import{usePaperLabel}from'../reading/PaperDisplayContext';
import type{ComparisonExportResult}from'../../shared/comparison-export-api';
import{useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore}from'react';
import type{ReactNode}from'react';
import type{ToolViewInstance,ViewCommand}from'../../shared/workspace';
import type{PaperAsset}from'../../shared/workspace-api';
import type{EvidenceRecord}from'../../shared/evidence-api';
import type{EvidenceSession}from'../evidence/EvidenceSession';
import{compareColumns,compareState,updateCompareState}from'../compare/provenance';
import'../compare/compare.css';
import'../compare/compare-notes.css';
export function CompareTool({view,papers,session,onCommand,onOpen,onOpenPaper,onPrepare,onExport,renderNotes,renderMatrix}:{view:ToolViewInstance;papers:readonly PaperAsset[];session:EvidenceSession;onCommand:(action:ViewCommand)=>boolean;onOpen:(entry:EvidenceRecord)=>void;onOpenPaper?:(paper:PaperAsset)=>Promise<void>;onPrepare?:()=>Promise<boolean>;onExport?:()=>Promise<ComparisonExportResult>;renderNotes?:ReactNode;renderMatrix?:ReactNode}){
 const paperLabel=usePaperLabel();
 const currentPapers=useRef(papers),currentView=useRef(view.view_id);currentPapers.current=papers;currentView.current=view.view_id;
 const evidence=useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot),[error,setError]=useState(''),[pickerOpen,setPickerOpen]=useState(true),scroll=useRef<HTMLDivElement>(null),latest=useRef(view.local_state);latest.current=view.local_state;
 let local:ReturnType<typeof compareState>|null=null;try{local=compareState(view.local_state);}catch{}
 const[exportMessage,setExportMessage]=useState('');
 const mode=local?.comparison_tab==='matrix'?'matrix':local?.comparison_tab==='notes'?'notes':'sources',notesScroll=useRef<HTMLDivElement>(null),[preparing,setPreparing]=useState(false),prepareBusy=useRef(false);
 useEffect(()=>{void session.start();},[session]);
 // Evidence loads asynchronously on process restart. Restore after columns have
 // their actual content; writing while loading would clamp a saved scroll to 0.
 useLayoutEffect(()=>{if(mode==='sources'&&scroll.current&&local&&evidence.status!=='loading'){scroll.current.scrollLeft=local.scroll_left;scroll.current.scrollTop=local.scroll_top;}if(mode==='notes'&&notesScroll.current&&local){const x=Number(local.comparison_scroll_left??0),y=Number(local.comparison_scroll_top??0);notesScroll.current.scrollLeft=Number.isFinite(x)&&x>=0?x:0;notesScroll.current.scrollTop=Number.isFinite(y)&&y>=0?y:0;}},[view.view_id,local?.selected_entity_ids.join('|'),evidence.items,evidence.status,mode,renderNotes]);
 function patch(value:Record<string,unknown>){try{const next=updateCompareState(latest.current,value);if(JSON.stringify(next)===JSON.stringify(latest.current))return;if(!onCommand({type:'UpdateViewState',view_id:view.view_id,local_state:next})){setError('对照现场尚未保存，请保留窗口并重试。');return;}latest.current=next;setError('');}catch{setError('对照现场未能保存，原选择保留。');}}
 async function protectedPatch(value:Record<string,unknown>){if(prepareBusy.current)return;prepareBusy.current=true;setPreparing(true);try{if(onPrepare&&!await onPrepare()){setError('请先完成输入或确认草稿保存，当前比较内容保持。');return;}patch(value);}catch{setError('草稿保存未确认，当前比较内容保持。');}finally{prepareBusy.current=false;setPreparing(false);}}
 async function exportMaterials(){if(prepareBusy.current||!onExport)return;prepareBusy.current=true;setPreparing(true);setExportMessage('');setError('');try{if(onPrepare&&!await onPrepare()){setError('请先完成输入或确认草稿保存，再导出比较材料。');return;}const r=await onExport();if(r.status==='error')setError(r.message);else setExportMessage(r.status==='cancelled'?'已取消另存，原比较内容保持。':'已另存已提交比较材料 · 正文修订 '+r.store_revision+' · 布局修订 '+r.canvas_revision+' · 转换提示 '+r.losses.length+'。');}catch{setError('另存回执未确认，请检查目标文件并选择新文件名重试；原比较内容和草稿保持。');}finally{prepareBusy.current=false;setPreparing(false);}}
 async function openOriginal(paper:PaperAsset){
  if(prepareBusy.current||!onOpenPaper)return;
  const source=structuredClone(paper),owner=view.view_id;
  prepareBusy.current=true;setPreparing(true);setError('');
  try{
   if(onPrepare&&!await onPrepare()){setError('请先完成输入或确认草稿保存，尚未打开原文，比较选择保持。');return;}
   const current=currentPapers.current.find(p=>p.paperVersionId===source.paperVersionId);
   if(currentView.current!==owner||!current||current.sha256!==source.sha256||!compareState(latest.current).selected_entity_ids.includes(source.paperVersionId))throw Error('COMPARISON_SOURCE_CHANGED');
   await onOpenPaper(source);
  }catch{setError('对应原文尚未打开，比较选择和摘录保持；请确认来源仍在当前项目，再重试。');}
  finally{prepareBusy.current=false;setPreparing(false);}
 }
 if(!local)return<section className="wb-compare" role="alert">此对照视图状态暂不受支持，原状态保留，请勿覆盖。</section>;
 const columns=compareColumns(local.selected_entity_ids,papers,evidence.items);
 return<section className="wb-compare" data-testid={'compare-tool-'+view.view_id} data-view-id={view.view_id} aria-label="来源摘录对照">
  <div className="wb-compare-heading"><strong>文献比较</strong><span>{mode==='matrix'?'按目标组织 · 原件共享':`${columns.length} 份文献 · ${columns.reduce((n,c)=>n+c.entries.length,0)} 条摘录`}</span></div>
  <p className="wb-compare-scope">{mode==='matrix'?'记录方法、条件与指标，保留来源；可比性由你核对。':'并排核对原文证据。研究条件、指标与方法尚未对齐，当前不判可比性或优劣。'}</p>
  <nav className="wb-compare-tabs" aria-label="比较展示方式"><button aria-pressed={mode==='sources'} disabled={preparing} onClick={()=>void protectedPatch({comparison_tab:'sources'})}>来源摘录</button><button aria-pressed={mode==='notes'} disabled={preparing} onClick={()=>void protectedPatch({comparison_tab:'notes'})}>比较笔记</button><button aria-pressed={mode==='matrix'} disabled={preparing} onClick={()=>void protectedPatch({comparison_tab:'matrix'})}>结构化比较</button></nav>
  <div className="wb-compare-export" style={mode==='matrix'?{display:'none'}:undefined}><button data-testid="export-comparison" disabled={preparing||!onExport} onClick={()=>void exportMaterials()}>导出比较材料</button><small>只包含已提交笔记与来源锚点，不含未提交草稿；不是可恢复研究包。</small>{exportMessage&&<p role="status">{exportMessage}</p>}</div>
  <details className="wb-compare-picker" style={mode==='matrix'?{display:'none'}:undefined} open={pickerOpen} onToggle={event=>setPickerOpen(event.currentTarget.open)}><summary>选择对照文献（{columns.length}）</summary><div>{papers.length?papers.map(p=><label key={p.paperVersionId}><input type="checkbox" disabled={preparing} aria-label={'对照 '+p.paperVersionId} checked={local!.selected_entity_ids.includes(p.paperVersionId)} onChange={event=>void protectedPatch({selected_entity_ids:event.target.checked?[...new Set([...local!.selected_entity_ids,p.paperVersionId])]:local!.selected_entity_ids.filter(id=>id!==p.paperVersionId)})}/><span>{paperLabel(p.paperVersionId,p.fileName)}<small>{p.pageCount} 页 · 版本 {p.paperVersionId}</small></span></label>):<p>请先导入资料，再选择文献。</p>}</div></details>
  {error&&<p className="wb-compare-error" role="alert">{error}</p>}
  {(evidence.status==='error'||evidence.status==='conflict')&&<p className="wb-compare-error" role="alert">{evidence.message}<button onClick={()=>void session.retry().catch(()=>setError('摘录重试尚未成功，原记录保留。'))}>重试摘录</button></p>}
  {evidence.status==='loading'&&<p role="status">正在读取来源摘录…</p>}
  <div className="wb-compare-scroll nodrag nowheel nopan" ref={scroll} style={mode!=='sources'?{display:'none'}:undefined} onScroll={event=>{if(mode==='sources')patch({scroll_left:event.currentTarget.scrollLeft,scroll_top:event.currentTarget.scrollTop});}}>
   {!columns.length?<div className="wb-compare-empty"><strong>先选两篇文献，开始核对证据</strong><p>已有摘录会自动按文献版本显示。两个对照窗口可以保留不同选择。</p></div>:<div className="wb-compare-columns">{columns.map(column=><article className="wb-compare-column" key={column.id} data-compare-paper={column.id}>
    <div className="wb-compare-column-title"><strong>{paperLabel(column.paper?.paperVersionId,column.paper?.fileName??'原件暂不可用')}</strong><button disabled={preparing} aria-label={'移出对照 '+column.id} onClick={()=>void protectedPatch({selected_entity_ids:local!.selected_entity_ids.filter(id=>id!==column.id)})}>移出对照</button>{column.paper&&<><button type="button" disabled={preparing||!onOpenPaper} aria-label={'打开原文 '+paperLabel(column.paper.paperVersionId,column.paper.fileName)} title={onOpenPaper?'打开对应版本；已有原文窗口会定位到它':'此宿主尚未接入原文打开能力'} onClick={()=>void openOriginal(column.paper!)}>打开原文 ↗</button><small>{column.paper.pageCount} 页</small></>}<details className="wb-compare-source-details"><summary>来源版本</summary><small>版本 {column.id}</small>{column.paper&&<small>SHA256 {column.paper.sha256}</small>}</details></div>
    {!column.paper&&<p className="wb-compare-error">原件版本未在当前库中，选择和旧来源保持。</p>}
    {!column.entries.length&&evidence.status!=='loading'&&<p className="wb-compare-no-evidence">还没有这篇的摘录。先打开原文，围绕同一研究问题选字或框选，保存摘录后回到这里核对来源和条件。</p>}
    {column.entries.map(({record,available,reason})=><div className="wb-compare-evidence" key={record.id} data-compare-evidence={record.id}><small>文件第 {record.anchor.page_index+1} 页{record.anchor.page_label!==null?' · 页码标签 '+record.anchor.page_label:''}</small><blockquote>{record.anchor.quote||'区域摘录（无文字识别）'}</blockquote><span className="wb-compare-check">{record.verification==='source_checked'?'来源已核对':'来源尚未人工核对'}</span>{reason&&<p className="wb-compare-error">{reason}</p>}<button disabled={!available||preparing} aria-label={record.id+' 对照来源'} onClick={()=>{try{onOpen(record);}catch{setError('来源暂时无法打开，原证据保持。');}}}>查看原文 ↗</button></div>)}
   </article>)}</div>}
  </div>
  <div className="wb-compare-note-stage nodrag nowheel nopan" ref={notesScroll} style={mode!=='notes'?{display:'none'}:undefined} onScroll={event=>{if(mode==='notes')patch({comparison_scroll_left:event.currentTarget.scrollLeft,comparison_scroll_top:event.currentTarget.scrollTop});}}>{mode==='notes'?(renderNotes??<p>比较笔记尚未接入，原来源对照保持。</p>):null}</div>
  <div className="wb-compare-matrix-stage nodrag nowheel nopan" style={mode!=='matrix'?{display:'none'}:undefined}>{renderMatrix}</div>
 </section>;
}

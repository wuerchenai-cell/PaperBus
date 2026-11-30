import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import type {PaperAsset} from '../../shared/workspace-api';
import {useModalFocus} from '../ui/useModalFocus';
import type {PdfAnnotationImportSession} from './PdfAnnotationImportSession';
import './pdf-annotation-import.css';

const kinds={highlight:'高亮',underline:'下划线',comment:'评论'};
const existing={available:'尚未导入',active:'已在批注列表，保留当前编辑',recycled:'已在回收站，需要时先还原',conflict:'已有记录无法确认，未覆盖'};
export function PdfAnnotationImportDialog({session,onView,onLocate,onDeferred}:{session:PdfAnnotationImportSession;onView:()=>void;onLocate:(paper:PaperAsset,pageIndex:number)=>void;onDeferred?:(message:string)=>void}){
 const state=useSyncExternalStore(session.subscribe,session.get,session.get),dialog=useRef<HTMLElement>(null),[group,setGroup]=useState(0);
 const close=()=>{session.close();};useModalFocus(dialog,state.open,close);
 useEffect(()=>{setGroup(0);},[state.preview?.previewId]);
 if(!state.open||!state.paper)return null;
 const busy=state.status==='scanning'||state.status==='adopting',locked=state.status==='adopting'||state.status==='uncertain';
 const preview=state.preview,items=preview?.entries??[],pages=Math.max(1,Math.ceil(items.length/50)),index=Math.min(group,pages-1),shown=items.slice(index*50,index*50+50);
 return <div className="pb-agent-backdrop" data-native-overlay="true"><section ref={dialog} role="dialog" aria-modal="true" tabIndex={-1} aria-label="导入PDF原批注" className="pb-agent-dialog pb-pdf-import-dialog">
  <header><div><h2>导入 PDF 原批注</h2><p>{state.paper.fileName} · {state.paper.pageCount} 页</p></div><button type="button" aria-label="关闭原批注导入" disabled={locked} onClick={close}>×</button></header>
  <p>先查看、再选择导入。原 PDF 保持不变；原文件中的作者和评论不代表已核验，也不会变成论文正文。</p>
  <div className="pb-pdf-import-actions"><button type="button" disabled={busy||locked} onClick={()=>void session.scan()}>{preview?'重新读取本篇PDF批注':'读取本篇PDF批注'}</button>{state.status==='scanning'&&<button type="button" onClick={()=>session.cancelPreview()}>取消读取</button>}{preview&&<button type="button" disabled={state.status!=='preview'} onClick={()=>session.selectAvailable()}>选择可导入条目（最多100条）</button>}</div>
  <p role={state.status==='error'||state.status==='uncertain'?'alert':'status'} className="pb-pdf-import-status">{state.message||'读取只作预览，不会自动保存批注。'}</p>
  {preview&&<><p className="pb-pdf-import-summary">找到 {items.length} 条支持的批注 · {preview.skipped.length} 条未纳入预览 · 已选 {state.selectedIds.length} 条</p>
   {preview.skipped.length>0&&<details><summary>查看未纳入的原因</summary><p>链接、附件、隐藏标记、无可靠位置或过大的条目不会被当作评论导入。原内容仍留在 PDF 中。</p><ul>{Object.entries(preview.skipped.reduce((out,item)=>{out[item.reason]=(out[item.reason]??0)+1;return out;},{}as Record<string,number>)).map(([reason,count])=><li key={reason}>{{unsupported:'暂不支持的类型',hidden:'隐藏或不显示的标记',invalid_location:'位置无法可靠表示',empty_comment:'未附评论文字',size_limit:'超出安全读取范围'}[reason]??reason}：{count}</li>)}</ul></details>}
   {preview.truncated&&<p role="status">本次仅显示受支持范围内的前一批条目，尚有内容未读取；没有把它们当作已导入。请保留原 PDF。</p>}
   {!items.length&&<p>这份 PDF 中未找到支持的可导入批注，原文显示不受影响。</p>}
   <ul className="pb-pdf-import-list">{shown.map(item=><li key={item.entryId}>
    <label className="pb-pdf-import-check"><input type="checkbox" checked={state.selectedIds.includes(item.entryId)} disabled={state.status!=='preview'||item.existing!=='available'} onChange={event=>session.select(item.entryId,event.target.checked)} aria-label={`选择文件第 ${item.anchor.page_index+1} 页的${kinds[item.kind]}：${item.bodyText.slice(0,60)||'仅标记'}`}/><strong>{kinds[item.kind]} · 文件第 {item.anchor.page_index+1} 页</strong><span>{existing[item.existing]}</span></label>
    <p className="pb-pdf-import-comment">{item.bodyText||'原文件此处只有标记，没有另附评论。'}</p>
    <small>原文件作者字段：{item.origin.author||'未标注'}（未核验）</small>
    <div className="pb-pdf-import-actions"><button type="button" disabled={locked||busy} onClick={()=>{const paper=state.paper!;if(session.close())setTimeout(()=>onLocate(paper,item.anchor.page_index),0);}}>查看原文第 {item.anchor.page_index+1} 页</button><details><summary>原批注信息</summary><p>原对象：{item.origin.annotation_id}</p><p>原日期字段：{item.origin.modified_raw||'未标注'}</p><p>类型与颜色来自原 PDF，导入后只编辑本地评论与标签；原文件标记仍保持。</p></details></div>
   </li>)}</ul>
   {pages>1&&<nav aria-label="批注列表分组"><button type="button" disabled={index===0||locked} onClick={()=>setGroup(index-1)}>上一组</button><span>第 {index+1} / {pages} 组 · 每组最多50条</span><button type="button" disabled={index+1>=pages||locked} onClick={()=>setGroup(index+1)}>下一组</button></nav>}
  </>}
  <footer className="pb-pdf-import-actions">{state.status==='preview'&&<button type="button" disabled={!state.selectedIds.length} onClick={()=>void session.adopt()}>导入所选 {state.selectedIds.length} 条</button>}{state.status==='uncertain'&&<><button type="button" onClick={()=>void session.adopt()}>重试确认原导入</button><button type="button" onClick={()=>{if(session.defer())onDeferred?.(session.get().message);}}>稍后核对并关闭</button></>}{state.status==='done'&&<button type="button" onClick={()=>{if(session.close())onView();}}>查看批注列表</button>}<button type="button" disabled={locked} onClick={close}>关闭预览</button></footer>
 </section></div>;
}

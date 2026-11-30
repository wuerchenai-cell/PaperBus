import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import type {AnnotationRecord} from '../../shared/annotation-api';
import type {AnnotationSession} from './AnnotationSession';
import type {AnnotationNoteCopySession} from './AnnotationNoteCopySession';
import type {PaperAsset} from '../../shared/workspace-api';
import './annotations.css';
import {SourceOpenButton} from '../reading/SourceOpenButton';
import type {AnnotationDraft} from '../../shared/annotation-draft';
const kinds={highlight:'高亮',underline:'下划线',comment:'评论'} as const;
const noCopySubscription=()=>()=>{},noCopySnapshot=()=>null;
export function AnnotationShelf({session,papers,onOpen,onRecycle,noteCopy,onCopyNote,onRetryCopy,onImportPdf}:{onImportPdf?:()=>void;session:AnnotationSession;papers:readonly PaperAsset[];onOpen:(entry:AnnotationRecord)=>unknown|Promise<unknown>;onRecycle:(entry:AnnotationRecord)=>void;noteCopy?:AnnotationNoteCopySession;onCopyNote?:(entry:AnnotationRecord)=>void;onRetryCopy?:()=>void}){
 const state=useSyncExternalStore(session.subscribe,session.get),[tag,setTag]=useState(''),[paper,setPaper]=useState(''),[confirmDiscard,setConfirmDiscard]=useState<{session:AnnotationSession;draft:AnnotationDraft}|null>(null);
 const copy=useSyncExternalStore(noteCopy?.subscribe??noCopySubscription,noteCopy?.get??noCopySnapshot,noteCopy?.get??noCopySnapshot);
 useEffect(()=>{void session.start();},[session]);
 const importedDraft=state.items.find(item=>item.id===state.draft?.annotationId)?.pdf_origin;
 const draft=state.draft,locked=state.busy||Boolean(draft?.pendingRequest)||state.status==='read_only';
 const discardConfirmed=Boolean(draft&&confirmDiscard?.session===session&&confirmDiscard?.draft===draft);
 useEffect(()=>{setConfirmDiscard(null);},[session,draft]);
 async function discard(){
  const target=confirmDiscard;
  if(!target||target.session!==session||target.draft!==session.get().draft||locked||state.composing||session.leaving)return;
  // Consume this exact confirmation before clearing the draft or awaiting IO.
  // A subsequent draft must obtain its own explicit discard confirmation.
  setConfirmDiscard(null);
  await session.discard(target.draft);
 }
 const bodyInput=useRef<HTMLTextAreaElement>(null),draftKey=draft?JSON.stringify([draft.annotationId,draft.baseRevision,draft.anchor]):'';
 useEffect(()=>{if(draftKey)bodyInput.current?.focus({preventScroll:true});},[draftKey]);
 const tags=[...new Set(state.items.flatMap(v=>v.tags))].sort(),items=state.items.filter(v=>(!tag||v.tags.includes(tag))&&(!paper||v.anchor.paper_version_id===paper));
 return <section className="pb-annotations" aria-label="个人批注" data-state={state.status}><header><h3>个人批注 <small>{state.items.length}</small></h3><button type="button" disabled={state.busy} onClick={()=>void session.refresh()}>刷新批注</button>{onImportPdf&&<button type="button" disabled={Boolean(draft)||state.busy||session.leaving||state.status==='loading'} onClick={onImportPdf}>导入PDF原批注…</button>}</header>
  <p className="pb-annotation-notice" role="status">{state.message||'选中原文点“批注”，或从来源摘录开始。个人理解与原文证据分开保存。'}</p>
  {session.discardNeedsRetry&&<button type="button" disabled={session.discardRetryBusy||state.busy||state.composing||session.leaving} onClick={()=>void session.retryDiscard()}>重试放弃草稿写盘</button>}
  {copy?.message&&<section aria-label="批注笔记操作"><p role="status">{copy.message}</p>{copy.request&&onRetryCopy&&<button type="button" disabled={copy.busy||Boolean(draft)} onClick={onRetryCopy}>重试原笔记操作</button>}</section>}
  {draft&&<section className="pb-annotation-editor" aria-label="编辑批注"><h4>{draft.annotationId?'编辑批注':'新建批注'} · 文件第 {draft.anchor.page_index+1} 页</h4><blockquote>{draft.anchor.quote||'框选区域（未识别文字）'}</blockquote>
   <label>批注样式<select aria-label="批注样式" disabled={locked||Boolean(importedDraft)} value={draft.kind} onChange={e=>session.update({kind:e.target.value as typeof draft.kind})}>{Object.entries(kinds).map(([key,label])=><option value={key} key={key}>{label}</option>)}</select></label>
   <label>标记颜色<select aria-label="标记颜色" disabled={locked||Boolean(importedDraft)} value={draft.color} onChange={e=>session.update({color:e.target.value as typeof draft.color})}><option value="yellow">黄色</option><option value="green">绿色</option><option value="blue">蓝色</option><option value="pink">粉色</option></select></label>
   <label>{importedDraft?'原批注的本地评论副本':'我的理解'}<textarea ref={bodyInput} aria-label="批注正文" maxLength={20000} rows={5} disabled={locked} value={draft.bodyText} onCompositionStart={()=>session.setComposing(true)} onCompositionEnd={e=>{session.update({bodyText:e.currentTarget.value});session.setComposing(false);}} onChange={e=>session.update({bodyText:e.target.value})}/></label>
   <label>标签<input aria-label="批注标签" maxLength={1200} disabled={locked} placeholder="例如：假设，待推导" value={draft.tagText} onCompositionStart={()=>session.setComposing(true)} onCompositionEnd={e=>{session.update({tagText:e.currentTarget.value});session.setComposing(false);}} onChange={e=>session.update({tagText:e.target.value})}/></label>
   {importedDraft&&<small>来自PDF原批注。原作者字段为{importedDraft.author||'未标注'}（未核验）；这里只编辑本地评论和标签，不改写原PDF标记的样式或颜色。</small>}
   <small>逗号分隔；个人批注不代表来源已核验。草稿自动保留在本机，点击保存才提交批注。</small>
   {state.current&&<details open><summary>其他窗口的最新修订（只读）</summary><p>revision {state.current.revision}</p><textarea aria-label="其他批注修订" readOnly value={state.current.body_text}/></details>}
   {(state.status==='error'||state.status==='conflict'||state.status==='read_only')&&<details><summary>保留本地稿副本</summary><textarea aria-label="批注本地副本" readOnly value={JSON.stringify(draft,null,2)}/></details>}
   <div className="pb-annotation-actions"><button type="button" disabled={state.busy||state.composing||state.status==='read_only'} onClick={()=>void session.save()}>{state.busy?'正在保存…':draft.pendingRequest?'重试原批注请求':'保存批注'}</button><button type="button" disabled={locked||state.composing||session.leaving} onClick={()=>setConfirmDiscard({session,draft})}>放弃本地稿…</button></div>
   {discardConfirmed&&<div role="group" aria-label="确认放弃批注草稿"><p>只放弃这份未提交草稿，已存批注和原文保持。</p><button type="button" disabled={locked||state.composing||session.leaving} onClick={()=>void discard()}>确认放弃本地稿</button><button type="button" onClick={()=>setConfirmDiscard(null)}>继续编辑</button></div>}
  </section>}
  <div className="pb-annotation-filters"><label>论文<select aria-label="批注论文筛选" value={paper} onChange={e=>setPaper(e.target.value)}><option value="">所有论文</option>{papers.map(p=><option key={p.paperVersionId} value={p.paperVersionId}>{p.fileName}</option>)}</select></label><label>标签<select aria-label="批注标签筛选" value={tag} onChange={e=>setTag(e.target.value)}><option value="">所有标签</option>{tags.map(t=><option key={t}>{t}</option>)}</select></label></div>
  {!items.length&&<p>当前筛选下没有已保存批注。</p>}
  {items.map(entry=><article key={entry.id} data-annotation-id={entry.id}><header><strong>{kinds[entry.kind]} · 第 {entry.anchor.page_index+1} 页</strong><span className={'pb-annotation-color is-'+entry.color} aria-label={'颜色 '+entry.color}/></header><small>{papers.find(p=>p.paperVersionId===entry.anchor.paper_version_id)?.fileName??'原件暂不可用'} · {entry.pdf_origin?'来自PDF原批注':'个人理解'}</small>{entry.pdf_origin&&<small>原文件作者字段：{entry.pdf_origin.author||'未标注'}（未核验）。移入回收站只移除本地记录，原PDF内的标记仍保留。</small>}<blockquote>{entry.anchor.quote||'框选区域'}</blockquote>{entry.body_text&&<p className="pb-annotation-body">{entry.body_text}</p>}<div>{entry.tags.map(t=><button className="pb-annotation-tag" type="button" key={t} onClick={()=>setTag(t)}>{t}</button>)}</div><div className="pb-annotation-actions">{onCopyNote&&<button type="button" disabled={Boolean(draft)||state.busy||Boolean(copy?.busy)||session.leaving} title="个人理解复制到独立笔记，原文位置保留为待核验引用；后续各自编辑" onClick={()=>onCopyNote(entry)}>复制为来源笔记</button>}<SourceOpenButton identity={[entry.id,entry.revision,entry.anchor.paper_version_id,entry.anchor.asset_sha256].join('/')} scope={session} disabled={Boolean(draft)||state.busy||session.leaving} onOpen={()=>onOpen(entry)} label="查看原文"/><button type="button" disabled={Boolean(draft)||state.busy||session.leaving||state.status==='read_only'} onClick={()=>{setConfirmDiscard(null);session.edit(entry);}}>编辑批注</button><button type="button" disabled={Boolean(draft)||state.busy||session.leaving} onClick={()=>onRecycle(entry)}>移入回收站…</button></div></article>)}
 </section>;
}

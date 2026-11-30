import React,{useEffect,useRef,useState,useSyncExternalStore} from 'react';
import type {WebSelection} from '../../shared/web-selection-api';
import type {EvidenceRecord} from '../../shared/evidence-api';
import type {QuestionSource} from '../../shared/evidence-question-api';
import type {ManualAnswerAdoptResult} from '../../shared/manual-answer-api';
import type {EvidenceQuestionSession} from '../ai/EvidenceQuestionSession';
import './web-selection-return.css';
import type {NoteRecord} from '../../shared/workspace-api';
import {CandidatePlacementPanel} from './CandidatePlacementPanel';
type Saved=Extract<ManualAnswerAdoptResult,{status:'adopted'|'already_adopted'}>;
const sourceOf=(entry:EvidenceRecord):QuestionSource=>({evidenceId:entry.id,expectedEvidenceRevision:entry.revision,paperVersionId:entry.anchor.paper_version_id,assetSha256:entry.anchor.asset_sha256});
/** Uses the existing question/answer actor and recovery journal; this dialog owns no second note model. */
export function WebSelectionReturnDialog({capture,evidence,session,onDismiss,onSaved,notes=[],onPlaceCandidate}:{capture:WebSelection;evidence:readonly EvidenceRecord[];session:EvidenceQuestionSession;onDismiss:()=>void;onSaved:(result:Saved)=>Promise<void>;notes?:readonly NoteRecord[];onPlaceCandidate?:(sourceNoteId:string,targetNoteId:string,placementId:string)=>Promise<void>}){
 useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot);
 const[sourceId,setSourceId]=useState(''),[question,setQuestion]=useState(''),[title,setTitle]=useState((capture.title||'网页理解').slice(0,240)),[model,setModel]=useState(''),[working,setWorking]=useState(false),[notice,setNotice]=useState(''),[activeSource,setActiveSource]=useState<QuestionSource|null>(null),[composing,setComposing]=useState(false);
 const discardIntent=useRef<'edit'|'close'|null>(null),dialog=useRef<HTMLElement>(null),opener=useRef(document.activeElement);
 const [placementUnconfirmed,setPlacementUnconfirmed]=useState(false);
 const selected=evidence.find(entry=>entry.id===sourceId),entry=activeSource?session.answer?.entry(activeSource):null,busy=working||session.busy,locked=Boolean(activeSource)||busy,canUse=Boolean(session.manual&&session.answer);
 useEffect(()=>{const focused=dialog.current?.querySelector<HTMLSelectElement>('select');focused?.focus();return()=>{if(opener.current instanceof HTMLElement&&opener.current.isConnected)opener.current.focus();};},[]);
 useEffect(()=>{if(!discardIntent.current||busy||!activeSource||session.answer?.entry(activeSource).raw)return;const intent=discardIntent.current;discardIntent.current=null;setActiveSource(null);setNotice('已撤销本次未采用的预览，已保存笔记保持。');if(intent==='close')onDismiss();},[busy,entry?.raw,activeSource,session,onDismiss]);
 function close(){if(busy||composing){setNotice('请先完成当前操作或输入法组词。');return;}if(placementUnconfirmed){setNotice('目标笔记放置尚未确认。请在下方用同一请求重试，或明确保留目标草稿后结束放置。');return;}if(entry?.unconfirmed){setNotice('保存或打开回执尚未确认，请用原候选重试；原回答保留。');return;}if(activeSource&&entry?.raw&&!entry.saved){setNotice('回答草稿仍保留。请采用、返回修改或明确放弃本次带回。');return;}onDismiss();}
 async function prepare(){
  if(!selected||!question.trim()||!title.trim()||!canUse||busy||composing)return;
  const source=sourceOf(selected),old=session.answer!.entry(source);
  if(old.unconfirmed||old.raw&&!old.saved){setNotice('此摘录已有未完成的回答草稿；未覆盖它。请先在摘录侧栏完成原稿，或选择另一条摘录。');return;}
  if(!session.canPrepareQuestion()){setNotice('请先处理当前未确认的回答操作，本次网页选区保留。');return;}
  setWorking(true);setNotice('');
  try{
   session.update(source,question.trim());await session.manual!.prepare(source,question.trim());const prompt=session.manual!.entry(source).preview;
   if(!prompt){setNotice(session.manual!.entry(source).notice||'关联来源未确认，请保留网页选区后重试。');return;}
   session.answer!.update(source,{title:title.trim(),raw:capture.text});setActiveSource(source);
   await session.answer!.preview(source,prompt,question.trim(),{webSelectionId:capture.id,originModel:model.trim()||'unknown'});
  }catch{setNotice('回答预览尚未确认，当前选区与已有稿件保留，请重试。');}finally{setWorking(false);}
 }
 function discard(intent:'edit'|'close'){if(!activeSource||busy||composing||entry?.unconfirmed||entry?.saved)return;discardIntent.current=intent;session.answer?.discard(activeSource);}
 async function retryPreview(){if(!activeSource||busy)return;await session.answer?.preview(activeSource,session.manual?.entry(activeSource).preview??null,session.entry(activeSource).question,{webSelectionId:capture.id,originModel:model.trim()||'unknown'});}
 return <div className="pb-web-return-backdrop" data-native-overlay="true"><section ref={dialog} role="dialog" aria-modal="true" aria-label="从网页带回理解笔记" className="pb-web-return" onCompositionStart={()=>setComposing(true)} onCompositionEnd={()=>setComposing(false)} onKeyDown={event=>{
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}
  if(event.key==='Tab'){const controls=Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]')??[]).filter(el=>el.offsetParent!==null||el.getClientRects().length>0);const first=controls[0],last=controls.at(-1);if(first&&event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(last&&!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}
 }}>
  <header><div><h2>把网页选区带回笔记</h2><p>只带回你选中的文字，不读取其他回答，也不会发送问题。</p></div><button type="button" onClick={close} disabled={busy||composing} aria-label="关闭网页带回">×</button></header>
  <div className="pb-web-return-body"><div className="pb-web-return-origin"><strong>AI 候选 · 未核验</strong><span>网页选区 · {model.trim()||'模型未声明'}</span><code>{capture.url}</code></div>
  <label>关联哪段原文<select aria-label="关联原文摘录" value={sourceId} disabled={locked} onChange={event=>{const next=evidence.find(item=>item.id===event.target.value);setSourceId(event.target.value);setQuestion(next?session.entry(sourceOf(next)).question||'请结合这段原文解释所选回答，区分原文依据、推断和缺少的信息。':'');}}><option value="">请选择原文摘录…</option>{evidence.map(item=><option key={item.id} value={item.id}>第{item.anchor.page_index+1}页 · {item.anchor.quote?.slice(0,90)||'框选区域'} · {item.id.slice(-8)}</option>)}</select></label>
  {!evidence.length&&<p role="status">请先在论文原文中保存一条相关摘录，再带回网页回答。当前选区保留在这里。</p>}
  {selected&&<blockquote className="pb-web-return-excerpt">{selected.anchor.quote||'区域摘录，没有 OCR 文字'}<small>文件第 {selected.anchor.page_index+1} 页 · 这是问题所关联的原文，不表示回答已经被原文证实。</small></blockquote>}
  <div className="pb-web-return-fields"><label>笔记题名<input aria-label="带回笔记题名" maxLength={240} disabled={locked} value={title} onChange={event=>setTitle(event.target.value)}/></label><label>模型声明（可留空）<input aria-label="回答模型声明" maxLength={100} disabled={locked} placeholder="未声明，不会按网址猜测" value={model} onChange={event=>setModel(event.target.value)}/></label></div>
  <label>关联问题（记录在本地，不会发送）<textarea aria-label="带回关联问题" rows={2} maxLength={5000} disabled={locked} value={question} onChange={event=>setQuestion(event.target.value)}/></label>
  <details open><summary>仅包含本次选中文字</summary><pre className="pb-web-return-text">{capture.text}</pre></details>
  {entry?.candidate&&<section className="pb-web-return-confirm"><strong>已生成候选预览，尚未自动采用</strong><p>保存后生成可编辑的独立理解笔记，附带可回跳原文；原始回答与来源另行保留。</p><details><summary>查看本地关联的问题与范围</summary><pre className="pb-web-return-text">{entry.candidate.record.prompt_text}</pre></details></section>}
  {(notice||entry?.notice)&&<p role="status" className="pb-web-return-notice">{notice||entry?.notice}</p>}
  {session.recovery&&<p role="status">{session.recovery.getSnapshot().message}{session.recovery.getSnapshot().status==='error'&&<button type="button" disabled={busy} onClick={()=>void session.recovery?.retry()}>重试草稿写盘</button>}</p>}
  {!canUse&&<p role="alert">当前工作区尚未提供回答预览服务，原文与选区均保留。</p>}</div>
  {entry?.saved&&!entry.unconfirmed&&onPlaceCandidate&&<div className="pb-web-return-placement"><CandidatePlacementPanel sourceNoteId={entry.saved.noteId} notes={notes} onPlace={onPlaceCandidate} onPending={setWorking} onUnconfirmed={setPlacementUnconfirmed}/></div>}
  <footer>{!activeSource?<><button type="button" onClick={close} disabled={busy||composing}>取消带回</button><button type="button" className="is-primary" onClick={()=>void prepare()} disabled={!selected||!question.trim()||!title.trim()||!canUse||busy||composing}>预览带回</button></>:<>
   {!entry?.saved&&<button type="button" disabled={busy||composing||entry?.unconfirmed} onClick={()=>discard('edit')}>返回修改</button>}
   {!entry?.saved&&<button type="button" disabled={busy||composing||entry?.unconfirmed} onClick={()=>discard('close')}>放弃本次带回</button>}
   {!entry?.candidate&&!entry?.saved&&<button type="button" disabled={busy||composing} onClick={()=>void retryPreview()}>重试预览</button>}
   {entry?.candidate&&<button type="button" className="is-primary" disabled={busy||composing||Boolean(entry.saved&&!entry.unconfirmed)} onClick={()=>void session.answer?.adopt(activeSource,onSaved)}>{entry.unconfirmed?'重试确认保存':'保存为理解笔记'}</button>}
   {entry?.saved&&!entry.unconfirmed&&<button type="button" disabled={busy} onClick={close}>完成并返回阅读</button>}
  </>}</footer>
 </section></div>;
}

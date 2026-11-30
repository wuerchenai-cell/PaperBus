import {EvidenceOutlinePanel} from './EvidenceOutlinePanel';
import {outlineEligible,type EvidenceOutlineSession} from './EvidenceOutlineSession';
import{RegionPreview}from'./RegionPreview';
import {SourceOpenButton} from '../reading/SourceOpenButton';
import{EvidenceQuestionPanel}from'../ai/EvidenceQuestionPanel';
import{ManualAnswerRecoveryPanel}from'../ai/ManualAnswerRecoveryPanel';
import type{EvidenceQuestionSession}from'../ai/EvidenceQuestionSession';
import type{QuestionAdoptResult}from'../../shared/evidence-question-api';
import {useEffect,useState,useSyncExternalStore} from 'react';
import type {EvidenceRecord} from '../../shared/evidence-api';
import type {NoteRecord,PaperAsset} from '../../shared/workspace-api';
import type {EvidenceSession} from './EvidenceSession';
const noQuestionSubscription=()=>()=>{},noQuestionSnapshot=()=>0,noOutlineSnapshot=()=>null;
const pct=(v:number)=>Math.round(Math.max(0,Math.min(1,v))*100);
export function regionSummary(rects:readonly (readonly number[])[]|undefined):string|null {
 if(!rects?.length)return null;
 const left=Math.min(...rects.map(r=>r[0])),right=Math.max(...rects.map(r=>r[2])),top=Math.min(...rects.map(r=>r[1])),bottom=Math.max(...rects.map(r=>r[3]));
 if(![left,right,top,bottom].every(v=>Number.isFinite(v)))return null;
 return `区域 横向 ${pct(left)}%–${pct(right)}% · 纵向 ${pct(top)}%–${pct(bottom)}%`;
}
export function EvidenceShelf({onAnnotate,outline,onOutlinePrepare,onOutlineOpen,session,papers,onOpen,noteTargets=[],onInsert,onReferences,questionSession,onQuestionSaved,candidateNotes=[],onPlaceCandidate,onRecycle}:{onAnnotate?:(entry:EvidenceRecord)=>void;onRecycle?:(entry:EvidenceRecord)=>Promise<void>;outline?:EvidenceOutlineSession;onOutlinePrepare?:()=>Promise<boolean>;onOutlineOpen?:(note:NoteRecord)=>Promise<void>;candidateNotes?:readonly NoteRecord[];onPlaceCandidate?:(sourceId:string,targetId:string,placementId:string)=>Promise<void>;session:EvidenceSession;papers:readonly PaperAsset[];onOpen:(entry:EvidenceRecord)=>unknown|Promise<unknown>;noteTargets?:readonly{id:string;label:string}[];onInsert?:(viewId:string,entry:EvidenceRecord)=>void;onReferences?:(entry:EvidenceRecord)=>void;questionSession?:EvidenceQuestionSession;onQuestionSaved?:(r:Extract<QuestionAdoptResult,{status:'adopted'|'already_adopted'}>)=>Promise<void>}) {
 useSyncExternalStore(questionSession?.subscribe??noQuestionSubscription,questionSession?.getSnapshot??noQuestionSnapshot,questionSession?.getSnapshot??noQuestionSnapshot);
 const questionLocked=Boolean(questionSession&&(questionSession.busy||questionSession.leaving||!questionSession.prepareLeave()));
 const [outlineMode,setOutlineMode]=useState(false);
 const outlineState=useSyncExternalStore(outline?.subscribe??noQuestionSubscription,outline?.getSnapshot??noOutlineSnapshot,outline?.getSnapshot??noOutlineSnapshot);
 const outlineLocked=Boolean(outlineState&&(outlineState.pending||outlineState.unconfirmed||outlineState.leaving));
 const [target,setTarget]=useState('');const[questionId,setQuestionId]=useState('');
 const validTarget=noteTargets.some(t=>t.id===target)?target:'';
 const state=useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot);
 const focus=questionSession?.questionFocusRequest;
 useEffect(()=>{
  if(!focus||questionLocked&&!(focus.readingContinuation&&questionSession?.canRevealReadingQuestion(focus.source)))return;const source=focus.source;
  if(state.items.some(item=>item.id===source.evidenceId&&item.revision===source.expectedEvidenceRevision&&item.anchor.paper_version_id===source.paperVersionId&&item.anchor.asset_sha256===source.assetSha256))setQuestionId(source.evidenceId);
 },[focus?.epoch,questionLocked,state.items]);
 useEffect(()=>{void session.start();const off=window.paperbusWorkspace.onBeforeClose(()=>session.prepareClose());return()=>off();},[session]);
 return <section className="wb-evidence-shelf" aria-label="来源摘录"><div className="wb-panel-section-title">来源摘录 <span>{state.items.length} 条</span></div>
  <p className="wb-evidence-status" role="status" data-testid="evidence-status" data-state={state.status}>{state.status==='saving'?'正在保存摘录…':state.status==='ready'?'摘录已保存到本机':state.status==='loading'?'正在读取摘录…':state.message}</p>
  {(state.status==='error'||state.status==='conflict')&&<button className="wb-evidence-retry" onClick={()=>void session.retry().catch(()=>undefined)}>重试摘录保存</button>}
  {outline&&onOutlinePrepare&&onOutlineOpen&&<><button type="button" disabled={outlineLocked} onClick={()=>{if(outlineMode)outline.clear();setOutlineMode(!outlineMode);}}>{outlineMode?'结束整理':'整理为来源大纲'}</button>{outlineMode&&<EvidenceOutlinePanel session={outline} entries={state.items} papers={papers} prepare={onOutlinePrepare} onOpen={onOutlineOpen}/>}</>}
  {onInsert&&<div className="wb-citation-target"><label>插入到笔记视图<select aria-label="摘录目标笔记视图" value={validTarget} onChange={event=>setTarget(event.target.value)}><option value="">{noteTargets.length?'请选择具体视图':'请先放置一个笔记工具'}</option>{noteTargets.map(t=><option key={t.id} value={t.id}>{t.label}</option>)}</select></label><small>插入文字和来源引用；保存按钮提交笔记正文。</small></div>}
  {questionSession?.recovery&&<ManualAnswerRecoveryPanel session={questionSession} sourceAvailable={s=>state.items.some(e=>e.id===s.evidenceId&&e.revision===s.expectedEvidenceRevision&&e.anchor.paper_version_id===s.paperVersionId&&e.anchor.asset_sha256===s.assetSha256)} onRestore={async s=>{if(!state.items.some(e=>e.id===s.evidenceId&&e.revision===s.expectedEvidenceRevision&&e.anchor.paper_version_id===s.paperVersionId&&e.anchor.asset_sha256===s.assetSha256))return false;const restored=await questionSession.restoreAnswer(s);if(restored)setQuestionId(s.evidenceId);return restored;}}/>}
  {state.pending.map(p=><article className="wb-evidence-item is-pending" key={p.idempotencyKey}><small>尚未确认保存</small><blockquote>{p.anchor.quote||'区域摘录（无文字识别）'}</blockquote><span>原件第 {p.anchor.page_index+1} 页</span></article>)}
  {!state.items.length&&!state.pending.length&&state.status==='ready'&&<div className="wb-library-empty"><p>还没有摘录</p><small>在 PDF 里选中文字或框选区域，再点“摘录”。</small></div>}
  {state.items.map(entry=><article className="wb-evidence-item" key={entry.id} data-evidence-id={entry.id}>{outlineMode&&outline&&<label className="wb-evidence-outline-select"><input type="checkbox" aria-label={`${entry.id} 加入来源大纲`} checked={outlineState?.selected.some(e=>e.id===entry.id)??false} disabled={outlineLocked||!outlineEligible(entry)} onChange={()=>outline.toggle(entry)}/>加入来源大纲</label>}<small>{papers.find(p=>p.paperVersionId===entry.anchor.paper_version_id)?.fileName??'原件暂不可用'}</small><blockquote>{entry.anchor.quote||'区域摘录（无文字识别）'}</blockquote>{!entry.anchor.quote&&regionSummary(entry.anchor.rectangles as unknown as readonly (readonly number[])[])&&<small className="wb-evidence-region" data-testid={'region-summary-'+entry.id}>{regionSummary(entry.anchor.rectangles as unknown as readonly (readonly number[])[])}</small>}{!entry.anchor.quote&&<RegionPreview entry={entry} paper={papers.find(p=>p.paperVersionId===entry.anchor.paper_version_id)??null}/>}<span>文件第 {entry.anchor.page_index+1} 页{entry.anchor.page_label!==null?` · 页码标签 ${entry.anchor.page_label}`:''}</span><div className="wb-evidence-actions">{onAnnotate&&<button type="button" disabled={questionLocked||outlineLocked} onClick={()=>onAnnotate(entry)}>批注…</button>}{onRecycle&&<button type="button" aria-label={`${entry.id} 移入回收站`} disabled={questionLocked||outlineLocked} onClick={()=>void onRecycle(entry)}>移入回收站…</button>}<SourceOpenButton identity={[entry.id,entry.revision,entry.anchor.paper_version_id,entry.anchor.asset_sha256].join('/')} scope={session} onOpen={()=>onOpen(entry)} label="查看来源 ↗" ariaLabel={`${entry.id} 查看来源`}/>{onInsert&&<button aria-label={`${entry.id} 插入笔记`} disabled={!validTarget} onClick={()=>onInsert(validTarget,entry)}>插入笔记</button>}{onReferences&&<button aria-label={`${entry.id} 查看引用位置`} onClick={()=>onReferences(entry)}>引用位置</button>}{questionSession&&onQuestionSaved&&<button aria-label={`${entry.id} 围绕摘录提问`} disabled={questionLocked} onClick={()=>{if(!questionSession.busy&&!questionSession.leaving&&questionSession.prepareLeave())setQuestionId(entry.id);}}>围绕摘录提问</button>}</div>{questionId===entry.id&&questionSession&&onQuestionSaved&&<EvidenceQuestionPanel candidateNotes={candidateNotes} onPlaceCandidate={onPlaceCandidate} entry={entry} fileName={papers.find(p=>p.paperVersionId===entry.anchor.paper_version_id)?.fileName??'来源原件'} session={questionSession} onSaved={onQuestionSaved} onOpen={()=>onOpen(entry)} onDismiss={()=>{if(questionSession.canDismissReadingQuestion())setQuestionId('');}}/>}</article>)}
 </section>;
}

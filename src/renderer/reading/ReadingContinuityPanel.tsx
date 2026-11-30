import {useReadingAction} from './useReadingAction';
import {useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react';
import {ReadingQuestionReview} from './ReadingQuestionReview';
import type {ReadingQuestionMemory} from '../ai/EvidenceQuestionSession';
import type {PaperAsset,NoteRecord} from '../../shared/workspace-api';
import type {EvidenceRecord} from '../../shared/evidence-api';
import type {QuestionSource} from '../../shared/evidence-question-api';
import {checkpointForPaper,readingQuestionKey,type ReadingCheckpoint,type ReadingQuestionMark,type ReadingQuestionDisposition} from '../../shared/reading-continuity';
import type {EvidenceQuestionSession} from '../ai/EvidenceQuestionSession';
import {sourceAnchorForView} from '../evidence/source-view';

export interface ReadingContinuityControls{
 checkpoint:ReadingCheckpoint|null;checkpoints?:readonly ReadingCheckpoint[];marks:readonly ReadingQuestionMark[];
 evidence:readonly EvidenceRecord[];questions:EvidenceQuestionSession;
 pending:boolean;message:string;
 onResume:(checkpoint:ReadingCheckpoint)=>Promise<boolean>;
 onSource:(source:QuestionSource)=>Promise<boolean>;
 onContinue:(source:QuestionSource)=>Promise<boolean>;
 onMark:(source:QuestionSource,value:ReadingQuestionDisposition)=>Promise<boolean>;
 onOpenNote:(note:NoteRecord)=>Promise<boolean>;onRetry:()=>Promise<boolean>;
}
export function ReadingContinuityPanel({mode,controls,papers,paperId,notes,onDone,onStartOriginal,onBusy}:{mode:'continue'|'questions';controls:ReadingContinuityControls;papers:readonly PaperAsset[];paperId:string;notes:readonly NoteRecord[];onDone:()=>void;onStartOriginal:()=>Promise<unknown>;onBusy?:(busy:boolean)=>void}){
 useSyncExternalStore(controls.questions.subscribe,controls.questions.getSnapshot,controls.questions.getSnapshot);
 const[filter,setFilter]=useState<'all'|ReadingQuestionDisposition>('all');
 const[reviewQueue,setReviewQueue]=useState<readonly ReadingQuestionMemory[]|null>(null),[childBusy,setChildBusy]=useState(false);
 const paper=papers.find(p=>p.paperVersionId===paperId),identity=JSON.stringify([mode,paperId,paper?.sha256]);
 const action=useReadingAction(identity,controls.questions),busy=action.busy||childBusy,message=action.message;
 const busyNotice=useRef(onBusy);busyNotice.current=onBusy;
 useLayoutEffect(()=>{busyNotice.current?.(busy);},[busy]);
 useLayoutEffect(()=>()=>{busyNotice.current?.(false);},[]);
 useEffect(()=>{setReviewQueue(null);setChildBusy(false);},[identity]);
 const checkpoint=paper?checkpointForPaper(controls.checkpoints,controls.checkpoint,paper.paperVersionId,paper.sha256):null;
 const lastPaper=paper;
 function run(work:()=>Promise<unknown>,close=false){return action.run(work,{failure:'操作尚未确认，原问题与位置保持，请核对来源及保存状态后重试。',...(close?{onSuccess:onDone}:{})});}
 const marks=new Map(controls.marks.map(mark=>[readingQuestionKey(mark.source),mark.disposition]));
 const questions=controls.questions.readingQuestions().filter(row=>row.source.paperVersionId===paperId);
 const visible=questions.filter(row=>filter==='all'||(marks.get(readingQuestionKey(row.source))??'open')===filter);
 const notesForPaper=notes.filter(note=>note.paper_version_id===paperId&&note.lifecycle==='active');
 return <section className="pb-reading-continuity" aria-label={mode==='continue'?'继续阅读':'本篇疑问'}>
  {mode==='continue'?<>
   <h3>从上次停下的地方继续</h3>
   {checkpoint?<article className="pb-reading-last"><strong>{lastPaper?.fileName??'上次原文暂不可用'}</strong><p>第 {checkpoint.pageIndex+1} / {lastPaper?.pageCount??'?'} 页 · {Math.round(checkpoint.pdfScale*100)}%</p><small>阅读目的：{{overview:'先抓主线',method:'看懂方法',evidence:'核对证据'}[checkpoint.goal]} · {new Date(checkpoint.at).toLocaleString()}</small><button type="button" disabled={busy||!lastPaper||lastPaper.sha256!==checkpoint.assetSha256||checkpoint.pageIndex>=lastPaper.pageCount} onClick={()=>void run(()=>controls.onResume(checkpoint),true)}>继续上次原文</button>{(!lastPaper||lastPaper.sha256!==checkpoint.assetSha256)&&<p>上次原件暂不可用或版本已变化，阅读位置保留；请先核对资料库或回收站。</p>}</article>:<p>还没有记录原文位置。打开原文后，软件会记住最近主动阅读的位置；已有的各个窗口仍分别保存。</p>}
   {paper&&<button type="button" disabled={busy} onClick={()=>void run(onStartOriginal,true)}>打开本篇原文</button>}
   <p>本篇保留 {questions.length} 处疑问，{notesForPaper.length} 篇关联笔记。切到“本篇疑问”可以接着处理。</p>
   <small>页码表示阅读位置；是否理解由你自评，不根据翻页自动判断。</small>
  </>:<>
   {reviewQueue?<ReadingQuestionReview queue={reviewQueue} liveQuestions={questions} evidence={controls.evidence} paper={paper} notes={notes} locked={busy||controls.pending} onMark={controls.onMark} onSource={controls.onSource} onNote={controls.onOpenNote} onNavigated={onDone} onBusy={setChildBusy} onExit={()=>setReviewQueue(null)}/>:<>
   <h3>这篇还有哪些地方需要核对</h3>
   <button type="button" disabled={busy||controls.pending||!visible.length} onClick={()=>setReviewQueue(structuredClone(visible))}>逐题自测（当前筛选）</button>
   <div className="pb-reading-question-filters" role="group" aria-label="筛选阅读疑问">{([['all','全部'],['open','待核对'],['deferred','暂放'],['understood','自评已理解']]as const).map(([value,label])=><button type="button" key={value} aria-pressed={filter===value} onClick={()=>setFilter(value)}>{label}</button>)}</div>
   {!visible.length&&<p>{questions.length?'当前筛选下没有疑问，可切换“全部”。':'本篇还没有保留的摘录问题。阅读原文时选中文字或区域，记下具体困惑即可。'}</p>}
   {visible.map(row=>{const evidence=controls.evidence.find(e=>e.id===row.source.evidenceId&&e.revision===row.source.expectedEvidenceRevision&&e.lifecycle==='active'&&e.anchor.paper_version_id===row.source.paperVersionId&&e.anchor.asset_sha256===row.source.assetSha256),available=Boolean(evidence&&paper&&sourceAnchorForView(evidence.anchor,paper,evidence.anchor.page_index)),label=row.phase==='adopted'?'已有解释笔记，待核对':row.phase==='pending'?'保存回执待确认':row.phase==='preview'?'已有解释候选':row.hasAnswer?'本地回答草稿':'待回答';return <article key={readingQuestionKey(row.source)} className="pb-reading-question"><p>{row.question}</p><small>{evidence?'第 '+(evidence.anchor.page_index+1)+' 页':'来源暂不可用'} · {label}</small>{!available&&<p>来源暂不可用或已变化，问题和原答保持，不会跳到另一篇。</p>}<div className="pb-reading-question-actions"><button type="button" disabled={busy||!available} onClick={()=>void run(()=>controls.onSource(row.source),true)}>回到这条原文</button><button type="button" disabled={busy||!available||controls.questions.busy||controls.questions.leaving} onClick={()=>void run(()=>controls.onContinue(row.source),true)}>{row.requiresRestore?'恢复并继续提问':'继续原提问'}</button><label>阅读自评<select aria-label="这处内容的阅读自评" disabled={busy||controls.pending||!available} value={marks.get(readingQuestionKey(row.source))??'open'} onChange={event=>void run(()=>controls.onMark(row.source,event.target.value as ReadingQuestionDisposition))}><option value="open">待核对</option><option value="deferred">暂放</option><option value="understood">自评已理解</option></select></label></div></article>;})}
   <small>自评不会修改来源核验、AI候选属性或原始回答；随时可以改回待核对。</small>
   {notesForPaper.length>0&&<details className="pb-reading-related-notes"><summary>关联的阅读笔记（{notesForPaper.length}）</summary>{notesForPaper.map(note=><button type="button" disabled={busy} key={note.id} onClick={()=>void run(()=>controls.onOpenNote(note),true)}>{note.title}</button>)}</details>}
   </>}
  </>}
  {controls.pending&&<p role="status">阅读现场待确认保存；请保留当前窗口。</p>}
  {controls.message&&<p role="status">{controls.message}</p>}
  {/尚未|失败|未确认|冲突|改变/.test(controls.message)&&<button type="button" disabled={busy} onClick={()=>void run(controls.onRetry)}>重试保存阅读现场</button>}
  {message&&<p role="alert">{message}</p>}
 </section>;
}

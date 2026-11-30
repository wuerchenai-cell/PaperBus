import {useReadingAction} from './useReadingAction';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { EvidenceRecord } from '../../shared/evidence-api';
import type { QuestionSource } from '../../shared/evidence-question-api';
import { readingQuestionKey, type ReadingQuestionDisposition } from '../../shared/reading-continuity';
import type { NoteRecord, PaperAsset } from '../../shared/workspace-api';
import type { ReadingQuestionMemory } from '../ai/EvidenceQuestionSession';
import { sourceAnchorForView } from '../evidence/source-view';

interface Props {
  queue: readonly ReadingQuestionMemory[];
  liveQuestions: readonly ReadingQuestionMemory[];
  evidence: readonly EvidenceRecord[];
  paper: PaperAsset | undefined;
  notes: readonly NoteRecord[];
  locked: boolean;
  onMark(source: QuestionSource, disposition: ReadingQuestionDisposition): Promise<boolean>;
  onSource(source: QuestionSource): Promise<unknown>;
  onNote(note: NoteRecord): Promise<unknown>;
  onBusy(busy: boolean): void;
  onExit(): void;
  onNavigated?(): void;
}

/** A read-only practice projection of existing source-bound questions. Personal
 * assessment uses the original CAS path and never changes evidence provenance. */
export function ReadingQuestionReview(props: Props) {
  const [index, setIndex] = useState(0);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const assessmentOwner = JSON.stringify([props.paper?.paperVersionId, props.paper?.sha256,
    props.queue.map(item => [readingQuestionKey(item.source), item.question])]);
  const [assessment, setAssessment] = useState<{owner: string; keys: ReadonlySet<string>}>(
    {owner: assessmentOwner, keys: new Set()});
  const assessed = assessment.owner === assessmentOwner ? assessment.keys : new Set<string>();
  const heading = useRef<HTMLHeadingElement>(null);
  const row = props.queue[index];
  const key = row ? readingQuestionKey(row.source) : '';
  const live = props.liveQuestions.find(item => readingQuestionKey(item.source) === key);
  const evidence = row && props.evidence.find(item =>
    item.id === row.source.evidenceId && item.revision === row.source.expectedEvidenceRevision &&
    item.lifecycle === 'active' && item.anchor.paper_version_id === row.source.paperVersionId &&
    item.anchor.asset_sha256 === row.source.assetSha256);
  const available = Boolean(row && live?.question === row.question && evidence && props.paper &&
    sourceAnchorForView(evidence.anchor, props.paper, evidence.anchor.page_index));
  const revealIdentity = available ? JSON.stringify([key, row.question, evidence?.anchor.quote]) : '';
  const revealed = available && revealedKey === revealIdentity;
  const note = available && live?.noteId
    ? props.notes.find(item => item.id === live.noteId && item.lifecycle === 'active' &&
      item.paper_version_id === row.source.paperVersionId)
    : undefined;
  const action=useReadingAction(JSON.stringify([props.paper?.paperVersionId,props.paper?.sha256,index,props.queue.map(item=>[readingQuestionKey(item.source),item.question]),revealIdentity]));
  const blocked=action.busy||props.locked,message=action.message,saving=action.busy;
  const busyNotice=useRef(props.onBusy);busyNotice.current=props.onBusy;
  useLayoutEffect(()=>{busyNotice.current(action.busy);},[action.busy]);
  useLayoutEffect(()=>()=>{busyNotice.current(false);},[]);

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [index]);
  useEffect(() => { setRevealedKey(null); }, [revealIdentity]);

  function move(next: number) {
    if (action.isRunning() || blocked || next < 0 || next >= props.queue.length) return;
    setRevealedKey(null);
    action.clear();
    setIndex(next);
  }

  function mark(disposition: ReadingQuestionDisposition) {
    if (!row || !available || !revealed || blocked || action.isRunning()) return;
    return action.run(()=>props.onMark(row.source,disposition),{
      failure:'自评保存未确认，当前题目保留。请核对保存状态后重试。',
      success:'本题自评已保存；可以继续核对，或手动进入下一题。',
      onSuccess:()=>setAssessment(previous=>({owner:assessmentOwner,keys:new Set([
        ...(previous.owner===assessmentOwner?previous.keys:[]),key])})),
    });
  }
  function navigate(work:()=>Promise<unknown>){
    if(blocked||action.isRunning())return;
    return action.run(work,{failure:'阅读跳转未确认，当前题目与原文保留。请核对来源及保存状态后重试。',onSuccess:props.onNavigated});
  }

  return <section className="pb-reading-review" role="region" aria-label="逐题自测"
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode===229 || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (!blocked && !action.isRunning()) props.onExit();
    }}>
    <div className="pb-reading-review-heading">
      <span>第 {row ? index + 1 : 0} / {props.queue.length} 题</span>
      <button type="button" disabled={blocked} onClick={props.onExit}>返回疑问列表</button>
    </div>
    {row ? <>
      <h3 ref={heading} tabIndex={-1}>{row.question}</h3>
      <p>先用自己的话解释：为什么成立，依赖什么条件，原文用什么证据支持？再展开原文核对。</p>
      {!available && <p role="status">题目或来源暂不可用、已变化。问题保留，请返回列表核对，避免跳到另一篇或误用旧引文。</p>}
      {!revealed && <button type="button" disabled={blocked || !available}
        onClick={() => setRevealedKey(revealIdentity)}>展开原文核对</button>}
      {revealed && <div className="pb-reading-review-source">
        <small>本篇原文 · 文件第 {evidence!.anchor.page_index + 1} 页</small>
        {evidence!.anchor.quote
          ? <blockquote>{evidence!.anchor.quote}</blockquote>
          : <p>这是区域摘录；请打开原图，核对图中对象、条件和自己的解释。</p>}
        {note && <button type="button" disabled={blocked} onClick={() => void navigate(()=>props.onNote(note))}>打开已保存的解释笔记</button>}
        {live?.hasAnswer && !note && <small>已有回答草稿或解释候选，可返回疑问列表继续处理；未在这里当作标准答案。</small>}
        <button type="button" disabled={blocked} onClick={() => setRevealedKey(null)}>收起原文</button>
      </div>}
      <button type="button" disabled={blocked || !available} onClick={() => void navigate(()=>props.onSource(row.source))}>回原文核对</button>
      <div className="pb-reading-review-assessment" role="group" aria-label="本题自评">
        <button type="button" disabled={blocked || !revealed} onClick={() => void mark('open')}>仍需核对</button>
        <button type="button" disabled={blocked || !revealed} onClick={() => void mark('deferred')}>暂放</button>
        <button type="button" disabled={blocked || !revealed} onClick={() => void mark('understood')}>自评已理解</button>
      </div>
      <small>自评不改变来源核验，也不会把外部候选升级为已核验。本轮明确保存自评 {assessed.size} / {props.queue.length} 题。</small>
      <nav aria-label="自测题目导航">
        <button type="button" disabled={blocked || index === 0} onClick={() => move(index - 1)}>上一题</button>
        <button type="button" disabled={blocked || index + 1 >= props.queue.length} onClick={() => move(index + 1)}>下一题</button>
      </nav>
    </> : <p>当前筛选没有可自测的问题，返回列表后可选择其它筛选。</p>}
    {saving && <p role="status">正在保存本题自评，请保留当前题目。</p>}
    {message && <p role={message.includes('未确认') ? 'alert' : 'status'}>{message}</p>}
  </section>;
}

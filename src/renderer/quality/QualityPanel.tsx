/** A21 资料质量侧栏面板：覆盖状态六义、附录三态、修订历史与显式回退。
 * 状态只由用户选择；未记录=资料未检查，绝不自动降级；未 OCR 不声称已识别。 */
import{useEffect,useId}from'react';
import{useSyncExternalStore}from'react';
import type{PaperAsset}from'../../shared/workspace-api';
import type{TextCoverage,AppendixState}from'../../shared/document-quality-api';
import{TEXT_COVERAGE_LABEL,APPENDIX_STATE_LABEL}from'../../shared/document-quality-api';
import{QualitySession,type QualityDraft}from'./QualitySession';
import{researchRecoveryKey}from'../../shared/research-recovery-api';
import{useRecoveryDiscard}from'../recovery/useRecoveryDiscard';
import'./quality.css';
const TEXT_OPTIONS:TextCoverage[]=['not_checked','text_usable','scanned_no_text','partial_garble','extraction_failed'];
const APPENDIX_OPTIONS:AppendixState[]=['not_checked','provided_imported','not_provided'];
const KIND_LABEL:Record<string,string>={initial:'初始记录',user_edit:'人工修订',user_rollback:'人工回退'};
export function QualityPanel({paper,session}:{paper:PaperAsset|null;session:QualitySession}){
 const snapshot=useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot);
 const id=paper?.paperVersionId??'',prefix=useId(),candidates=session.recoveryCandidates(id);
 const discard=useRecoveryDiscard(session,id,candidates);
 useEffect(()=>{if(id)void session.activate(id);},[id,session]);
 const entry=session.entry(id);
 if(!paper)return null;
 const canEdit=Boolean(entry&&session.hasLoaded(id)&&!entry.readOnly&&entry.busy!=='loading'&&!session.recoveryBlocked(id)),recovery=session.recoverySnapshot();
 return<details className="wb-quality" data-testid={'quality-'+id}>
  <summary><span>资料质量</span><small>{entry?.record?'已提交 · r'+entry.record.revision:entry?.busy==='loading'?'读取中':session.hasLoaded(id)?'未记录 · 默认资料未检查':entry?'读取未确认':'准备读取'}</small></summary>
  <div className="wb-quality-body">
   <p className="wb-quality-source" title={paper.fileName}>原件：{paper.fileName} · 版本 {id}</p>
   <p className="wb-quality-hint" id={prefix+'hint'}>每篇论文独立记录。状态由你明确选择；“未提供附录”是你的显式判断，与“未检查”和“作者没有说明”不混同；未做 OCR 不会显示已识别。</p>
   {candidates.map(candidate=>{const key=researchRecoveryKey(candidate.record.identity),draft=candidate.record.draft as QualityDraft;return<section className="wb-quality-conflict wb-quality-recovery" data-testid="quality-recovery-candidate" key={key}>
    <strong>发现这篇论文的未提交质量输入</strong><p>原基准修订 {candidate.record.identity.baseRevision} · 恢复不会自动保存质量记录。</p>
    <p>文字覆盖：{TEXT_COVERAGE_LABEL[draft.textCoverage]} · 附录：{APPENDIX_STATE_LABEL[draft.appendixState]}</p>
    <details><summary>查看未提交内容</summary><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>说明：{draft.notes||'（空）'}<br/>原因：{draft.reason||'（空）'}</p></details>
    {candidate.record.pending&&<p>包含未确认的原请求，恢复后请先明确重试；不会自动提交。</p>}
    <div className="wb-quality-actions"><button disabled={!session.hasLoaded(id)||Boolean(entry?.busy)} onClick={()=>session.restoreRecovery(candidate)}>恢复这份质量输入</button><button onClick={()=>discard.begin(candidate)}>放弃这份质量恢复副本</button></div>
    {discard.confirmed(candidate)&&<div role="alertdialog" aria-label="放弃质量恢复副本"><p>只放弃这份未提交恢复副本，已保存质量记录、其他论文和原件保持。</p><div className="wb-quality-actions"><button onClick={discard.cancel}>取消，保留质量恢复副本</button><button onClick={()=>{if(discard.take(candidate))void session.discardRecovery(candidate);}}>确认放弃质量恢复副本</button></div></div>}
   </section>;})}
   {recovery&&<p className="wb-quality-hint" data-testid="quality-recovery-status">{recovery.message}</p>}
   {recovery&&['error','read_only','conflict'].includes(recovery.status)&&<div className="wb-quality-actions"><button onClick={()=>void session.retryRecovery()}>重试质量恢复副本操作</button></div>}
   {entry?.readOnly&&<p className="wb-quality-error" role="alert">{entry.message||'当前库只读，质量记录保持展示。'}</p>}
   <fieldset disabled={!canEdit||entry?.busy==='saving'||session.isUnconfirmed(id)} aria-label="质量状态编辑">
    <legend className="wb-quality-sr">覆盖与附录状态</legend>
    <div className="wb-quality-field">
     <span>文字覆盖</span>
     {TEXT_OPTIONS.map(option=><label key={option}><input type="radio" name={prefix+'text'} aria-label={'文字覆盖 '+TEXT_COVERAGE_LABEL[option]} checked={(entry?.draft.textCoverage??'not_checked')===option} onChange={()=>session.edit(id,{textCoverage:option})}/>{TEXT_COVERAGE_LABEL[option]}</label>)}
    </div>
    <div className="wb-quality-field">
     <span>附录状态</span>
     {APPENDIX_OPTIONS.map(option=><label key={option}><input type="radio" name={prefix+'appx'} aria-label={'附录 '+APPENDIX_STATE_LABEL[option]} checked={(entry?.draft.appendixState??'not_checked')===option} onChange={()=>session.edit(id,{appendixState:option})}/>{APPENDIX_STATE_LABEL[option]}</label>)}
    </div>
    <label className="wb-quality-notes">说明<textarea aria-label="质量说明" rows={2} maxLength={4000} value={entry?.draft.notes??''} onChange={e=>session.edit(id,{notes:e.target.value})} placeholder="可留空；例如：第 3 页为扫描页，正文文字可用"/></label>
    <label className="wb-quality-notes">本次修订原因（保存时记录）<input aria-label="修订原因" maxLength={2000} value={entry?.draft.reason??''} onChange={e=>session.edit(id,{reason:e.target.value})} placeholder="为什么改这个状态"/></label>
   </fieldset>
   <div className="wb-quality-actions">
    <button data-testid="quality-save" disabled={!canEdit||entry?.busy==='saving'} onClick={()=>void session.save(id)}>{session.isUnconfirmed(id)?'重试质量原请求':'保存质量记录'}</button>
    <button disabled={!entry||Boolean(entry.busy)||session.isUnconfirmed(id)} onClick={()=>void session.refresh(id)}>{entry?.busy==='loading'?'正在读取质量记录…':!session.hasLoaded(id)?'重试读取质量记录':'读取最新记录'}</button>
    <button disabled={!session.canDiscardLocal(id)} onClick={()=>session.discard(id)}>放弃未提交质量输入</button>
   </div>
   {entry?.conflict&&<section className="wb-quality-conflict" aria-label="最新已提交质量记录"><strong>另一窗口的最新记录 · r{entry.conflict.revision}</strong><p>文字覆盖：{TEXT_COVERAGE_LABEL[entry.conflict.textCoverage]} · 附录：{APPENDIX_STATE_LABEL[entry.conflict.appendixState]}</p><p>上方仍是您的本地选择。核对后可使用最新修订继续编辑；不会自动提交。</p><button onClick={()=>session.rebase(id)}>已核对，使用最新修订继续编辑</button></section>}
   {entry?.record&&entry.record.revisions.length>0&&<details className="wb-quality-history"><summary>修订历史（{entry.record.revisions.length} 条，全部保留）</summary><ol>{entry.record.revisions.map((r,i)=><li key={i} data-revision-index={i}><b>{KIND_LABEL[r.kind]??r.kind}</b> · {r.at}<br/>文字覆盖：{TEXT_COVERAGE_LABEL[r.text_coverage]} · 附录：{APPENDIX_STATE_LABEL[r.appendix_state]}{r.reason?` · 原因：${r.reason}`:''}<br/><button aria-label={'回退到第 '+(i+1)+' 条修订'} disabled={!canEdit||entry.busy==='saving'} onClick={()=>void session.rollback(id,i+1)}>回退到这条</button></li>)}</ol></details>}
   <p className="wb-quality-status" role="status">{entry?.busy==='saving'?'正在保存…':entry?.message??''}</p>
  </div>
 </details>;
}

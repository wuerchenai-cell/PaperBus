import{useSyncExternalStore}from'react';
import{researchRecoveryKey,type ResearchRecoveryEntry}from'../../shared/research-recovery-api';
import type{GoalsRecoveryController}from'./GoalsRecoveryController';
import type{ResearchGoalsSession}from'./ResearchGoalsSession';
import{useRecoveryDiscard}from'../recovery/useRecoveryDiscard';

const labels:Record<string,string>={title:'标题',description:'专题说明',coreQuestion:'核心问题',completionCriteria:'完成标准',comparisonFieldsText:'比较维度',purpose:'文献用途',relevance:'相关性',exclusionReason:'排除理由',membershipState:'筛选状态',goalStatus:'目标状态',dossierIds:'关联专题'};
const kinds:Record<string,string>={dossier:'专题',goal:'研究目标',membership:'逐篇筛选',comparison:'比较'};
export function GoalsRecovery({controller,session}:{controller:GoalsRecoveryController;session:ResearchGoalsSession}){
 const state=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
 const discard=useRecoveryDiscard(controller,session,state.candidates);
 const snapshot=session.getSnapshot();
 const context=(entry:ResearchRecoveryEntry)=>{const i=entry.record.identity,dossier=snapshot?.dossiers.find(d=>d.id===i.dossierId)?.title,goal=snapshot?.goals.find(g=>g.id===(i.goalId??(i.kind==='goal'?i.entityId:null)))?.title,paper=session.getPapers().find(p=>p.paperVersionId===i.paperVersionId)?.fileName;return[dossier,goal,paper].filter(Boolean).join(' / ')||'新建输入';};
 return<section className="rg-recovery" aria-label="研究输入恢复">
  <p role="status" data-testid="goals-recovery-status">{state.message}</p>
  {['error','read_only','conflict'].includes(state.status)&&<button className="rg-btn" type="button" data-testid="goals-recovery-retry" onClick={()=>void controller.retry()}>重试恢复副本操作</button>}
  {state.candidates.map(entry=>{const key=researchRecoveryKey(entry.record.identity);return<article className="rg-recovery-card" key={key} data-testid="goals-recovery-candidate">
   <h4>发现{kinds[entry.record.identity.kind]}的未提交恢复副本</h4>
   <p>{context(entry)} · 原基准修订 {entry.record.identity.baseRevision}</p>
   <p>{entry.record.pending?'包含尚未确认的提交，恢复后请先重试原请求。':'恢复后可继续编辑，正式内容不会自动提交。'}</p>
   <details><summary>查看输入内容</summary><dl>{Object.entries(entry.record.draft).map(([name,value])=><div key={name}><dt>{labels[name]??name}</dt><dd style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{Array.isArray(value)?value.map(id=>snapshot?.dossiers.find(d=>d.id===id)?.title??'不可用专题').join('、'):String(value)||'（空白，尚未填写）'}</dd></div>)}</dl></details>
   <div className="rg-modal-actions"><button className="rg-btn rg-btn-primary" type="button" data-testid="goals-recovery-restore" disabled={state.status==='saving'||session.getLoadStatus()!=='ready'} onClick={()=>controller.restore(entry)}>恢复这份输入</button><button className="rg-btn" type="button" data-testid="goals-recovery-discard" onClick={()=>discard.begin(entry)}>放弃这份恢复副本</button></div>
   {discard.confirmed(entry)&&<div role="alertdialog" aria-label="放弃研究恢复副本"><p>确认放弃这份恢复副本？已保存的研究内容和原始资料保持。</p><button className="rg-btn" type="button" onClick={discard.cancel}>取消，保留恢复副本</button><button className="rg-btn rg-btn-danger" type="button" data-testid="goals-recovery-discard-confirm" onClick={()=>{if(discard.take(entry))void controller.discard(entry);}}>确认放弃恢复副本</button></div>}
  </article>;})}
  {!state.ready&&state.candidates.length>0&&<button className="rg-btn" type="button" data-testid="goals-recovery-keep" onClick={()=>controller.keepRemaining()}>保留其余副本，先使用当前输入</button>}
 </section>;
}

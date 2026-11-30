import {useEffect,useId,useState,useSyncExternalStore} from 'react';
import type {ReferenceResource,ReferenceSource,ResourceUse} from '../../shared/resource-reference-api';
import type {ResourceLifecycleBlocker} from '../../shared/resource-lifecycle-api';
import {ResourceLifecycleSession} from './ResourceLifecycleSession';
import './ResourceLifecycleControls.css';

type RefreshStatus='refreshing'|'ready'|'failed';
type RefreshRecord={status:RefreshStatus;settled:Promise<void>};
// The workbench owns the session across panel collapse and remount. Keep refresh
// ownership with that session too, so replaying a saved receipt never resubmits it
// or refreshes twice during StrictMode effect replay or panel remount.
const refreshes=new WeakMap<ResourceLifecycleSession,Map<string,RefreshRecord>>();
const sourceNames:Record<ReferenceSource,string>={deletion_recovery:'回收与窗口恢复记录',workbench_ui:'工作界面与Agent输入',canonical:'规范资料',canvas:'工作区视图',note_drafts:'笔记草稿',research_drafts:'研究恢复草稿',parse_drafts:'解析与复核恢复稿',ai_reading:'外部阅读任务',ai_question:'外部提问任务',ai_map:'外部证据图任务',proposal_journal:'提案任务与冻结来源',experiment_journal:'实验任务与回收结果'};
const categoryNames:Record<ResourceUse['category'],string>={canonical:'规范资料',view:'工作区视图',draft:'编辑草稿',recovery:'恢复记录',external_task:'外部任务'};
const title=(resource:ReferenceResource)=>resource.title.trim()||'未命名资料';
const targetName=(target:string)=>target==='deleted'?'回收':target==='archived'?'还原为归档':'还原为活动';
function blockerText(blocker:ResourceLifecycleBlocker):string {
 switch(blocker.code){
  case 'RESOURCE_REFERENCED':return '仍有当前使用位置，请先处理相应资料、视图或草稿。';
  case 'RESOURCE_COVERAGE_INCOMPLETE':return '检查范围不完整，暂时不能确认操作。';
  case 'RESOURCE_DEPENDENCY_UNAVAILABLE':return '依赖资料尚未还原，请先还原所依赖的资料。';
  case 'RESOURCE_LIFECYCLE_UNSUPPORTED':return '此类工作区记录暂不支持从这里回收或还原。';
  case 'RESOURCE_TRANSITION_INVALID':return '资料状态已不适合这次操作，请刷新后重新检查。';
  case 'RESOURCE_REVISION_LIMIT':return '资料修订已达到上限，暂时不能保存这次操作。';
  case 'RESOURCE_BATCH_LIMIT':return '这个包涉及的独占资料超过单次原子回收上限。尚未删除任何资料，请先分别整理较小范围。';
  default:return '当前检查未允许操作，请保留资料并重新检查。';
 }
}
function Use({use}:{use:ResourceUse}) {
 return <><strong>{use.ownerTitle.trim()||'未命名使用位置'}</strong><span>{categoryNames[use.category]}{use.frozen?' · 冻结来源':''}</span></>;
}

export interface ResourceLifecycleControlsProps {
 resource:ReferenceResource;
 session:ResourceLifecycleSession;
 onApplied?:()=>void|Promise<void>;
}
export function ResourceLifecycleControls({resource,session,onApplied}:ResourceLifecycleControlsProps) {
 const state=useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot);
 const heading=useId();
 const [refreshAttempt,setRefreshAttempt]=useState(0);
 const [refresh,setRefresh]=useState<{session:ResourceLifecycleSession;key:string;status:RefreshStatus}|null>(null);
 const result=state.phase==='done'?state.result:null;
 const receiptKey=result?JSON.stringify([result.receipt.idempotency_key,result.receipt.commit_id]):'';
 useEffect(()=>{
  if(!result||!onApplied)return;
  let records=refreshes.get(session);
  if(!records){records=new Map();refreshes.set(session,records);}
  let record=records.get(receiptKey);
  if(!record){
   const created:RefreshRecord={status:'refreshing',settled:Promise.resolve()};
   records.set(receiptKey,created);
   created.settled=Promise.resolve().then(()=>onApplied()).then(()=>{created.status='ready';},()=>{created.status='failed';});
   record=created;
  }
  let current=true;
  setRefresh({session,key:receiptKey,status:record.status});
  const tracked=record;
  void tracked.settled.then(()=>{if(current)setRefresh({session,key:receiptKey,status:tracked.status});});
  return ()=>{current=false;};
 },[session,result,receiptKey,onApplied,refreshAttempt]);

 function retryRefresh() {
  const records=refreshes.get(session);
  if(!result||!onApplied||!records||session.leaving||records.get(receiptKey)?.status!=='failed')return;
  records.delete(receiptKey);
  setRefresh({session,key:receiptKey,status:'refreshing'});
  setRefreshAttempt(attempt=>attempt+1);
 }

 const preview=state.phase==='preview'&&state.preview?.resource.id===resource.id?state.preview:null;
 const busy=state.phase==='previewing'||state.phase==='preparing'||state.phase==='submitting';
 const unresolved=state.phase==='submitting'||state.phase==='uncertain';
 const locked=busy||unresolved||session.leaving;
 const pendingResource=state.preview?.resource.id===state.pending?.resourceId?state.preview?.resource:resource.id===state.pending?.resourceId?resource:null;
 const pendingTitle=pendingResource?title(pendingResource):'先前选中的资料';
 const canPrepare=session.canPrepareCurrent(),canConfirm=Boolean(preview&&session.canConfirm()&&!locked);
 const refreshStatus=result?(refresh?.session===session&&refresh.key===receiptKey?refresh.status:refreshes.get(session)?.get(receiptKey)?.status??(onApplied?'refreshing':'ready')):null;
 const completedTarget=result?.resource.lifecycle;
 const success=completedTarget==='deleted'?'资料已回收。':completedTarget==='archived'?'资料已还原为归档。':'资料已还原为活动。';
 const offerActions=!preview&&!unresolved&&!result;

 return <section className="pb-resource-lifecycle" aria-label="资料回收与还原" aria-labelledby={heading}>
  <h4 id={heading}>资料回收与还原</h4>
  <p className="pb-resource-lifecycle-caption">原件字节和历史保留。本次影响范围在确认前列出，范围外的共享资料与笔记保持。</p>
  {offerActions&&<div className="pb-resource-lifecycle-actions">
   {resource.lifecycle==='deleted'?<>
    <button type="button" disabled={locked} onClick={()=>void session.preview(resource.id,'active')}>还原为活动</button>
    <button type="button" disabled={locked} onClick={()=>void session.preview(resource.id,'archived')}>还原为归档</button>
   </>:<button type="button" disabled={locked} onClick={()=>void session.preview(resource.id,'deleted')}>检查回收条件</button>}
  </div>}
  {state.phase==='previewing'&&<p role="status">正在检查操作条件和当前使用位置…</p>}
  {state.phase==='preparing'&&<p role="status">正在保存并关闭本次范围内的窗口；保存失败会保留资料，影响范围变化时会重新请你确认。</p>}
  {preview&&<div className="pb-resource-lifecycle-preview">
   {state.message&&<p role="status">{state.message}</p>}
   <p className="pb-resource-lifecycle-intent">将{targetName(preview.targetLifecycle)}“<strong>{title(preview.resource)}</strong>”。</p>
   <div className="pb-resource-lifecycle-coverage" aria-label="回收还原检查范围">
    <details open={!preview.complete}><summary>{preview.complete?'检查范围与时间':'检查不完整 · 查看原因'}</summary>
    <p className={!preview.complete?'pb-resource-lifecycle-warning':'pb-resource-lifecycle-caption'}>{preview.complete?'已检查当前规范资料与工作记录。':'检查不完整，不能确认这次操作。'}</p>
    <p>{preview.scopeNote}</p>
    <ul>{preview.coverage.map((entry,index)=><li key={entry.source+'-'+index}>
     <span>{sourceNames[entry.source]} · {entry.status==='checked'?'已检查':entry.status==='missing'?'未发现记录':'检查不完整'}</span>
     {entry.reason&&<p>{entry.reason}</p>}
    </li>)}</ul></details>
   </div>
   {preview.blockers.length>0&&<section className="pb-resource-lifecycle-blockers" aria-label="阻止操作的原因">
    <h5>{canPrepare?'将先保存并关闭这些窗口':'当前不能'+targetName(preview.targetLifecycle)}</h5>
    <ul>{preview.blockers.map((blocker,index)=><li key={blocker.code+'-'+index}>
     <p>{canPrepare?'窗口保存确认后才会继续；无法保存时资料保持。':blockerText(blocker)}</p>{blocker.use&&<Use use={blocker.use}/>}
    </li>)}</ul>
   </section>}
   {preview.retainedUses.length>0&&<section className="pb-resource-lifecycle-retained" aria-label="保留的来源记录">
    <h5>保留的来源记录</h5>
    <ul>{preview.retainedUses.map((use,index)=><li key={use.category+'-'+index}><Use use={use}/></li>)}</ul>
    <p>冻结来源与历史记录继续保留；资料回收后，相关外部结果暂不可采用，需先还原资料。</p>
   </section>}
   <p className="pb-resource-lifecycle-caption">确认将按上方范围改变资料状态，原文件和历史保留。{preview.targetLifecycle==='deleted'?'之后可在回收区明确还原。':'其他资料和独立视图保持原样。'}</p>
   {Boolean(preview.relatedResources?.length)&&<section><h5>一并{preview.targetLifecycle==='deleted'?'移入回收站':'还原'}（{preview.relatedResources!.length}项）</h5><ul>{preview.relatedResources!.map(r=><li key={r.id}>{r.title}</li>)}</ul></section>}{Boolean(preview.retainedResources?.length)&&<details><summary>保持现状的共享资料、已修改笔记或使用中资料（{preview.retainedResources!.length}项）</summary><ul>{preview.retainedResources!.map(r=><li key={r.id}>{r.title}</li>)}</ul></details>}<div className="pb-resource-lifecycle-actions">
    <button type="button" className="pb-resource-lifecycle-primary" disabled={!canConfirm} onClick={()=>void session.confirm()}>{canPrepare?'保存相关窗口并回收资料':'确认'+targetName(preview.targetLifecycle)+(preview.targetLifecycle==='deleted'?'资料':'')}</button>
    <button type="button" disabled={locked} onClick={()=>session.reset()}>取消本次操作</button>
   </div>
  </div>}
  {state.phase==='submitting'&&<div className="pb-resource-lifecycle-pending">
   <p role="status">正在提交“{pendingTitle}”的操作，请等待确认。</p>
   <p className="pb-resource-lifecycle-caption">请求保持不变，暂时不能检查或确认其他资料。</p>
  </div>}
  {state.phase==='uncertain'&&<div className="pb-resource-lifecycle-pending">
   <p className="pb-resource-lifecycle-warning" role="alert">{state.message||'尚未确认保存结果，请保留原请求后重试。'}</p>
   <p>待确认资料：<strong>{pendingTitle}</strong></p>
   <p className="pb-resource-lifecycle-caption">只会重试先前确认的操作；不会为当前选择生成新的请求。</p>
   <button type="button" className="pb-resource-lifecycle-primary" disabled={session.leaving||!state.pending} onClick={()=>void session.retry()}>重试原请求</button>
  </div>}
  {(state.phase==='conflict'||state.phase==='error')&&<p role="alert" className="pb-resource-lifecycle-error">{state.message||'操作未完成，请重新检查资料和使用位置。'}</p>}
  {result&&<div className="pb-resource-lifecycle-done">
   <p role="status" className="pb-resource-lifecycle-success">{success}{refreshStatus==='refreshing'?'保存已完成，正在刷新资料…':''}</p>
   {refreshStatus==='failed'&&<>
    <p role="alert" className="pb-resource-lifecycle-error">保存成功，但列表刷新失败。</p>
    {onApplied&&<button type="button" disabled={session.leaving} onClick={retryRefresh}>重新读取资料</button>}
   </>}
   <button type="button" disabled={session.leaving} onClick={()=>session.reset()}>关闭操作结果</button>
  </div>}
 </section>;
}

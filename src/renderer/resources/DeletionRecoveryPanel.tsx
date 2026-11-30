import {useEffect,useState,useSyncExternalStore} from 'react';
import type {DeletionRecoverySession} from './DeletionRecoverySession';
import type {ResourceDeletionCoordinator} from './ResourceDeletionCoordinator';
import type {ResourceLifecycleSession} from './ResourceLifecycleSession';
const phases={prepared:'回收准备，尚未提交',closed:'相关窗口已关闭，尚未提交回收',pending:'先前确认的回收结果待核对',applied:'资料已回收，窗口记录保留',not_applied:'原回收未采用，窗口记录保留',restored:'窗口已恢复'};
export function DeletionRecoveryPanel({journal,coordinator,session,onRefresh}:{journal:DeletionRecoverySession;coordinator:ResourceDeletionCoordinator;session:ResourceLifecycleSession;onRefresh:()=>Promise<void>}){
 const state=useSyncExternalStore(journal.subscribe,journal.get,journal.get),lifecycle=useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[clearing,setClearing]=useState<string|null>(null);
 const pending=lifecycle.phase==='preparing'||lifecycle.phase==='submitting'||lifecycle.phase==='uncertain';
 useEffect(()=>{if(clearing&&!state.records.some(r=>r.id===clearing))setClearing(null);},[clearing,state.records]);
 async function run(action:()=>Promise<unknown>){if(busy)return;setBusy(true);setMessage('');try{await action();}catch{setMessage('恢复尚未完成，原窗口记录保留。');}finally{setBusy(false);}}
 if(state.status==='loading')return null;
 const records=state.records.filter(r=>r.phase!=='restored');
 const restored=state.records.filter(r=>r.phase==='restored'),cleanupLocked=busy||state.busy||pending||lifecycle.phase==='preview'||lifecycle.phase==='previewing'||session.leaving||state.unconfirmed;
 if(!state.records.length&&!state.message)return null;
 const clear=(id:string,label:string)=><button disabled={cleanupLocked||!coordinator.canForgetRecord(id)} onClick={()=>setClearing(id)}>{label}</button>;
 return <details className="pb-deletion-recovery" open={state.unconfirmed||state.status==='read_only'}><summary>回收中断恢复{records.length?' · '+records.length:''}{restored.length?' · 已恢复 '+restored.length:''}</summary>
  <p>关闭窗口与删除资料是两件事。这里保留回收前现场；重新打开软件不会自动继续删除。</p>
  {state.message&&<p role="alert">{state.message}</p>}{message&&<p role="status">{message}</p>}
  {state.unconfirmed&&<button disabled={busy||state.busy} onClick={()=>void run(()=>journal.retrySave())}>重试保存原恢复记录</button>}
  {state.canReload&&<button disabled={busy||state.busy} onClick={()=>void run(()=>journal.reloadAfterConflict())}>重新读取记录，保留现有窗口</button>}
  <ul>{records.map(r=><li key={r.id}><strong>{r.title}</strong><p>{phases[r.phase]} · {r.views.length} 个窗口</p>
   {r.phase==='pending'&&<><p>只核对先前明确确认的原请求；若当时尚未提交，这次点击会尝试完成原回收。</p><button disabled={busy||state.busy||lifecycle.phase==='submitting'||pending&&lifecycle.pending?.requestId!==r.pending_request?.requestId||state.unconfirmed} onClick={()=>void run(async()=>{if(!r.pending_request||(session.getSnapshot().pending?.requestId!==r.pending_request.requestId&&!session.resumePending(r.pending_request,r.resource_type))){setMessage('请先处理当前回收操作的结果。');return;}await session.retry();await onRefresh();setMessage(session.getSnapshot().message);})}>使用原请求核对或重试回收</button></>}
   {r.phase!=='pending'&&<button disabled={busy||state.busy||pending||state.unconfirmed||state.status!=='ready'} onClick={()=>void run(()=>coordinator.restoreWindows(r.id))}>恢复缺少的窗口{r.phase==='applied'?'（请先还原资料）':''}</button>}
   {r.phase==='prepared'&&!r.closed_view_ids.length&&clear(r.id,'取消回收准备并清除记录')}
  </li>)}</ul>
  {restored.length>0&&<details><summary>已恢复的窗口记录（{restored.length}）</summary><p>这些旧现场不会自动清理。需要腾出恢复记录容量时，可明确清除；不会删除资料或当前窗口。</p><ul>{restored.map(r=><li key={r.id}><strong>{r.title}</strong><p>{r.views.length} 个窗口的恢复快照</p>{clear(r.id,'清除此条旧窗口记录')}</li>)}</ul></details>}
  {clearing&&<section role="group" aria-label="确认清除窗口记录"><p>清除后不能再用这条记录找回旧窗口位置。原件、正文、历史和当前窗口保留；尚未解决的回收请求不会被清除。</p><button disabled={cleanupLocked} onClick={()=>void run(async()=>{if(!await coordinator.forgetRecord(clearing)){setMessage('记录状态或现场已变化，未清除。请先完成回收或恢复。');return;}session.invalidate();setClearing(null);setMessage('已清除旧窗口记录，资料与当前窗口保留。');})}>确认清除窗口记录</button><button disabled={busy} onClick={()=>setClearing(null)}>保留记录</button></section>}
 </details>;
}

import{useEffect,useMemo,useRef,useState,useSyncExternalStore}from'react';
import type{ComparisonRecoveryForm,ResearchRecoveryApi,ResearchRecoveryEntry,ResearchRecoveryIdentity,ResearchRecoveryRecord}from'../../shared/research-recovery-api';
import{researchRecoveryKey}from'../../shared/research-recovery-api';
import{ResearchRecoveryClient}from'./ResearchRecoveryClient';
import type{ResearchComparisonSession}from'./ResearchComparisonSession';
import{useRecoveryDiscard}from'../recovery/useRecoveryDiscard';

interface Props{
 api:ResearchRecoveryApi;session:ResearchComparisonSession;viewId:string;form:ComparisonRecoveryForm;formDirty:boolean;
 onBlocked:(value:boolean)=>void;onRestoreForm:(form:ComparisonRecoveryForm)=>void;
}
/** A recovery copy is never silently adopted as canonical content. */
export function ComparisonRecovery(props:Props){
 // A changed session/API/view is a different recovery owner, including its local UI.
 const ownerKey=useMemo(()=>crypto.randomUUID(),[props.api,props.session,props.viewId]);
 return <ComparisonRecoveryBody key={ownerKey} {...props}/>;
}
function ComparisonRecoveryBody({api,session,viewId,form,formDirty,onBlocked,onRestoreForm}:Props){
 const client=useMemo(()=>new ResearchRecoveryClient(api),[api,session,viewId]);
 const state=useSyncExternalStore(client.subscribe,client.getSnapshot,client.getSnapshot);
 const current=useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot);
 const latest=useRef({form,formDirty,onRestoreForm});latest.current={form,formDirty,onRestoreForm};
 const blocked=useRef(true),active=useRef<{identity:ResearchRecoveryIdentity;generation:number}|null>(null);
 const[ready,setReady]=useState(false),[candidates,setCandidates]=useState<ResearchRecoveryEntry[]>([]),[message,setMessage]=useState('');
 const candidateRows=useRef<ResearchRecoveryEntry[]>([]);
 const updateCandidates=(entries:ResearchRecoveryEntry[])=>{candidateRows.current=entries;setCandidates(entries);};
 const discardConsent=useRecoveryDiscard(client,viewId,candidates);
 const presence=useRef({active:true});
 useEffect(()=>{const owner={active:true};presence.current=owner;return()=>{owner.active=false;};},[]);
 const scope={viewId,dossierId:'',goalId:''};
 const scoped=()=>{const record=session.exportRecovery(viewId,true)!;return{...scope,dossierId:record.identity.dossierId!,goalId:record.identity.goalId!};};
 const build=():ResearchRecoveryRecord|null=>{
  const record=session.exportRecovery(viewId,latest.current.formDirty);
  return record?{...record,comparisonForm:structuredClone(latest.current.form)}:null;
 };
 const enable=(value:boolean)=>{if(!presence.current.active)return;blocked.current=!value;setReady(value);onBlocked(!value);};
 const applyLoaded=()=>{const found=client.candidates(scoped());updateCandidates(found);enable(found.length===0);};
 async function persist(record:ResearchRecoveryRecord):Promise<boolean>{
  const owner=presence.current;
  const confirmed=await client.persist(record);if(!owner.active||!confirmed.ok||confirmed.generation===undefined)return false;
  const prior=active.current;active.current={identity:record.identity,generation:confirmed.generation};
  if(prior&&researchRecoveryKey(prior.identity)!==researchRecoveryKey(record.identity)){const removed=await client.remove(prior.identity,prior.generation);return owner.active&&removed.ok;}
  return true;
 }
 useEffect(()=>{let live=true;blocked.current=true;onBlocked(true);setReady(false);active.current=null;
  void client.load().then(ok=>{if(live&&ok)applyLoaded();});
  return()=>{live=false;};
 },[client]);
 useEffect(()=>session.setRecoveryBarrier(async()=>{
  if(blocked.current)return false;const record=build();return record?persist(record):true;
 }),[client,session,viewId]);
 useEffect(()=>session.setRecoveryCompletion(async()=>{
  if(blocked.current)return false;const record=build();if(record)return persist(record);
  const previous=active.current;if(!previous)return true;
  const result=await client.remove(previous.identity,previous.generation);
  if(result.ok&&active.current===previous)active.current=null;
  return result.ok;
 }),[client,session,viewId]);
 useEffect(()=>{
  if(!ready||blocked.current||current.status==='loading'||current.status==='read_only')return;
  const record=build();
  const timer=setTimeout(()=>{
   if(record)void persist(record);
   else if(active.current&&!session.getSnapshot().saving)void session.retryRecoveryCompletion();
  },160);
  return()=>clearTimeout(timer);
 },[client,session,current,form,formDirty,ready]);
 function restore(entry:ResearchRecoveryEntry){
  if(!session.restoreRecovery(entry.record,viewId)){setMessage('当前输入或读取状态不允许恢复；现有稿和恢复稿均保持。');return;}
  active.current={identity:entry.record.identity,generation:entry.generation};
  if(entry.record.comparisonForm)latest.current.onRestoreForm(structuredClone(entry.record.comparisonForm));
  updateCandidates([]);setMessage('已恢复所选输入，其他恢复稿保持原样；正式内容未自动提交。');enable(true);
 }
 async function discard(entry:ResearchRecoveryEntry){
  if(!discardConsent.take(entry))return;
  const owner=presence.current,result=await client.remove(entry.record.identity,entry.generation);if(!owner.active||!result.ok)return;
  const remaining=candidateRows.current.filter(e=>researchRecoveryKey(e.record.identity)!==researchRecoveryKey(entry.record.identity)||e.generation!==entry.generation);updateCandidates(remaining);if(!remaining.length)enable(true);
 }
 async function retry(){const owner=presence.current,result=await client.retry();if(!owner.active||!result.ok)return;if(blocked.current){applyLoaded();return;}await session.retryRecoveryCompletion();}
 const input=build(),matching=input&&state.entries.some(e=>JSON.stringify(e.record)===JSON.stringify(input));
 const status=['error','read_only','conflict'].includes(state.status)?state.message:input?(matching?'恢复稿已写盘；正式内容仍需保存。':'新输入尚未写盘…'):state.status==='saving'?'正在更新恢复稿…':'恢复日记就绪。';
 return<section className="wb-comparison-recovery" aria-label="比较输入恢复">
  <p role="status" data-testid="comparison-recovery-status">{status}</p>
  {['error','read_only','conflict'].includes(state.status)&&<button type="button" data-testid="comparison-recovery-retry" onClick={()=>void retry()}>重试恢复稿保存或读取</button>}
  {message&&<p role="status">{message}</p>}
  {candidates.map(entry=>{const key=researchRecoveryKey(entry.record.identity);return<section key={key} data-testid="comparison-recovery-candidate" className="wb-comparison-conflict">
   <strong>发现此窗口的未提交恢复稿</strong>
   <p>原基准修订 {entry.record.identity.baseRevision} · {entry.record.pending?'含尚未确认的正式提交请求':'本地未提交输入'}。恢复不会自动覆盖正式内容。</p>
   <pre>{String((entry.record.draft as {title?:string}).title??'').slice(0,500)||'（未命名比较）'}</pre>
   <button type="button" data-testid="comparison-recovery-restore" disabled={current.status==='loading'||current.saving||current.dirty} onClick={()=>restore(entry)}>恢复这份输入</button>
   <button type="button" data-testid="comparison-recovery-discard" onClick={()=>discardConsent.begin(entry)}>放弃这份恢复稿</button>
   {discardConsent.confirmed(entry)&&<div role="alertdialog" aria-label="放弃恢复稿"><p>确认放弃这份恢复稿？正式论文、摘录和已保存矩阵保持。</p><button type="button" onClick={discardConsent.cancel}>取消，保留恢复稿</button><button type="button" data-testid="comparison-recovery-discard-confirm" onClick={()=>void discard(entry)}>确认放弃恢复稿</button></div>}
  </section>;})}
 </section>;
}

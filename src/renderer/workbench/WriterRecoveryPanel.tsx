import {useEffect,useRef,useState} from 'react';
import type {WriterRecoveryApi,WriterRecoveryState} from '../../shared/writer-recovery-api';
import {LocalReadTimeout,withLocalReadDeadline} from '../async/local-read-deadline';

/** Restoring the writer guard and retrying a layout are separate outcomes.
 * Neither action reloads the editor or resubmits a note/form. */
export function WriterRecoveryPanel({enabled,api,onRecovered}:{enabled:boolean;api:WriterRecoveryApi;onRecovered:()=>unknown}){
 const [state,setState]=useState<WriterRecoveryState|null>(null);
 const [busy,setBusy]=useState(false),[checking,setChecking]=useState(false);
 const [message,setMessage]=useState(''),[confirmed,setConfirmed]=useState(false);
 const generation=useRef(0),operation=useRef(false);
 const context=useRef({api,enabled});context.current={api,enabled};
 const active=(ticket:number,owner:WriterRecoveryApi)=>ticket===generation.current&&context.current.api===owner&&context.current.enabled;

 async function inspect(){
  if(operation.current||!enabled)return;
  const ticket=++generation.current,owner=api;
  operation.current=true;setBusy(true);setChecking(true);setConfirmed(false);setMessage('');
  try{
   const pending=owner.readWriterRecovery();
   const next=await withLocalReadDeadline(()=>pending);
   if(!active(ticket,owner))return;
   setState(next);setConfirmed(next.status==='locked'&&next.ownerStopped);
   setMessage(next.status==='error'?next.message:'');
  }catch(error){
   if(active(ticket,owner))setMessage(error instanceof LocalReadTimeout
    ?'写入状态检查超时，当前输入保留；可重新检查。'
    :'暂时无法检查写入状态，当前输入保留；请稍后重试。');
  }finally{
   if(active(ticket,owner)){operation.current=false;setBusy(false);setChecking(false);}
  }
 }
 function stopInspection(){
  if(!checking)return;
  generation.current++;operation.current=false;setBusy(false);setChecking(false);setConfirmed(false);
  setMessage('已停止等待写入状态检查，未恢复或接管写入保护。可重新检查。');
 }
 useEffect(()=>{
  setState(null);setMessage('');setConfirmed(false);setBusy(false);setChecking(false);
  operation.current=false;if(enabled)void inspect();
  return()=>{generation.current++;operation.current=false;};
 },[enabled,api]);

 async function recover(){
  if(operation.current||!enabled||!confirmed||state?.status!=='locked'||!state.ownerStopped)return;
  const ticket=++generation.current,owner=api,retry=onRecovered;
  const request={expectedToken:state.expectedToken,confirmed:true as const};
  operation.current=true;setBusy(true);setConfirmed(false);
  let recovered=false;
  try{
   // This is a write, not a status read. Retain its original request and wait.
   const result=await owner.recoverWriter(request);
   if(!active(ticket,owner))return;
   if(result.status!=='recovered'){setMessage(result.message);return;}
   recovered=true;setState({status:'available'});
   setMessage('编辑保护已恢复，正在重试原布局请求。请分别核对笔记与表单的保存状态。');
   await retry();
  }catch{
   if(active(ticket,owner))setMessage(recovered
    ?'编辑保护已恢复；原布局重试尚未确认。当前输入保留，请查看布局保存提示后重试原请求。'
    :'恢复结果尚未确认，当前输入保留；请重新检查，不要删除文件或重复覆盖内容。');
  }finally{
   if(active(ticket,owner)){operation.current=false;setBusy(false);}
  }
 }
 if(!enabled||state?.status==='available'&&!message)return null;
 return <section role="alert" data-testid="writer-recovery-panel" className="wb-evidence-status" aria-label="恢复项目编辑">
  <strong>{state?.status==='locked'?(state.ownerStopped?'上次运行未正常结束':'项目正在写入'):'检查项目写入状态'}</strong>
  {state?.status==='locked'&&<p>{state.ownerStopped?'上次检查确认运行进程已退出。恢复前必须保持本次检查有效；当前正文、布局和输入保留。':'另一个运行实例仍在使用项目。请等待它正常关闭，再重新检查；不会强制接管。'}</p>}
  {state?.status==='locked'&&!confirmed&&!busy&&<p>上次检查结果尚未重新确认，请重新检查后再恢复编辑保护。</p>}
  {message&&<p>{message}</p>}
  {busy&&<p role="status">正在确认，请保留当前窗口与输入…</p>}
  {checking&&<button type="button" onClick={stopInspection}>停止检查</button>}
  {state?.status==='locked'&&state.ownerStopped&&<button disabled={busy||!confirmed} onClick={()=>void recover()}>恢复并重试布局保存</button>}
  <button disabled={busy} onClick={()=>void inspect()}>重新检查写入状态</button>
 </section>;
}

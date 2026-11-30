import {useRef,useState} from 'react';
import type {DraftSaveState} from './NoteJournalAdapter';

export function NativeDraftConflictPanel({state,canProceed,onResolve}:{state:DraftSaveState;canProceed:()=>boolean;onResolve:()=>Promise<boolean>}){
  const[open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const lock=useRef(false);
  if(state.status!=='conflict')return null;
  if(state.code!=='STALE_DRAFT_GENERATION')return <p role="alert">草稿请求存在尚未解释的冲突，当前输入保留。请回主工作台核对，不会自动覆盖或清空。</p>;
  async function resolve(){
    if(lock.current)return;
    if(!canProceed()){setError('请先结束输入法组合或正在进行的保存，再处理草稿冲突。');return;}
    lock.current=true;setBusy(true);setError('');
    try{
      if(await onResolve())setOpen(false);
      else setError('双方草稿副本尚未确认，当前输入和冲突保持。');
    }catch(reason){
      const message=reason instanceof Error?reason.message:'';
      if(/too large|NATIVE_DRAFT_RECOVERY_TOO_LARGE|CONFLICT_COPY_TOO_LARGE/i.test(message))setError('双方草稿较大，超出独立窗口本次处理的安全上限。当前输入和冲突保持，请回主工作台先备份再处理。');
      else setError((/[\u3400-\u9fff]/.test(message)?message:'双方草稿副本尚未确认保存。')+' 当前输入和冲突保持，请核对后重试。');
    }
    finally{lock.current=false;setBusy(false);}
  }
  return <div className="native-draft-conflict">
    {!open?<button type="button" onClick={()=>{setError('');setOpen(true);}}>处理草稿冲突</button>:<section role="alertdialog" aria-label="处理本窗口草稿冲突" onKeyDown={event=>{if(event.key==='Escape'&&!busy){event.stopPropagation();setOpen(false);}}}>
      <p>另一处保存更新了这份草稿。先在项目中保留本地稿、磁盘稿和待确认操作的副本，再处理本窗口的草稿队列。</p>
      <p>不会把回收或还原改用新代次强行覆盖；这类操作会取消，旧稿和新稿继续保留。已提交的笔记正文不会因此改变。</p>
      <button type="button" disabled={busy} onClick={()=>void resolve()}>{busy?'正在保留双方草稿…':'保留双方副本并处理'}</button>
      <button type="button" disabled={busy} onClick={()=>setOpen(false)}>暂不处理，保留输入</button>
      {error&&<p role="alert">{error}</p>}
    </section>}
  </div>;
}

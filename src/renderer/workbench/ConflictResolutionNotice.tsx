import {useState} from 'react';
import './conflict-resolution.css';

export function ConflictResolutionNotice({subject,onResolve}:{subject:'布局'|'草稿';onResolve:()=>Promise<boolean>}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 async function resolve(){
  if(busy)return;setBusy(true);setError('');
  try{if(!await onResolve())setError('本次冲突尚未处理，当前输入和磁盘版本均保留。');}
  catch(reason){setError(reason instanceof Error?reason.message:'冲突处理未确认，当前输入仍保留。');}
  finally{setBusy(false);}
 }
 return <section className="wb-conflict-resolution" aria-label={subject+'冲突处理'} aria-busy={busy}>
  <strong>{subject}已在另一窗口更新</strong>
  <p>继续前会先保留本窗口与磁盘版本的完整副本，再保存本窗口待保存的{subject==='布局'?'操作；同一设置将使用本窗口的值':'草稿；不会提交或覆盖笔记正文'}。保存副本失败时不会继续。</p>
  <button type="button" disabled={busy} onClick={()=>void resolve()}>{busy?'正在保留双方副本…':'保留双方副本，使用本窗口'+subject}</button>
  {error&&<p role="alert">{error}</p>}
 </section>;
}

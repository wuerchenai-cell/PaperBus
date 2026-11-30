import{useRef,useState,useSyncExternalStore}from'react';import type{NoteRecord}from'../../shared/workspace-api';import{NoteDuplicateSession}from'./NoteDuplicateSession';import'./note-duplicate.css';
export function NoteDuplicatePanel({note,session,onCopied,onRefresh}:{note:NoteRecord|null;session:NoteDuplicateSession;onCopied:(note:NoteRecord)=>Promise<void>;onRefresh:()=>Promise<void>}){
 const state=useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot),callback=useRef(onCopied);callback.current=onCopied;const[refreshing,setRefreshing]=useState(false),[notice,setNotice]=useState('');
 async function refresh(){if(refreshing)return;setRefreshing(true);setNotice('');try{await onRefresh();}catch{setNotice('笔记列表读取未确认，原稿保持，请重试。');}finally{setRefreshing(false);}}
 return<section className="wb-note-duplicate" aria-label="独立笔记副本">
  <button disabled={!note||refreshing||state.pending||state.unconfirmed||state.leaving} title="新建独立正文；再开视图仍共享原正文" onClick={()=>{if(note)void session.copy(note,n=>callback.current(n));}}>复制所选已提交笔记</button>
  <small>复制已提交正文，不包含未提交草稿。</small>
  {state.unconfirmed&&<><button disabled={refreshing||state.pending||state.leaving} onClick={()=>void session.retry(n=>callback.current(n))}>用原请求重试确认</button><details><summary>保留本次复制请求</summary><label>可全选复制保存<textarea aria-label="未确认副本请求" readOnly rows={4} value={session.pendingRequestText()}/></label></details></>}
  <button className="wb-note-copy-refresh" disabled={refreshing||state.pending||state.leaving} onClick={()=>void refresh()}>刷新已提交笔记列表</button>
  {(state.message||notice)&&<p role="status">{notice||(state.sourceTitle?'来源「'+state.sourceTitle+'」：':'')+state.message}</p>}
 </section>;
}

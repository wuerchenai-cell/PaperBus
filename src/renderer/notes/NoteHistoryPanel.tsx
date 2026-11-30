import React,{useEffect,useRef,useState} from 'react';import {createPortal} from 'react-dom';import {NativeReading} from '../reading/NativeReading';import type {NoteHistoryApi,NoteHistoryEntry,NoteHistoryReadResult} from '../../shared/note-history-api';import type {NoteRecord,SaveNoteInput,SaveNoteResult} from '../../shared/workspace-api';import './note-history.css';
type Api=NoteHistoryApi&{saveNote:(input:SaveNoteInput)=>Promise<SaveNoteResult>;readAsset?:(id:string)=>Promise<Uint8Array>};
type Props={noteId:string;api:Api;expectedRevision:()=>number;restoreBlocker:()=>string|null;onPending:(value:boolean)=>void;beforeRestore?:(request:SaveNoteInput,targetRevision:number)=>Promise<unknown>;afterRestore?:(request:SaveNoteInput,result:SaveNoteResult,capture:unknown)=>Promise<boolean>;onRetryAvailable?:(retry:(()=>Promise<void>)|null)=>void;onRestored:(note:NoteRecord)=>Promise<void>;onClose:()=>void};
export function NoteHistoryPanel(props:Props){
 const{noteId,api}=props,callbacks=useRef(props);callbacks.current=props;
 const [entries,setEntries]=useState<NoteHistoryEntry[]>([]),[cursor,setCursor]=useState<string|null>(null),[listError,setListError]=useState(false),[loading,setLoading]=useState(false),[preview,setPreview]=useState<Extract<NoteHistoryReadResult,{status:'ready'}>|null>(null),[reading,setReading]=useState(false),[restoring,setRestoring]=useState(false),[uncertain,setUncertain]=useState(false),[applied,setApplied]=useState(false),[notice,setNotice]=useState('');
 const preparation=useRef<{capture:unknown}|null>(null);
 const alive=useRef(true),request=useRef<SaveNoteInput|null>(null),lock=useRef(false),readEpoch=useRef(0),listEpoch=useRef(0),dialog=useRef<HTMLElement>(null);
 async function list(next?:string){const ticket=++listEpoch.current;setLoading(true);setListError(false);try{const r=await api.listNoteHistory({noteId,...(next?{cursor:next}:{})});if(!alive.current||ticket!==listEpoch.current)return;if(r.status!=='ready')throw Error(r.message);if(r.noteId!==noteId)throw Error('历史列表身份不匹配。');setEntries(previous=>next?[...previous,...r.entries]:r.entries);setCursor(r.nextCursor);}catch(e){if(alive.current&&ticket===listEpoch.current){setListError(true);setNotice(e instanceof Error?e.message:'历史列表尚未读取，请重试。');}}finally{if(alive.current&&ticket===listEpoch.current)setLoading(false);}}
 useEffect(()=>{alive.current=true;const previous=document.activeElement as HTMLElement|null;dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();void list();return()=>{alive.current=false;++listEpoch.current;++readEpoch.current;if(previous?.isConnected)previous.focus();};},[noteId,api]);
 async function read(entry:NoteHistoryEntry){if(lock.current)return;const ticket=++readEpoch.current;setReading(true);setPreview(null);setNotice('');setApplied(false);request.current=null;try{const r=await api.readNoteHistory({noteId,historyId:entry.historyId});if(!alive.current||ticket!==readEpoch.current)return;if(r.status!=='ready')throw Error(r.message);if(r.note.id!==noteId||r.note.revision!==entry.revision||r.entry.historyId!==entry.historyId||r.entry.sha256!==entry.sha256)throw Error('历史正文与所选修订不匹配。');setPreview(r);}catch(e){if(alive.current&&ticket===readEpoch.current)setNotice(e instanceof Error?e.message:'历史正文尚未确认。');}finally{if(alive.current&&ticket===readEpoch.current)setReading(false);}}
 async function restore(){
  if(lock.current||!preview||applied)return;
  const blocker=request.current?null:callbacks.current.restoreBlocker();
  if(blocker){setNotice(blocker);return;}
  if(!request.current)request.current={noteId,title:preview.note.title,body:structuredClone(preview.note.body),expectedRevision:callbacks.current.expectedRevision(),idempotencyKey:'nhrestore_'+crypto.randomUUID().replaceAll('-','')};
  const submitted=structuredClone(request.current);
  lock.current=true;setRestoring(true);callbacks.current.onPending(true);setNotice('');let keep=false;
  try{
   if(!preparation.current)preparation.current={capture:await callbacks.current.beforeRestore?.(submitted,preview.note.revision)};
   const result=await api.saveNote(submitted);
   if(result.status!=='saved'||!result.note){
    if(result.status==='conflict'||['RECOVERY_REVIEW_REQUIRED','NOTE_HISTORY_NOTE_UNAVAILABLE','INVALID_ENTITY','INVALID_REQUEST'].includes(result.code??'')){
     request.current=null;preparation.current=null;setUncertain(false);setNotice(result.message||'当前版本已变化，未恢复；请核对当前稿和待确认记录。');return;
    }
    throw Error(result.message||'恢复写入回执尚未确认。');
   }
   if(result.note.id!==noteId||result.note.revision!==submitted.expectedRevision+1||result.note.title!==submitted.title||JSON.stringify(result.note.body)!==JSON.stringify(submitted.body))throw Error('恢复回执身份或正文不匹配。');
   let cleaned=true;
   try{cleaned=await callbacks.current.afterRestore?.(submitted,result,preparation.current.capture)??true;}catch{cleaned=false;}
   await callbacks.current.onRestored(result.note);
   request.current=null;preparation.current=null;setUncertain(false);setApplied(true);
   setNotice('已恢复为新修订 '+result.note.revision+'；原来的后续修订仍在历史中。'+(cleaned?'':' 待确认记录仍保留在本地；正文已确认，请稍后重试草稿保存或从待恢复列表核对。'));
   if(alive.current)void list();
  }catch(error){
   keep=true;setUncertain(true);setNotice((error instanceof Error?error.message:'恢复回执未确认。')+' 请重试确认同一请求，不会自动重复恢复。');callbacks.current.onRetryAvailable?.(()=>restore());
  }finally{
   lock.current=false;if(alive.current)setRestoring(false);
   if(!keep){callbacks.current.onRetryAvailable?.(null);callbacks.current.onPending(false);}
  }
 }

 const blocked=uncertain?null:props.restoreBlocker(),held=restoring||uncertain;
 function close(){if(!lock.current&&!uncertain)props.onClose();}
 return createPortal(<div className="pb-history-backdrop" data-native-overlay="true"><section className="pb-history-dialog" role="dialog" aria-modal="true" aria-label="笔记版本历史" ref={dialog} onKeyDown={event=>{event.stopPropagation();if(event.key==='Escape'){event.preventDefault();close();}if(event.key==='Tab'){const buttons=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),[href],input:not(:disabled)')),first=buttons[0],last=buttons.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}}}>
 <header><div><h2>笔记版本历史</h2><p>预览旧稿；恢复会写成新修订，后来的历史继续保留。</p></div><button type="button" aria-label="关闭版本历史" disabled={held} onClick={close}>×</button></header>
 <div className="pb-history-content"><nav aria-label="笔记历史修订"><button type="button" disabled={loading||held} onClick={()=>{setNotice('');void list();}}>刷新历史</button>{entries.map(entry=><button type="button" key={entry.historyId} aria-label={'查看修订 '+entry.revision} aria-pressed={preview?.entry.historyId===entry.historyId} disabled={held} onClick={()=>void read(entry)}><strong>修订 {entry.revision}</strong><small>{new Date(entry.updatedAt).toLocaleString('zh-CN')}</small></button>)}{loading&&<p role="status">正在核对已提交历史…</p>}{!loading&&!listError&&!entries.length&&<p>{cursor?'本页尚未扫描到笔记变化，可继续加载。':'暂无可显示的笔记历史。'}</p>}{cursor&&<button type="button" disabled={loading||held} onClick={()=>void list(cursor)}>继续加载历史</button>}</nav>
 <main>{reading&&<p role="status">正在核对历史正文…</p>}{preview?<><h3>修订 {preview.note.revision} · {preview.note.title}</h3><NativeReading body={preview.note.body} readAsset={api.readAsset}/></>:!reading&&<p>选择左侧修订，先核对正文再恢复。</p>}</main></div>
 {notice&&<p className="pb-history-notice" role="status">{notice}</p>}{preview&&blocked&&!applied&&<p className="pb-history-notice">{blocked}</p>}
 <footer><button type="button" disabled={held} onClick={close}>返回笔记</button><button type="button" disabled={!preview||reading||restoring||applied||Boolean(blocked)} onClick={()=>void restore()}>{restoring?'正在确认恢复…':uncertain?'重试确认恢复':'恢复此版本为新修订'}</button></footer>
 </section></div>,document.body);
}

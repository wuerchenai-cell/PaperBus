import {useEffect,useRef,useState} from 'react';
import {useModalFocus} from '../ui/useModalFocus';
import type {NoteConnectionItem,NoteConnectionsApi,NoteConnectionsResult} from '../../shared/note-connections-api';
import './note-connections.css';
type Direction='targets'|'incoming'|'outgoing';
export function NoteConnectionsDialog({noteId,api,canInsert,onInsert,onOpen,onClose}:{noteId:string;api:Pick<NoteConnectionsApi,'listNoteConnections'>;canInsert:boolean;onInsert:(item:NoteConnectionItem)=>void;onOpen:(id:string)=>Promise<void>;onClose:()=>void}){
 const dialog=useRef<HTMLElement>(null),epoch=useRef(0),alive=useRef(true);
 const [direction,setDirection]=useState<Direction>('incoming'),[query,setQuery]=useState(''),[queryDraft,setQueryDraft]=useState(''),[offset,setOffset]=useState(0),[result,setResult]=useState<Extract<NoteConnectionsResult,{status:'ready'}>|null>(null),[loading,setLoading]=useState(false),[message,setMessage]=useState(''),[opening,setOpening]=useState(false),[retry,setRetry]=useState(0),composing=useRef(false);
 useModalFocus(dialog,true,onClose);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;epoch.current++;};},[]);
 useEffect(()=>{
  const ticket=++epoch.current;setLoading(true);setResult(null);setMessage('');
  void api.listNoteConnections({noteId,direction,query,offset,limit:20}).then(r=>{
   if(!alive.current||ticket!==epoch.current)return;
   if(r.status!=='ready'){setMessage(r.message);return;}
   if(r.noteId!==noteId||r.direction!==direction||r.offset!==offset){setMessage('关联来源已变化，请重新读取，未使用其他笔记的结果。');return;}
   setResult(r);
  }).catch(()=>{if(alive.current&&ticket===epoch.current)setMessage('关联读取尚未确认，请保留笔记并重试。');})
   .finally(()=>{if(alive.current&&ticket===epoch.current)setLoading(false);});
 },[api,noteId,direction,query,offset,retry]);
 async function open(id:string){if(opening)return;setOpening(true);setMessage('正在核对已保存连接并打开独立笔记；当前笔记和草稿保留。');try{await onOpen(id);if(alive.current)setMessage('已打开关联笔记。当前笔记仍保留。');}catch(error){if(alive.current)setMessage(error instanceof Error?error.message:'打开结果未确认，请先检查已有窗口，当前稿保持。');}finally{if(alive.current)setOpening(false);}}
 return <div className="pb-agent-backdrop" data-native-overlay="true"><section ref={dialog} tabIndex={-1} className="pb-agent-dialog pb-note-connections" role="dialog" aria-modal="true" aria-label="关联笔记">
  <header><h2>关联笔记</h2><button type="button" onClick={onClose}>返回笔记</button></header>
  <p>连接保存在笔记正文里，反向关联只读取已提交正文。未保存的草稿不会被当作已建立关系。</p>
  <nav aria-label="关联方向">{([['incoming','哪些笔记连接了本篇'],['outgoing','本篇连接的笔记'],['targets','插入笔记连接']]as const).map(([id,label])=><button type="button" key={id} aria-pressed={direction===id} disabled={opening} onClick={()=>{setDirection(id);setOffset(0);}}>{label}</button>)}</nav>
  <form onSubmit={e=>{e.preventDefault();if(composing.current)return;setQuery(queryDraft);setOffset(0);}}><label>查找笔记<input aria-label="查找关联笔记" maxLength={200} value={queryDraft} disabled={opening} onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;}} onChange={e=>setQueryDraft(e.target.value)}/><button type="submit" disabled={opening}>查找</button></label></form>
  {loading&&<p role="status">正在读取已提交笔记…</p>}
  {result&&<><p>{result.total} 篇 · 第 {Math.floor(offset/20)+1} 页{result.readOnly?' · 上一完整提交只读':''}</p>
   {!result.items.length&&<p>{direction==='targets'?'没有匹配的其他已提交笔记。':'当前没有已提交连接；先插入连接并保存笔记，再刷新查看。'}</p>}
   <ul>{result.items.map(item=><li key={item.id}><div><strong>{item.title}</strong><small>修订 {item.revision}{item.state==='recycled'?' · 已回收':''}{item.candidateContent?' · 含AI候选，未核验':''}</small></div>
    {direction==='targets'?<button type="button" disabled={!canInsert||result.readOnly||opening||item.state!=='active'} onClick={()=>onInsert(item)}>插入连接</button>:<button type="button" disabled={opening||item.state!=='active'} onClick={()=>void open(item.id)}>打开笔记</button>}
   </li>)}</ul>
   <div className="pb-note-connection-actions"><button type="button" disabled={offset===0||opening} onClick={()=>setOffset(Math.max(0,offset-20))}>上一页</button><button type="button" disabled={!result.hasMore||opening} onClick={()=>setOffset(offset+20)}>下一页</button></div>
  </>}
  {direction==='targets'&&!canInsert&&<p>请先切换到可编辑正文，并完成当前输入或保存确认，再插入连接。原稿保持。</p>}
  {message&&<p role="status">{message}</p>}
  <footer><button type="button" disabled={loading||opening} onClick={()=>setRetry(n=>n+1)}>刷新已提交关联</button><button type="button" onClick={onClose}>关闭关联列表</button></footer>
 </section></div>;
}

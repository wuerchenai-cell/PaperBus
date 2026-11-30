import {useSyncExternalStore} from 'react';
import type {EvidenceRecord} from '../../shared/evidence-api';
import type {NoteRecord,PaperAsset} from '../../shared/workspace-api';
import type {EvidenceOutlineSession} from './EvidenceOutlineSession';
import './evidence-outline.css';
export function EvidenceOutlinePanel({session,entries,papers,prepare,onOpen}:{session:EvidenceOutlineSession;entries:readonly EvidenceRecord[];papers:readonly PaperAsset[];prepare:()=>Promise<boolean>;onOpen:(note:NoteRecord)=>Promise<void>}){
 const state=useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot),locked=state.pending||state.unconfirmed||state.leaving;
 return<section className="wb-evidence-outline" aria-label="整理来源大纲">
  <p>勾选摘录，按下方顺序整理为独立笔记。保留原文和出处，结论由你自己写。</p>
  {state.selected.length>0&&<ol aria-label="大纲顺序">{state.selected.map((e,i)=><li key={e.id}><span><strong>{papers.find(p=>p.paperVersionId===e.anchor.paper_version_id)?.fileName??'原件暂不可用'} · 第 {e.anchor.page_index+1} 页</strong><small>{e.anchor.quote.slice(0,100)||'区域摘录：回看原图，未识别文字'}</small></span><div><button type="button" aria-label={`${e.id} 在大纲中上移`} disabled={locked||i===0} onClick={()=>session.move(e.id,-1)}>↑</button><button type="button" aria-label={`${e.id} 在大纲中下移`} disabled={locked||i===state.selected.length-1} onClick={()=>session.move(e.id,1)}>↓</button><button type="button" aria-label={`${e.id} 从大纲选择中移除`} disabled={locked} onClick={()=>session.toggle(e)}>×</button></div></li>)}</ol>}
  <div className="wb-evidence-outline-actions"><button type="button" disabled={locked||!state.selected.length} onClick={()=>void session.create(entries,prepare,onOpen)}>创建带来源笔记{state.selected.length?'（'+state.selected.length+'）':''}</button><button type="button" disabled={locked||!state.selected.length} onClick={()=>session.clear()}>取消选择</button></div>
  {state.unconfirmed&&<><button type="button" disabled={state.pending||state.leaving} onClick={()=>void session.retry(onOpen)}>{state.savedNote?'重新打开已保存笔记':'用原请求重试确认'}</button>{state.savedNote&&<button type="button" disabled={state.pending||state.leaving} onClick={()=>session.keepSavedForLater()}>稍后从笔记列表打开</button>}<details><summary>保留本次请求</summary><textarea aria-label="未确认大纲请求" readOnly rows={4} value={session.pendingRequestText()}/></details></>}
  {state.message&&<p role="status">{state.message}</p>}
 </section>;
}

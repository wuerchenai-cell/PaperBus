import{useReadingAction}from'../reading/useReadingAction';
import{usePaperLabel}from'../reading/PaperDisplayContext';
import{useState,type ReactNode}from'react';
import type{ToolViewInstance}from'../../shared/workspace';
import type{PaperAsset,NoteRecord}from'../../shared/workspace-api';
import{readCompareNotes,resolveCompareNote}from'./note-bindings';
import{compareState}from'./provenance';
import'./compare-notes.css';
type Active={slot:string;view:ToolViewInstance};
type Props={owner:ToolViewInstance;papers:readonly PaperAsset[];notes:readonly NoteRecord[];activeViews:readonly Active[];onBind:(slot:string,id:string|null)=>Promise<void|boolean>;renderNote:(view:ToolViewInstance)=>ReactNode};
function NoteSlot({owner,papers,notes,activeViews,onBind,renderNote,slot}:Props&{slot:string}){
 const paperLabel=usePaperLabel();
 const asset=papers.find(p=>p.paperVersionId===slot)??null,brief=slot==='brief',label=brief?'共同问题与口径':paperLabel(asset?.paperVersionId,asset?.fileName??'原件暂不可用'),resolved=resolveCompareNote(owner,slot,asset,notes),active=activeViews.find(v=>v.slot===slot)?.view,valid=resolved.status==='ready'&&active?.view_id===resolved.view?.view_id;
 const eligible=notes.filter(n=>n.lifecycle==='active'&&(brief?n.note_scope==='standalone':n.note_scope==='paper'&&n.paper_version_id===slot));
 const identity=JSON.stringify([owner.view_id,owner.tool_type,owner.resource_refs,slot,asset?.paperVersionId,asset?.sha256]),action=useReadingAction(identity),[selection,setSelection]=useState({identity,value:''}),selected=selection.identity===identity?selection.value:'',setSelected=(value:string)=>setSelection({identity,value}),pending=action.busy,error=action.message;
 function bind(id:string|null){return action.run(()=>onBind(slot,id),{failure:'绑定未确认，原正文与草稿保留，请核对资料库与保存状态后重试；已创建的笔记仍保留。'});}
 return<section className={'compare-note-slot'+(brief?' compare-note-brief':'')} data-testid={'compare-note-slot-'+slot} data-compare-slot={slot}><header><strong>{label}</strong><small>{brief?'先明确研究问题、比较口径与判断边界':'按研究目标、方法、条件、指标、局限整理；依据请插入来源引用'}</small></header>
  <details className="compare-note-binding" open={!valid}><summary>{valid?'更换绑定笔记':'选择规范笔记'}</summary><label>已有笔记<select aria-label={label+' 已有笔记'} disabled={pending||(!brief&&!asset)} value={selected} onChange={e=>setSelected(e.target.value)}><option value="">请选择</option>{eligible.map(n=><option key={n.id} value={n.id}>{n.title}</option>)}</select></label><button disabled={pending||!eligible.some(n=>n.id===selected)} onClick={()=>void bind(selected)}>使用所选笔记</button><button disabled={pending||(!brief&&!asset)} onClick={()=>void bind(null)}>{brief?'新建共同问题笔记':'新建本篇比较笔记'}</button></details>
  {error&&<p role="alert">{error}</p>}{resolved.status==='invalid'&&<p role="alert">笔记或论文版本无法核对，原记录与草稿保留，请明确重新绑定。</p>}{resolved.status==='ready'&&!valid&&<p role="alert">笔记视图身份重复或不可用，原记录与草稿保留。</p>}
  {valid&&active?<div className="compare-note-editor" key={active.view_id}>{renderNote(active)}</div>:resolved.status==='empty'?<p className="compare-note-empty">尚未绑定笔记；新建仅提供空提纲，不生成分析结论。</p>:null}
 </section>;
}
export function CompareNotesPanel(props:Props){
 const state=readCompareNotes(props.owner);if(state.status==='read_only'||state.status==='invalid')return<div className="compare-note-format" role="alert">{state.status==='read_only'?'此比较笔记绑定来自更新版本，按只读保留。':'此比较笔记绑定无法读取，原状态保留，未重置为空笔记。'}</div>;
 const ids=[...new Set(compareState(props.owner.local_state).selected_entity_ids)];
 return<div className="compare-notes-panel" data-testid={'compare-notes-'+props.owner.view_id}><p className="compare-notes-intro">围绕同一问题人工比较。正文与草稿分别保存，尚未自动判定条件可比性或优劣。</p><NoteSlot {...props} slot="brief"/><div className="compare-note-columns">{ids.map(id=><NoteSlot {...props} key={id} slot={id}/>)}</div>{!ids.length&&<p className="compare-note-empty">先选择文献，再整理逐篇比较笔记。</p>}</div>;
}

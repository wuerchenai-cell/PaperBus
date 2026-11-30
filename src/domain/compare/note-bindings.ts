import{z}from'zod';
import{IdSchema,NoteLocalStateSchema,type ToolViewInstance,type ViewCommand}from'../../shared/workspace';
import type{PaperAsset,NoteRecord}from'../../shared/workspace-api';
import type{VersionedBody}from'../../shared/domain';
import{CompareLocalStateSchema,assertJson}from'../../shared/workspace';
function compareState(raw:unknown){assertJson(raw);return CompareLocalStateSchema.parse(raw);}
const Binding=z.object({note_id:IdSchema,view_id:IdSchema,local_state:NoteLocalStateSchema}).passthrough();
const PaperBinding=Binding.extend({paper_version_id:IdSchema,asset_sha256:z.string().regex(/^[a-f0-9]{64}$/)});
const State=z.object({version:z.literal(1),brief:Binding.nullable().optional(),papers:z.record(IdSchema,PaperBinding).default({})}).passthrough();
export type CompareNoteBinding=z.infer<typeof Binding>;
type Ready={status:'ready';value:z.infer<typeof State>};
export function readCompareNotes(owner:ToolViewInstance):Ready|{status:'empty'|'read_only'|'invalid'}{
 try{if(owner.tool_type!=='compare')return{status:'invalid'};const local=compareState(owner.local_state),raw=local.compare_notes;if(raw===undefined)return{status:'empty'};if(raw&&typeof raw==='object'&&!Array.isArray(raw)&&typeof(raw as any).version==='number'&&(raw as any).version>1)return{status:'read_only'};const parsed=State.safeParse(raw);return parsed.success?{status:'ready',value:parsed.data}:{status:'invalid'};}catch{return{status:'invalid'};}
}
export function bindCompareNote(owner:ToolViewInstance,slot:string,note:NoteRecord,asset:PaperAsset|null,viewId:string):Extract<ViewCommand,{type:'UpdateViewState'}>{
 const state=readCompareNotes(owner);if(!['empty','ready'].includes(state.status)||note.lifecycle!=='active'||viewId===owner.view_id)throw Error('COMPARE_BINDING_UNAVAILABLE');
 if(slot==='brief'?note.note_scope!=='standalone':!asset||asset.paperVersionId!==slot||note.note_scope!=='paper'||note.paper_version_id!==slot)throw Error('COMPARE_NOTE_SCOPE_MISMATCH');
 const current=state.status==='ready'?state.value:{version:1 as const,papers:{}},binding=Binding.parse({note_id:note.id,view_id:viewId,local_state:{scroll_left:0,scroll_top:0,selection:null}});
 const next=slot==='brief'?{...current,brief:binding}:{...current,papers:{...current.papers,[slot]:PaperBinding.parse({...binding,paper_version_id:slot,asset_sha256:asset!.sha256})}};
 return{type:'UpdateViewState',view_id:owner.view_id,local_state:{...compareState(owner.local_state),compare_notes:next,comparison_tab:'notes'}};
}
export function resolveCompareNote(owner:ToolViewInstance,slot:string,asset:PaperAsset|null,notes:readonly NoteRecord[]):{status:'empty'|'invalid'|'read_only'|'ready';view?:ToolViewInstance;note?:NoteRecord}{
 const state=readCompareNotes(owner);if(state.status!=='ready')return{status:state.status};const binding=slot==='brief'?state.value.brief:state.value.papers[slot];if(!binding)return{status:'empty'};
 const note=notes.find(n=>n.id===binding.note_id);if(!note||note.lifecycle!=='active'||binding.view_id===owner.view_id)return{status:'invalid'};
 const paper=slot==='brief'?null:state.value.papers[slot];if(slot==='brief'?note.note_scope!=='standalone':!asset||!paper||asset.paperVersionId!==slot||paper.paper_version_id!==slot||paper.asset_sha256!==asset.sha256||note.note_scope!=='paper'||note.paper_version_id!==slot)return{status:'invalid'};
 return{status:'ready',note,view:{view_id:binding.view_id,tool_type:'note',tool_version:'1.0.0',state_version:1,resource_refs:[{entity_id:note.id,entity_type:'note',binding:'live',revision:note.revision,...(asset&&slot!=='brief'?{paper_version_id:slot,asset_sha256:asset.sha256}:{})}],rect:owner.rect,z_order:owner.z_order,local_state:binding.local_state}};
}
export function compareNoteOwner(owners:readonly ToolViewInstance[],viewId:string){const matches=[]as{owner:ToolViewInstance;slot:string;binding:CompareNoteBinding}[];for(const owner of owners){const state=readCompareNotes(owner);if(state.status!=='ready')continue;for(const[slot,binding]of Object.entries({...state.value.papers,...(state.value.brief?{brief:state.value.brief}:{})})){if(binding.view_id===viewId)matches.push({owner,slot,binding});}}return matches.length===1?matches[0]:null;}
export function updateCompareNoteState(owners:readonly ToolViewInstance[],viewId:string,patch:Record<string,unknown>):Extract<ViewCommand,{type:'UpdateViewState'}>|null{
 const found=compareNoteOwner(owners,viewId);if(!found)return null;const state=readCompareNotes(found.owner);if(state.status!=='ready')return null;const binding={...found.binding,local_state:NoteLocalStateSchema.parse({...found.binding.local_state,...patch})},next=found.slot==='brief'?{...state.value,brief:binding}:{...state.value,papers:{...state.value.papers,[found.slot]:{...state.value.papers[found.slot],...binding}}};return{type:'UpdateViewState',view_id:found.owner.view_id,local_state:{...compareState(found.owner.local_state),compare_notes:next}};
}
export function compareNoteViews(owners:readonly ToolViewInstance[],assets:readonly PaperAsset[],notes:readonly NoteRecord[],excluded:readonly string[]=[]){
 const candidates=[]as{owner:ToolViewInstance;slot:string;view:ToolViewInstance;note:NoteRecord;visible:boolean}[];
 for(const owner of owners){const state=readCompareNotes(owner);if(state.status!=='ready')continue;for(const slot of['brief',...Object.keys(state.value.papers)]){const result=resolveCompareNote(owner,slot,assets.find(a=>a.paperVersionId===slot)??null,notes);if(result.status==='ready')candidates.push({owner,slot,view:result.view!,note:result.note!,visible:(owner.local_state as any).comparison_tab==='notes'&&(slot==='brief'||compareState(owner.local_state).selected_entity_ids.includes(slot))});}}
 const ids=new Set([...owners.map(o=>o.view_id),...excluded]);return candidates.filter(c=>!ids.has(c.view.view_id)&&candidates.filter(x=>x.view.view_id===c.view.view_id).length===1);
}
export function comparisonTemplate(kind:'brief'|'paper'):VersionedBody{
 const headings=kind==='brief'?['共同研究问题','比较口径','暂定判断与边界']:['研究目标','方法','条件','指标','局限'];
 return{ast_format:'paperbus_ast_v1',ast_revision:1,root:{node_type:'doc',children:headings.flatMap(text=>[{node_type:'heading',level:2,children:[{node_type:'text',text}]},{node_type:'paragraph',children:[]}])}};
}

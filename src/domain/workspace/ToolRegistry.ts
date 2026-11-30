import { z } from 'zod';
import { ToolDefinitionSchema,IdSchema, type ToolDefinition, type ToolViewInstance } from '../../shared/workspace';
export const BUILTIN_TOOLS:ReadonlyArray<ToolDefinition>=Object.freeze([
 {tool_id:'image',title:'图片原件',host:'dom',capabilities:['read_resource']},
 {tool_id:'pdf',title:'PDF',host:'dom',capabilities:['read_resource','read_evidence']},
 {tool_id:'html',title:'交互 HTML',host:'dom',capabilities:['read_resource']},
 {tool_id:'note',title:'笔记',host:'dom',capabilities:['submit_note','read_evidence']},
 {tool_id:'web',title:'网页',host:'native',capabilities:['native_web']},
 {tool_id:'compare',title:'比较',host:'dom',capabilities:['read_resource']},
 {tool_id:'symbol',title:'符号与复习',host:'dom',capabilities:['read_resource']},
 {tool_id:'agent_results',title:'Agent成果',host:'dom',capabilities:['read_agent_results']},
 {tool_id:'compute',title:'受控计算',host:'dom',capabilities:['run_compute']},
 {tool_id:'chart',title:'图表取数',host:'dom',capabilities:['read_resource']},
 {tool_id:'proposal',title:'Agent提案',host:'dom',capabilities:['read_agent_results']},
 {tool_id:'experiment',title:'实验互通',host:'dom',capabilities:['read_resource','read_agent_results']},
 // 张量核对是渲染层自带工具，但视图命令管线（OpenResourceView/UpdateViewState）只认这张表；
 // 漏登记会让「拖入即 unsupported」且 local_state 永远写不进去（R2 实测如此）。
 {tool_id:'tensor_check',title:'张量核对',host:'dom',capabilities:['read_resource']},
].map(value=>ToolDefinitionSchema.parse({...value,tool_version:'1.0.0',state_version:1,origin:'builtin',instance_policy:'multiple'})));
export type ToolResolution={status:'supported';definition:ToolDefinition}|{status:'placeholder';reason:string};
export class ToolRegistry {
 private readonly builtins=new Map(BUILTIN_TOOLS.map(def=>[def.tool_id,def]));
 private readonly plugins=new Map<string,ToolDefinition>();
 constructor(definitions:unknown[]=[]){for(const raw of definitions){const def=ToolDefinitionSchema.parse(raw);if(this.builtins.has(def.tool_id))continue;if(def.origin!=='third_party')throw new Error('external definition cannot claim builtin origin');if(this.plugins.has(def.tool_id))throw new Error('duplicate tool definition');this.plugins.set(def.tool_id,def);}}
 resolve(view:ToolViewInstance):ToolResolution {
  const def=this.builtins.get(view.tool_type);if(!def)return{status:'placeholder',reason:this.plugins.has(view.tool_type)?'third party execution is outside first release':'missing tool'};
  if(view.state_version!==def.state_version||view.tool_version!==def.tool_version)return{status:'placeholder',reason:'unsupported state or tool version'};
  return{status:'supported',definition:structuredClone(def)};
 }
}
export interface LifecycleState {view_id:string;host:'dom'|'native';phase:'created'|'mounted'|'active'|'suspended'|'disposed';owner_id:string|null;native_handle:string|null;dirty:boolean;composing:boolean}
export type LifecycleEvent={type:'mount';owner_id:string;native_handle?:string}|{type:'activate'|'suspend'|'resume'|'dispose';owner_id:string}|{type:'set_pending';owner_id:string;dirty:boolean;composing:boolean};
export function createLifecycle(view_id:string,host:'dom'|'native'):LifecycleState {IdSchema.parse(view_id);z.enum(['dom','native']).parse(host);return{view_id,host,phase:'created',owner_id:null,native_handle:null,dirty:false,composing:false};}
export function transitionLifecycle(state:LifecycleState,event:LifecycleEvent):LifecycleState {
 IdSchema.parse(event.owner_id);if(state.phase==='disposed')throw new Error('disposed view cannot resume');
 if(state.owner_id!==null&&state.owner_id!==event.owner_id)throw new Error('native owner cannot be replaced');
 const next={...state};
 switch(event.type){
  case 'mount':if(state.phase!=='created')throw new Error('view already mounted');if(state.host==='native'&&!event.native_handle)throw new Error('native handle required');if(state.host==='dom'&&event.native_handle)throw new Error('DOM tool cannot own native handle');if(event.native_handle)IdSchema.parse(event.native_handle);next.phase='mounted';next.owner_id=event.owner_id;next.native_handle=event.native_handle??null;break;
  case 'activate':if(!['mounted','active'].includes(state.phase))throw new Error('activate requires mounted or active view');next.phase='active';break;
  case 'suspend':if(!['mounted','active'].includes(state.phase))throw new Error('suspend requires mounted view');if(state.composing)throw new Error('composition must finish before suspension');next.phase='suspended';break;
  case 'resume':if(state.phase!=='suspended')throw new Error('resume requires suspended view');next.phase='mounted';break;
  case 'dispose':if(state.dirty||state.composing)throw new Error('draft or composition must be preserved before dispose');next.phase='disposed';next.native_handle=null;next.owner_id=null;break;
  case 'set_pending':if(state.phase==='created')throw new Error('pending state requires mounted view');if(typeof event.dirty!=='boolean'||typeof event.composing!=='boolean')throw new Error('invalid pending state');next.dirty=event.dirty;next.composing=event.composing;break;
  default:throw new Error('unknown lifecycle event');
 }
 return next;
}
export type EditorFocus=Record<string,{view_id:string;composing:boolean}>;
export type FocusEvent={type:'activate';note_id:string;view_id:string}|{type:'composition';note_id:string;view_id:string;composing:boolean}|{type:'remove_view';view_id:string};
export function focusEditor(state:EditorFocus,event:FocusEvent):EditorFocus {
 IdSchema.parse(event.view_id);const next=structuredClone(state);
 if(event.type==='remove_view'){for(const [id,focus] of Object.entries(next)){if(focus.view_id===event.view_id){if(focus.composing)throw new Error('composition must finish before removal');delete next[id];}}return next;}
 IdSchema.parse(event.note_id);const current=next[event.note_id];
 if(event.type==='activate'){for(const [note,active] of Object.entries(next)){if(active.composing&&(note!==event.note_id||active.view_id!==event.view_id))throw new Error('composition must finish before focus transfer');}for(const note of Object.keys(next))delete next[note];next[event.note_id]={view_id:event.view_id,composing:current?.view_id===event.view_id?current.composing:false};}
 else if(event.type==='composition'){if(!current||current.view_id!==event.view_id)throw new Error('only focused view receives composition');if(typeof event.composing!=='boolean')throw new Error('invalid composition flag');current.composing=event.composing;}
 else throw new Error('unknown focus event');return next;
}

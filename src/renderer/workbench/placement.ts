import type {ResourceRef,ToolViewInstance} from '../../shared/workspace';
import {ToolViewInstanceSchema} from '../../shared/workspace';
export type ToolKind='pdf'|'note'|'web'|'compare'|'symbol'|'compute'|'chart'|'proposal'|'experiment'|'tensor_check';
export function createCanvasTool(type:ToolKind,point:{x:number;y:number},resource?:ResourceRef):ToolViewInstance{
 const local={pdf:{page_index:0,pdf_scale:.8,pdf_fit_mode:'width',scroll_left:0,scroll_top:0,mode:'original'},note:{scroll_left:0,scroll_top:0,selection:null},web:{url:'about:blank',session_policy:'shared',partition_ref:'paperbus_browser',content_scale:1,scroll_left:0,scroll_top:0},compare:{selected_entity_ids:[],scroll_left:0,scroll_top:0},symbol:{symbol_tab:'table',selected_symbol_id:null,mapping_left:null,mapping_right:null,scroll_left:0,scroll_top:0},experiment:{selected_task_id:null},proposal:{selected_candidate_id:null,show_history:false},compute:{template_id:'euler-decay',parameters:{k:1,y0:1,t_end:12,h:0.5},variant_label:'基线',selected_run_ids:[],scroll_left:0,scroll_top:0},chart:{selected_paper_version_id:null,page_index:0,pick_mode:'idle',scroll_left:0,scroll_top:0},tensor_check:{active_tab:'workbench',selected_check_id:null,paper_version_id:null,scroll_left:0,scroll_top:0}};
 if(!Object.hasOwn(local,type))throw new Error('Unsupported tool');
 return ToolViewInstanceSchema.parse({view_id:'view_'+crypto.randomUUID().replaceAll('-',''),tool_type:type,tool_version:'1.0.0',state_version:1,resource_refs:resource?[structuredClone(resource)]:[],rect:{x:point.x,y:point.y,width:type==='pdf'||type==='chart'?620:type==='compute'||type==='tensor_check'?580:420,height:type==='pdf'||type==='chart'?580:type==='tensor_check'?620:type==='compute'?540:400},z_order:1,local_state:local[type]});
}
export function dropToolAt(type:string,screen:{x:number;y:number},toCanvas:(point:{x:number;y:number})=>{x:number;y:number},resource?:ResourceRef):ToolViewInstance{
 if(!['pdf','note','web','compare','symbol','compute','chart','proposal','experiment','tensor_check'].includes(type))throw new Error('Unsupported tool');
 return createCanvasTool(type as ToolKind,toCanvas(screen),resource);
}

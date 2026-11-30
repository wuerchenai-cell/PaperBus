/** CW02 v1, 2026-10-18. Domain body/anchor authority remains ./domain and ./schemas. */
import { z } from 'zod';
import { ENTITY_ID_PATTERN, SHA256_PATTERN, type VersionedBody, type EvidenceAnchor } from './domain';
import { validateBody } from '../domain/workspace/BaselineNoteService';
export type { VersionedBody, EvidenceAnchor } from './domain';
export const WORKSPACE_SCHEMA_VERSION=1;
export const TOOL_STATE_VERSION=1;
export const IdSchema=z.string().regex(new RegExp(ENTITY_ID_PATTERN));
export const RevisionSchema=z.number().finite().int().min(1).max(Number.MAX_SAFE_INTEGER);
const finite=z.number().finite();
export const JsonValueSchema:z.ZodType<unknown>=z.lazy(()=>z.union([z.null(),z.boolean(),z.string(),finite,z.array(JsonValueSchema),z.record(JsonValueSchema)]));
/** Reject lossy JSON encodings before Zod can strip prototype/accessor/cycle information. */
export function assertJson(value:unknown):void {
 const ancestors=new Set<object>();
 const visit=(v:unknown,depth:number):void=>{
  if(depth>128)throw new Error('JSON exceeds depth limit');
  if(v===null||typeof v==='string'||typeof v==='boolean')return;
  if(typeof v==='number'&&Number.isFinite(v))return;
  if(typeof v!=='object')throw new Error('non JSON value');
  const obj=v as object;if(ancestors.has(obj))throw new Error('cyclic JSON');
  if(!Array.isArray(obj)&&Object.getPrototypeOf(obj)!==Object.prototype&&Object.getPrototypeOf(obj)!==null)throw new Error('non plain JSON object');
  if(Object.getOwnPropertySymbols(obj).length)throw new Error('non JSON symbol');
  ancestors.add(obj);
  for(const key of Object.keys(obj)){const descriptor=Object.getOwnPropertyDescriptor(obj,key)!;if(!('value' in descriptor))throw new Error('non JSON accessor');if(['__proto__','prototype','constructor'].includes(key))throw new Error('unsafe JSON key');visit(descriptor.value,depth+1);}
  if(Array.isArray(obj)&&Object.keys(obj).length!==obj.length)throw new Error('sparse or extended JSON array');
  ancestors.delete(obj);
 };visit(value,0);
}
export const RectSchema=z.object({x:finite.min(-1e7).max(1e7),y:finite.min(-1e7).max(1e7),width:finite.positive().max(1e7),height:finite.positive().max(1e7)}).passthrough();
export const ViewportSchema=z.object({x:finite.min(-1e7).max(1e7),y:finite.min(-1e7).max(1e7),zoom:finite.positive().max(1000)}).passthrough();
export const ResourceRefSchema=z.object({entity_id:IdSchema,entity_type:z.string().min(1).max(100),binding:z.enum(['fixed','live']),revision:RevisionSchema,paper_version_id:IdSchema.optional(),asset_sha256:z.string().regex(new RegExp(SHA256_PATTERN)).optional()}).passthrough();
export const SelectionSchema=z.object({from:z.number().int().nonnegative(),to:z.number().int().nonnegative()}).passthrough().refine(v=>v.from<=v.to,'selection from must be <= to');
export const PdfLocalStateSchema=z.object({pdf_hover_definitions:z.boolean().optional(),page_index:z.number().finite().int().min(0).max(99999),pdf_scale:finite.positive().max(100),scroll_left:finite.nonnegative().max(1e9),scroll_top:finite.nonnegative().max(1e9),mode:z.enum(['original','skim','deep','canvas']),selection:JsonValueSchema.optional(),focus_return_view_id:IdSchema.nullable().optional(),pdf_spread:z.enum(['single','facing']).optional(),pdf_cover_separate:z.boolean().optional(),pdf_fit_mode:z.enum(['width','manual']).optional(),pdf_layout_mode:z.enum(['continuous','single','spread']).optional(),pdf_page_offset:finite.nonnegative().max(1e9).optional()}).passthrough();
export const NoteLocalStateSchema=z.object({reading_font_size:finite.min(12).max(28).optional(),note_presentation:z.enum(['read','edit']).optional(),scroll_left:finite.nonnegative(),scroll_top:finite.nonnegative(),selection:SelectionSchema.nullable(),draft_ref:IdSchema.nullable().optional(),focus_return_view_id:IdSchema.nullable().optional()}).passthrough();
export const WebLocalStateSchema=z.object({browser_panel_fraction:finite.min(.25).max(.75).optional(),url:z.string().max(8192).refine(value=>{try{return ['http:','https:','about:'].includes(new URL(value).protocol)&&!new URL(value).username&&!new URL(value).password;}catch{return false;}},'unsupported address or embedded credentials'),session_policy:z.enum(['shared','isolated']),partition_ref:z.string().min(1).max(200),content_scale:finite.positive().max(10),scroll_left:finite.nonnegative(),scroll_top:finite.nonnegative()}).passthrough();
export const CompareLocalStateSchema=z.object({selected_entity_ids:z.array(IdSchema).max(100),scroll_left:finite.nonnegative(),scroll_top:finite.nonnegative()}).passthrough();
export const SymbolLocalStateSchema=z.object({symbol_tab:z.enum(['table','review']),selected_symbol_id:IdSchema.nullable(),mapping_left:IdSchema.nullable(),mapping_right:IdSchema.nullable(),scroll_left:finite.nonnegative(),scroll_top:finite.nonnegative()}).passthrough();
export const ChartLocalStateSchema=z.object({selected_paper_version_id:IdSchema.nullable(),page_index:z.number().int().min(0).max(100000),pick_mode:z.enum(['idle','region','axis_x1','axis_x2','axis_y1','axis_y2','points']),scroll_left:finite.nonnegative(),scroll_top:finite.nonnegative()}).passthrough();
export const AgentResultsLocalStateSchema=z.object({task_id:IdSchema.nullable(),selected_result_id:IdSchema.nullable(),scroll_top:finite.nonnegative()}).passthrough();
export const HtmlLocalStateSchema=z.object({scroll_left:finite.nonnegative().max(1e9),scroll_top:finite.nonnegative().max(1e9),content_scale:finite.min(.5).max(3),html_title:z.string().max(300).optional()}).passthrough();
export const ComputeLocalStateSchema=z.object({template_id:z.string().min(1).max(100),parameters:z.record(z.string().min(1).max(40),finite).refine(value=>Object.keys(value).length<=20,'too many compute parameters'),variant_label:z.string().min(1).max(100),selected_run_ids:z.array(IdSchema).max(2),scroll_left:finite.nonnegative(),scroll_top:finite.nonnegative()}).passthrough();
export const TensorCheckLocalStateSchema=z.object({active_tab:z.enum(['list','workbench']).default('workbench'),selected_check_id:IdSchema.nullable().default(null),paper_version_id:IdSchema.nullable().default(null),scroll_left:finite.nonnegative().default(0),scroll_top:finite.nonnegative().default(0),draft:z.record(z.unknown()).nullable().optional()}).passthrough();
export const ImageLocalStateSchema=z.object({image_scale:finite.min(.001).max(16),fit_mode:z.enum(['fit','manual']),scroll_left:finite.nonnegative().max(1e9),scroll_top:finite.nonnegative().max(1e9)}).passthrough().refine(v=>!['body','canonical_body','url','data_url','base64'].some(k=>Object.hasOwn(v,k)),'image view references original bytes; it must not contain a body, URL or byte copy');
export const LOCAL_STATE_SCHEMAS={image:ImageLocalStateSchema,html:HtmlLocalStateSchema,pdf:PdfLocalStateSchema,note:NoteLocalStateSchema,web:WebLocalStateSchema,compare:CompareLocalStateSchema,symbol:SymbolLocalStateSchema,chart:ChartLocalStateSchema,agent_results:AgentResultsLocalStateSchema,compute:ComputeLocalStateSchema,tensor_check:TensorCheckLocalStateSchema} as const;
export const ToolViewInstanceSchema=z.object({view_id:IdSchema,tool_type:z.string().min(1).max(100),tool_version:z.string().min(1).max(100),resource_refs:z.array(ResourceRefSchema).max(200),rect:RectSchema,z_order:z.number().finite().int().min(-1e6).max(1e6),state_version:RevisionSchema,local_state:JsonValueSchema}).passthrough().superRefine((v,ctx)=>{
 try{assertJson(v);}catch(error){ctx.addIssue({code:'custom',message:String(error)});}
 if(['body','notes','canonical_body'].some(key=>Object.hasOwn(v,key)))ctx.addIssue({code:'custom',message:'view must reference domain content, not hold canonical bodies'});
 if(v.tool_type==='note'&&v.state_version===1&&v.local_state&&typeof v.local_state==='object'&&['body','canonical_body'].some(key=>Object.hasOwn(v.local_state as object,key)))ctx.addIssue({code:'custom',message:'note body belongs to domain or DraftRecord, not local_state'});
 if(v.state_version===1&&v.tool_version==='1.0.0'&&Object.hasOwn(LOCAL_STATE_SCHEMAS,v.tool_type)){
  const result=LOCAL_STATE_SCHEMAS[v.tool_type as keyof typeof LOCAL_STATE_SCHEMAS].safeParse(v.local_state);if(!result.success)ctx.addIssue({code:'custom',path:['local_state'],message:result.error.message});
 }
});
export const DockLayoutSchema:z.ZodType<unknown>=z.lazy(()=>z.union([
 z.object({kind:z.literal('slot'),view_ids:z.array(IdSchema).min(1),active_view_id:IdSchema}).passthrough(),
 z.object({kind:z.literal('split'),axis:z.enum(['horizontal','vertical']),ratio:finite.gt(0).lt(1),first:DockLayoutSchema,second:DockLayoutSchema}).passthrough()
]));
export const ResearchContextSchema=z.object({dossierId:IdSchema,goalId:IdSchema}).strict();
export const WorkspaceDocumentSchema=z.object({workspace_id:IdSchema,schema_version:RevisionSchema,revision:RevisionSchema,view_instances:z.array(ToolViewInstanceSchema).max(10000),viewport:ViewportSchema,dock_layout:DockLayoutSchema.nullable(),presentation:z.enum(['canvas','docked','focus']),focus_view_id:IdSchema.nullable().optional(),research_context:ResearchContextSchema.nullable().optional()}).passthrough().superRefine((v,ctx)=>{
 try{assertJson(v);}catch(error){ctx.addIssue({code:'custom',message:String(error)});}
 if(['body','notes','canonical_body'].some(key=>Object.hasOwn(v,key)))ctx.addIssue({code:'custom',message:'workspace must not hold canonical note bodies'});
 const ids=new Set(v.view_instances.map(x=>x.view_id));if(ids.size!==v.view_instances.length)ctx.addIssue({code:'custom',message:'duplicate view_id'});
 if(v.focus_view_id&&!ids.has(v.focus_view_id))ctx.addIssue({code:'custom',message:'dangling focus_view_id'});
 const used=new Set<string>();
 const walk=(value:any,depth:number):void=>{if(!value)return;if(depth>16){ctx.addIssue({code:'custom',message:'dock depth exceeds 16'});return;}if(value.kind==='split'){walk(value.first,depth+1);walk(value.second,depth+1);}else {for(const id of value.view_ids){if(!ids.has(id)||used.has(id))ctx.addIssue({code:'custom',message:'dangling or duplicate dock view'});used.add(id);}if(!value.view_ids.includes(value.active_view_id))ctx.addIssue({code:'custom',message:'dangling active dock view'});}};walk(v.dock_layout,0);
});
/** Reuse the unchanged existing domain validator; the existing saveNote entity-schema gate remains final. */
export const VersionedBodySchema:z.ZodType<VersionedBody>=z.custom<VersionedBody>((value)=>{try{assertJson(value);return validateBody(value).ok;}catch{return false;}},'body failed existing NoteService.validateBody');
export const DraftRecordSchema=z.object({note_id:IdSchema,view_id:IdSchema,base_revision:RevisionSchema,body:VersionedBodySchema,selection:SelectionSchema.nullable(),idempotency_key:IdSchema.optional(),draft_revision:RevisionSchema.optional()}).passthrough();
export const DraftEnvelopeSchema=z.object({schema_version:RevisionSchema,revision:RevisionSchema,drafts:z.array(DraftRecordSchema).max(10000)}).passthrough().superRefine((value,ctx)=>{try{assertJson(value);}catch(error){ctx.addIssue({code:'custom',message:String(error)});}const keys=value.drafts.map(d=>JSON.stringify([d.note_id,d.view_id,d.base_revision]));if(new Set(keys).size!==keys.length)ctx.addIssue({code:'custom',message:'duplicate draft identity'});});
export const ToolDefinitionSchema=z.object({tool_id:z.string().regex(/^[a-z][a-z0-9_.-]{0,95}$/),tool_version:z.string().regex(/^\d+\.\d+\.\d+$/),state_version:RevisionSchema,title:z.string().min(1).max(200),origin:z.enum(['builtin','third_party']),host:z.enum(['dom','native']),capabilities:z.array(z.enum(['read_resource','submit_note','read_evidence','native_web','read_agent_results','run_compute'])).max(5),instance_policy:z.literal('multiple'),entrypoint:z.string().max(500).optional()}).strict();
export type Rect=z.infer<typeof RectSchema>;
export type Viewport=z.infer<typeof ViewportSchema>;
export type PdfLocalState=z.infer<typeof PdfLocalStateSchema>;
export type ResourceRef=z.infer<typeof ResourceRefSchema>;
export type ToolViewInstance=z.infer<typeof ToolViewInstanceSchema>;
export type WorkspaceDocument=z.infer<typeof WorkspaceDocumentSchema>;
export type DraftRecord=z.infer<typeof DraftRecordSchema>;
export type DraftEnvelope=z.infer<typeof DraftEnvelopeSchema>;
export type ToolDefinition=z.infer<typeof ToolDefinitionSchema>;
export type ComputeLocalState=z.infer<typeof ComputeLocalStateSchema>;
export type ViewCommand=
 |{type:'SetResearchContext';context:{dossierId:string;goalId:string}|null}
 |{type:'OpenResourceView';view:ToolViewInstance}
 |{type:'StartReadingWorkspace';reader:ToolViewInstance;note:ToolViewInstance;presentation?:'canvas'|'docked'}
 |{type:'BindMapResource';view_id:string;resource:ResourceRef;viewport:Viewport}
 |{type:'UpdateViewState';view_id:string;local_state:unknown}
 |{type:'RemoveView';view_id:string}
 |{type:'SetCanvasRect';view_id:string;rect:Rect}
 |{type:'SetViewport';viewport:Viewport}
 |{type:'SetDockLayout';dock_layout:unknown|null}
 |{type:'SetPresentation';presentation:'canvas'|'docked'|'focus';focus_view_id?:string|null};
export type ResourceCommand={type:'CopyResource';resource:ResourceRef;new_entity_id:string;expectedRevision:number;idempotencyKey:string}|{type:'DeleteResource';resource:ResourceRef;expectedRevision:number;idempotencyKey:string};
export type WorkspaceEvent={type:'WorkspaceChanged';workspace_id:string;revision:number}|{type:'ViewRemoved';view_id:string}|{type:'ToolUnavailable';view_id:string;reason:string};

import { z } from 'zod';
import { assertJson,IdSchema,RevisionSchema,ResourceRefSchema,VersionedBodySchema,DraftRecordSchema,type ResourceRef,type DraftRecord,type WorkspaceDocument } from '../../shared/workspace';
import { parseWorkspace } from './runtime';
const FixtureView=z.object({view_id:IdSchema,entity_id:IdSchema,pageIndex:z.number().int().nonnegative(),zoom:z.number().finite().positive(),scrollTop:z.number().finite().nonnegative(),closed:z.boolean(),selection:z.unknown().optional()}).passthrough();
const FixtureDraft=z.object({view_id:IdSchema,baseRevision:RevisionSchema,body:VersionedBodySchema,idempotencyKey:IdSchema}).passthrough();
const FixtureSession=z.object({fixtureProtocol:z.literal('待CW02正式契约替换'),schema_version:z.literal(1),views:z.array(FixtureView),drafts:z.record(FixtureDraft),noteId:IdSchema,focused:IdSchema,citations:z.array(z.object({evidenceId:IdSchema,captureContext:z.unknown()}).passthrough()),recoveryStatus:z.enum(['new-session','restored','session-invalid-preserved'])}).passthrough();
export interface Cw19MappingContext {workspace_id:string;resource:ResourceRef;note_revision:number}
export interface Cw19Mapped {workspace:WorkspaceDocument;drafts:DraftRecord[];fixture_metadata:{citations:unknown[];closed_views:unknown[];recovery_status:string;unknown_fields:Record<string,unknown>}}
/** Only session view/draft input is accepted; boot.note is canonical data and is deliberately rejected. */
export function mapCw19Fixture(value:unknown,context:Cw19MappingContext):Cw19Mapped {
 assertJson(value);assertJson(context);const raw=value as Record<string,unknown>;
 if(raw&&['note','body','notes','canonical','canonicalBody'].some(key=>Object.hasOwn(raw,key)))throw new Error('canonical note body must remain in the domain store');
 const session=FixtureSession.parse(value);IdSchema.parse(context.workspace_id);RevisionSchema.parse(context.note_revision);const resource=ResourceRefSchema.parse(context.resource);
 if(session.recoveryStatus==='session-invalid-preserved')throw new Error('invalid session requires explicit repair; original input preserved');
 if(new Set(session.views.map(v=>v.view_id)).size!==session.views.length)throw new Error('duplicate fixture view');
 if(session.views.some(v=>v.entity_id!==resource.entity_id))throw new Error('fixture resource mismatch');
 if(!session.views.some(v=>v.view_id===session.focused))throw new Error('dangling fixture focus');
 const drafts=Object.entries(session.drafts).map(([id,d])=>{if(id!==d.view_id||id!=='note_main'&&!session.views.some(v=>v.view_id===id))throw new Error('draft view mismatch');return DraftRecordSchema.parse({note_id:session.noteId,view_id:d.view_id,base_revision:d.baseRevision,body:d.body,selection:null,idempotency_key:d.idempotencyKey,fixture_extension:Object.fromEntries(Object.entries(d).filter(([key])=>!['view_id','baseRevision','body','idempotencyKey'].includes(key)))});});
 const views=session.views.filter(v=>!v.closed).map((v,index)=>({view_id:v.view_id,tool_type:'pdf',tool_version:'1.0.0',resource_refs:[resource],rect:{x:0,y:index*420,width:600,height:400},z_order:index,state_version:1,local_state:{page_index:v.pageIndex,pdf_scale:v.zoom,scroll_left:0,scroll_top:v.scrollTop,mode:'original',...(v.selection!==undefined?{selection:v.selection}:{})},fixture_extension:Object.fromEntries(Object.entries(v).filter(([key])=>!['view_id','entity_id','pageIndex','zoom','scrollTop','closed','selection'].includes(key)))}));
 // The fixture has a third note pane named note_main; it references the existing canonical note.
 const noteView={view_id:'note_main',tool_type:'note',tool_version:'1.0.0',resource_refs:[{entity_id:session.noteId,entity_type:'note',binding:'live',revision:context.note_revision}],rect:{x:620,y:0,width:400,height:800},z_order:views.length,state_version:1,local_state:{scroll_left:0,scroll_top:0,selection:null}};
 if(views.some(v=>v.view_id==='note_main'))throw new Error('fixture PDF conflicts with note pane identity');
 const workspace=parseWorkspace({workspace_id:context.workspace_id,schema_version:1,revision:1,view_instances:[...views,noteView],viewport:{x:0,y:0,zoom:1},dock_layout:null,presentation:'canvas',focus_view_id:views.some(v=>v.view_id===session.focused)?session.focused:null});
 const known=['fixtureProtocol','schema_version','views','drafts','noteId','focused','citations','recoveryStatus'];
 return{workspace,drafts,fixture_metadata:{citations:structuredClone(session.citations),closed_views:session.views.filter(v=>v.closed).map(v=>structuredClone(v)),recovery_status:session.recoveryStatus,unknown_fields:Object.fromEntries(Object.entries(session).filter(([key])=>!known.includes(key)))}};
}

import { z } from 'zod';
import { WorkspaceDocumentSchema, ToolViewInstanceSchema, RectSchema, ViewportSchema, ResearchContextSchema, IdSchema, RevisionSchema, ResourceRefSchema, assertJson, type WorkspaceDocument, type ViewCommand, type ResourceCommand, type ResourceRef } from '../../shared/workspace';
import { ToolRegistry } from './ToolRegistry';
export function parseWorkspace(value:unknown):WorkspaceDocument{const raw=typeof value==='string'?JSON.parse(value):value;assertJson(raw);return WorkspaceDocumentSchema.parse(raw);}
export function serializeWorkspace(value:WorkspaceDocument):string{return JSON.stringify(parseWorkspace(value));}

const sessionDocuments = new WeakSet<WorkspaceDocument>();

function freezeJson(value: unknown): void {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return;
  for (const child of Object.values(value)) freezeJson(child);
  Object.freeze(value);
}

function ownValidatedDocument(document: WorkspaceDocument): WorkspaceDocument {
  freezeJson(document);
  sessionDocuments.add(document);
  return document;
}

/** Renderer sessions own immutable snapshots. IPC and disk entry points keep their full validation. */
export function parseWorkspaceSessionDocument(value: unknown): WorkspaceDocument {
  return ownValidatedDocument(structuredClone(parseWorkspace(value)));
}

const CommandSchema=z.discriminatedUnion('type',[
 z.object({type:z.literal('SetResearchContext'),context:ResearchContextSchema.nullable()}).strict(),
 z.object({type:z.literal('OpenResourceView'),view:ToolViewInstanceSchema}).strict(),
 z.object({type:z.literal('StartReadingWorkspace'),reader:ToolViewInstanceSchema,note:ToolViewInstanceSchema,presentation:z.enum(['canvas','docked']).optional()}).strict(),
 z.object({type:z.literal('BindMapResource'),view_id:IdSchema,resource:ResourceRefSchema,viewport:ViewportSchema}).strict(),
 z.object({type:z.literal('UpdateViewState'),view_id:IdSchema,local_state:z.unknown()}).strict(),
 z.object({type:z.literal('RemoveView'),view_id:IdSchema}).strict(),
 z.object({type:z.literal('SetCanvasRect'),view_id:IdSchema,rect:RectSchema}).strict(),
 z.object({type:z.literal('SetViewport'),viewport:ViewportSchema}).strict(),
 z.object({type:z.literal('SetDockLayout'),dock_layout:z.unknown().nullable()}).strict(),
 z.object({type:z.literal('SetPresentation'),presentation:z.enum(['canvas','docked','focus']),focus_view_id:IdSchema.nullable().optional()}).strict(),
]);
function removeDockView(node:any,id:string):any {
 if(!node)return null;
 if(node.kind==='split'){const first=removeDockView(node.first,id),second=removeDockView(node.second,id);return !first?second:!second?first:{...node,first,second};}
 const view_ids=node.view_ids.filter((value:string)=>value!==id);if(!view_ids.length)return null;
 return{...node,view_ids,active_view_id:view_ids.includes(node.active_view_id)?node.active_view_id:view_ids[0]};
}
export function applyViewCommand(doc:WorkspaceDocument,command:ViewCommand,registry=new ToolRegistry()):WorkspaceDocument {
 const trusted=sessionDocuments.has(doc);
 const validated=trusted?doc:parseWorkspace(doc);
 assertJson(command);
 const action=CommandSchema.parse(command);
 const next=trusted?{...validated,view_instances:action.type==='SetViewport'?validated.view_instances:[...validated.view_instances]}:validated;
 if(next.schema_version!==1)throw new Error('unsupported workspace schema; retained read-only');
 if(next.revision===Number.MAX_SAFE_INTEGER)throw new Error('revision exhausted');
 const index='view_id' in action?next.view_instances.findIndex(view=>view.view_id===action.view_id):-1;
 if('view_id' in action&&index<0)throw new Error('unknown view_id');
 switch(action.type){
  case 'SetResearchContext':next.research_context=action.context;break;
  case 'StartReadingWorkspace':{
   const {reader,note}=action,paper=reader.resource_refs.find(r=>r.entity_type==='paper_version'),ref=note.resource_refs.find(r=>r.entity_type==='note');
   if(next.view_instances.length||next.dock_layout||next.focus_view_id)throw Error('READING_WORKSPACE_NOT_EMPTY');
   if(reader.tool_type!=='pdf'||note.tool_type!=='note'||!paper||paper.binding!=='fixed'||!paper.asset_sha256||!ref||ref.binding!=='live'||registry.resolve(reader).status!=='supported'||registry.resolve(note).status!=='supported')throw Error('READING_WORKSPACE_BINDING_INVALID');
   next.view_instances=[reader,note];next.presentation=action.presentation??'docked';next.focus_view_id=null;
   next.dock_layout=next.presentation==='canvas'?null:{kind:'split',axis:'horizontal',ratio:.5,first:{kind:'slot',view_ids:[reader.view_id],active_view_id:reader.view_id},second:{kind:'slot',view_ids:[note.view_id],active_view_id:note.view_id}};break;
  }
  case 'OpenResourceView':if(registry.resolve(action.view).status!=='supported')throw new Error('unsupported tool; preserve placeholder');next.view_instances.push(action.view);break;
  case 'BindMapResource':{
   const owner=next.view_instances[index],paper=owner.resource_refs.find(r=>r.entity_type==='paper_version'),ref=action.resource,local=owner.local_state as Record<string,unknown>;
   if(registry.resolve(owner).status!=='supported'||owner.tool_type!=='pdf'||ref.entity_type!=='paper_map'||ref.binding!=='live'||!paper||ref.paper_version_id!==paper.entity_id||ref.asset_sha256!==paper.asset_sha256)throw Error('MAP_BINDING_SOURCE_MISMATCH');
   next.view_instances[index]={...owner,resource_refs:[...owner.resource_refs.filter(r=>r.entity_type!=='paper_map'),ref],local_state:{...local,...(local.reading_map!==undefined&&!local.map_resource?{legacy_reading_map:structuredClone(local.reading_map)}:{}),mode:'canvas',map_resource:{version:1,map_id:ref.entity_id},map_viewport:action.viewport,reading_map:{version:2,map_resource_id:ref.entity_id}}};break;
  }
  case 'UpdateViewState':
   if(registry.resolve(next.view_instances[index]).status!=='supported')throw new Error('unsupported tool; preserve placeholder');
   // Only this view's JSON state changes. Validate it with the same complete
   // view contract; identities, focus and dock topology came from the full
   // validated input and cannot be changed by this strict command.
   next.view_instances[index]=ToolViewInstanceSchema.parse({...next.view_instances[index],local_state:structuredClone(action.local_state)});
   break;
  case 'SetCanvasRect':{
   const rect=trusted?structuredClone(action.rect):action.rect;
   if(trusted)assertJson({view_instances:[{rect}]});
   next.view_instances[index]={...next.view_instances[index],rect};break;
  }
  case 'SetViewport':next.viewport=trusted?structuredClone(action.viewport):action.viewport;break;
  case 'SetDockLayout':next.dock_layout=action.dock_layout;break;
  case 'RemoveView':next.view_instances.splice(index,1);next.dock_layout=removeDockView(next.dock_layout,action.view_id);if(next.focus_view_id===action.view_id){next.focus_view_id=null;if(next.presentation==='focus')next.presentation='canvas';}break;
  case 'SetPresentation':next.presentation=action.presentation;if(action.focus_view_id!==undefined)next.focus_view_id=action.focus_view_id;if(action.presentation==='focus'&&!next.focus_view_id)throw new Error('focus requires a view_id');break;
 }
 next.revision+=1;
 // The complete input and strict command were just validated. These two
 // commands replace only individually validated geometry, leaving all identity,
 // local-state and dock invariants unchanged. Do not revalidate every view.
 if(action.type==='SetViewport'||action.type==='SetCanvasRect')return trusted?ownValidatedDocument(next):next;
 if(action.type==='UpdateViewState'){
  // The changed view sits two levels below the workspace root. Preserve the
  // whole-workspace JSON depth check for that view and reuse the frozen rest.
  assertJson(trusted?{view_instances:[next.view_instances[index]]}:next);
  return trusted?ownValidatedDocument(next):next;
 }
 const checked=parseWorkspace(next);
 return trusted?ownValidatedDocument(structuredClone(checked)):checked;
}
export type DomainIntent={status:'unsupported';reason:'DOMAIN_COMMAND_NOT_AVAILABLE';intent:{type:'copy_resource'|'delete_resource';source:ResourceRef;new_entity_id?:string;base_revision:number;idempotency_key:string}};
/** A request for a future domain adapter, never an executable CommandService command. */
export function buildDomainIntent(command:ResourceCommand):DomainIntent {
 assertJson(command);const common={resource:ResourceRefSchema,expectedRevision:RevisionSchema,idempotencyKey:IdSchema};
 const input=z.discriminatedUnion('type',[z.object({type:z.literal('CopyResource'),...common,new_entity_id:IdSchema}).strict(),z.object({type:z.literal('DeleteResource'),...common}).strict()]).parse(command);
 return{status:'unsupported',reason:'DOMAIN_COMMAND_NOT_AVAILABLE',intent:{type:input.type==='CopyResource'?'copy_resource':'delete_resource',source:input.resource,...(input.type==='CopyResource'?{new_entity_id:input.new_entity_id}:{}),base_revision:input.expectedRevision,idempotency_key:input.idempotencyKey}};
}
/** Fixed refs never follow a newer domain revision; live refs resolve without rewriting stored identity. */
export function resolveResourceRevision(ref:ResourceRef,currentRevision:number):number {ResourceRefSchema.parse(ref);RevisionSchema.parse(currentRevision);return ref.binding==='fixed'?ref.revision:currentRevision;}

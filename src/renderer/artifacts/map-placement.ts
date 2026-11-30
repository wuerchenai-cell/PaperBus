import{z}from'zod';
import{IdSchema,type ToolViewInstance}from'../../shared/workspace';
import{isProjectContext,type ProjectContext}from'../../shared/project-context';
import{CanonicalPaperMapSchema,type PaperMapRecord,type PaperMapApi}from'../../shared/map-artifact-api';
import{createCanvasTool}from'../workbench/placement';
import{resourceMapView}from'./MapArtifactHost';

export const MAP_DRAG_MIME='application/x-paperbus-map-artifact';
const Ticket=z.object({version:z.literal(1),mapId:IdSchema,paperVersionId:IdSchema,assetSha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
const Point=z.object({x:z.number().finite().min(-1e7).max(1e7),y:z.number().finite().min(-1e7).max(1e7)}).strict();
export function mapDragTicket(map:Pick<PaperMapRecord,'id'|'paper_version_id'|'asset_sha256'>){return JSON.stringify(Ticket.parse({version:1,mapId:map.id,paperVersionId:map.paper_version_id,assetSha256:map.asset_sha256}));}
export function parseMapDrag(raw:string){if(typeof raw!=='string'||raw.length>4096)throw Error('Invalid map drag size');return Ticket.parse(JSON.parse(raw));}
export type MapPlacementContext={instance:string;workspaceId:string;active:boolean;canvas:boolean;writable:boolean};
export type MapPlacementPort={context():MapPlacementContext;acquire(owner:string):boolean;release(owner:string):void;prepare():Promise<boolean>;append(view:ToolViewInstance):boolean;flush():Promise<void>};
type Api=Pick<PaperMapApi,'readPaperMap'>&{getProjectContext():Promise<ProjectContext>};
export type MapPlacementResult={status:'placed'|'pending_layout';viewId:string;message:string}|{status:'error';message:string};
function valid(c:MapPlacementContext){return c.active&&c.canvas&&c.writable&&Boolean(c.instance)&&Boolean(c.workspaceId);}

/** Read the canonical resource; only a new window is created, never another graph. */
export async function placeMapFromTicket(raw:string,point:{x:number;y:number},api:Api,port:MapPlacementPort):Promise<MapPlacementResult>{
 let owner:string|null=null;
 try{
  const ticket=parseMapDrag(raw),position=Point.parse(point),context={...port.context()};
  if(!valid(context))throw Error('Inactive canvas');
  const token='map-drop-'+crypto.randomUUID().replaceAll('-','');
  // Acquire before the first await, including before project identity is read.
  if(!port.acquire(token))return{status:'error',message:'正在保存、返回或处理其他操作；请完成后再拖放导图。'};
  owner=token;
  if(!await port.prepare())throw Error('Draft preparation refused');
  const project=await api.getProjectContext();if(!isProjectContext(project))throw Error('Project identity missing');
  const r=await api.readPaperMap({mapId:ticket.mapId,paperVersionId:ticket.paperVersionId,assetSha256:ticket.assetSha256});
  if(r.status!=='ready')throw Error('Map unavailable');
  const map=CanonicalPaperMapSchema.parse(r.map);
  if(map.id!==ticket.mapId||map.paper_version_id!==ticket.paperVersionId||map.asset_sha256!==ticket.assetSha256||map.lifecycle!=='active')throw Error('Map identity changed');
  const currentProject=await api.getProjectContext(),current=port.context();
  if(!isProjectContext(currentProject)||currentProject.path_key!==project.path_key||!valid(current)||current.instance!==context.instance||current.workspaceId!==context.workspaceId)throw Error('Workspace changed during read');
  const source={entity_id:ticket.paperVersionId,entity_type:'paper_version',binding:'fixed' as const,revision:1,paper_version_id:ticket.paperVersionId,asset_sha256:ticket.assetSha256},view=resourceMapView(createCanvasTool('pdf',position,source),map);
  if(!port.append(view))throw Error('Canvas refused placement');
  try{await port.flush();return{status:'placed',viewId:view.view_id,message:'导图视图已放在落点并保存；原图共享，窗口视野独立。'};}
  catch{return{status:'pending_layout',viewId:view.view_id,message:'导图视图已加入当前画布，布局保存尚未确认；保留此窗口，使用底部“重试布局保存”，不要重新拖放补开。'};}
 }catch{return{status:'error',message:'导图未放置：来源、项目或布局暂不可核对，请保留原成果，回到自由画布后重试。'};}
 finally{if(owner)port.release(owner);}
}

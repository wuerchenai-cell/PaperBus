import{z}from'zod';import{PackageMapReadingSchema}from'../../shared/package-map-reading';import{IdSchema,ViewportSchema,type ToolViewInstance,type Viewport}from'../../shared/workspace';import type{PaperAsset}from'../../shared/workspace-api';
import{CanonicalPaperMapSchema,type CanonicalPaperMapRecord,MapGraphSchema,PaperMapSchema,SavePaperMapSchema,type MapGraph,type PaperMapRecord,type PaperMapApi,type SavePaperMapRequest}from'../../shared/map-artifact-api';
import{GraphEditHistory,type GraphEditOptions}from'./GraphEditHistory';
export const MapBindingSchema=z.object({map_id:IdSchema,version:z.literal(1).optional()}).passthrough();
export const MapDraftSchema=z.object({version:z.literal(1),request:SavePaperMapSchema,latestGraph:MapGraphSchema}).strict();
export type MapDraft=z.infer<typeof MapDraftSchema>;
type Status='loading'|'ready'|'saving'|'error'|'conflict'|'read_only';
type HistoryAction={kind:'undo'|'redo';before:MapGraph;target:MapGraph};
type Entry={id:string;mapId:string;signature:string;source:{paperVersionId:string;assetSha256:string};record:CanonicalPaperMapRecord|null;draft:MapDraft|null;unknownDraft:unknown;status:Status;message:string;viewport:Viewport;viewportInitialized:boolean;loading:Promise<void>|null;running:Promise<void>|null;history:GraphEditHistory;historyAction:HistoryAction|null};
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b),object=(x:unknown):Record<string,any>=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,any>:{};
export function graphFromReadingMap(map:unknown):MapGraph{const{viewport,paper_version_id,asset_sha256,...graph}=object(map);return MapGraphSchema.parse(graph);}
/** Legacy non-default positions are user state. The historical unvisited
 * 36/36/1 seed is fitted once; new saves carry an explicit marker. */
function viewportInitialized(local:Record<string,any>){if(typeof local.map_viewport_initialized==='boolean')return local.map_viewport_initialized;const vp=ViewportSchema.safeParse(local.map_viewport);return vp.success&&(vp.data.x!==36||vp.data.y!==36||vp.data.zoom!==1);}
export function resourceMapView(view:ToolViewInstance,map:CanonicalPaperMapRecord):ToolViewInstance{return{...view,resource_refs:[...view.resource_refs.filter(r=>r.entity_type!=='paper_map'),{entity_id:map.id,entity_type:'paper_map',binding:'live',revision:map.revision,paper_version_id:map.paper_version_id,asset_sha256:map.asset_sha256}],local_state:{...object(view.local_state),mode:'canvas',package_map_reading:null,map_resource:{version:1,map_id:map.id},map_viewport:object(view.local_state).reading_map?.viewport??{x:36,y:36,zoom:1},map_viewport_initialized:Boolean(object(view.local_state).reading_map?.viewport),reading_map:{version:2,map_resource_id:map.id}}};}
/** One durable draft envelope per view. The first request remains frozen until ACK. */
export class MapArtifactHost{
 private entries=new Map<string,Entry>();private listeners=new Set<()=>void>();private version=0;
 constructor(private readonly api:Pick<PaperMapApi,'readPaperMap'|'savePaperMap'>,private readonly persist:(viewId:string,patch:Record<string,unknown>)=>boolean,private readonly beforeSend:()=>Promise<void>){}
 subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>this.listeners.delete(fn)};getSnapshot=()=>this.version;
 private changed(){this.version++;for(const fn of this.listeners)fn();}
 observe(views:readonly ToolViewInstance[],papers:readonly PaperAsset[]){
  let touched=false;const alive=new Set<string>();for(const view of views){const local=object(view.local_state);if(view.tool_type!=='pdf'||local.map_resource===undefined)continue;alive.add(view.view_id);const raw=object(local.map_resource),paper=papers.find(p=>p.paperVersionId===view.resource_refs.find(r=>r.entity_type==='paper_version')?.entity_id);let e=this.entries.get(view.view_id);
   const signature=JSON.stringify([raw,view.resource_refs,paper?.paperVersionId,paper?.sha256]);
   if(e&&e.signature===signature){const vp=ViewportSchema.safeParse(local.map_viewport);if(vp.success&&!same(e.viewport,vp.data)){e.viewport=vp.data;touched=true;}const initialized=viewportInitialized(local);if(e.viewportInitialized!==initialized){e.viewportInitialized=initialized;touched=true;}continue;}
   const vp=ViewportSchema.safeParse(local.map_viewport),binding=MapBindingSchema.safeParse(raw);e={id:view.view_id,mapId:String(raw.map_id??''),signature,source:{paperVersionId:paper?.paperVersionId??'',assetSha256:paper?.sha256??''},record:null,draft:null,unknownDraft:null,status:'loading',message:'',viewport:vp.success?vp.data:{x:36,y:36,zoom:1},viewportInitialized:viewportInitialized(local),loading:null,running:null,history:new GraphEditHistory(),historyAction:null};this.entries.set(e.id,e);touched=true;
   const ref=view.resource_refs.find(r=>r.entity_type==='paper_map');if(!binding.success||!paper||ref?.entity_id!==e.mapId||view.resource_refs.find(r=>r.entity_type==='paper_version')?.asset_sha256!==paper.sha256){e.status='read_only';e.message='导图绑定或版本无法核对，原窗口记录只读保留。';e.unknownDraft=local.map_draft??null;continue;}
   if(local.map_draft!==undefined&&local.map_draft!==null){const d=MapDraftSchema.safeParse(local.map_draft);if(!d.success||d.data.request.mapId!==e.mapId||d.data.request.paperVersionId!==e.source.paperVersionId||d.data.request.assetSha256!==e.source.assetSha256){e.status='read_only';e.unknownDraft=local.map_draft;e.message='本地导图稿格式无法核对，原稿只读保留。';continue;}e.draft=d.data;}
   e.loading=this.load(e).finally(()=>{e!.loading=null;this.changed();});
  }
  for(const[id,e]of this.entries)if(!alive.has(id)&&!e.draft&&!e.unknownDraft&&!e.running){this.entries.delete(id);touched=true;}if(touched)this.changed();
 }
 private async load(e:Entry){try{const r=await this.api.readPaperMap({...e.source,mapId:e.mapId});if(!('map'in r))throw Error(r.message);const map=CanonicalPaperMapSchema.parse(r.map);if(map.id!==e.mapId||map.paper_version_id!==e.source.paperVersionId||map.asset_sha256!==e.source.assetSha256)throw Error('导图来源不符，原稿保留。');if('ai_from'in map&&e.draft)throw Error('AI图不接受旧v1编辑稿，原稿保留。');e.record=map;e.status=e.draft?'error':'ready';e.message=e.draft?'已恢复本地未确认稿，请重试原请求或查看本地副本。':'';}catch(error){e.status='read_only';e.message=String((error as Error).message||error);}}
 get(id:string){const e=this.entries.get(id),ready=Boolean(e&&e.record&&e.status==='ready'&&!e.draft&&!e.unknownDraft&&!e.running&&!e.loading&&!e.historyAction);return{status:e?.status??'loading',message:e?.message??'',record:e?.record??null,draft:e?.draft??null,hasLocalCopy:Boolean(e?.draft||e?.unknownDraft),graph:e?.draft?.latestGraph??e?.record?.graph??null,history:{canUndo:Boolean(ready&&e!.record!.graph.version===1&&e!.history.canUndo(e!.record!.graph)),canRedo:Boolean(ready&&e!.record!.graph.version===1&&e!.history.canRedo(e!.record!.graph)),undoCount:e?.history.undoCount??0,redoCount:e?.history.redoCount??0,pending:Boolean(e?.historyAction),message:e?.history.message??''}};}
 viewport(id:string){return this.entries.get(id)?.viewport??{x:36,y:36,zoom:1};}
 viewportInitialized(id:string){return this.entries.get(id)?.viewportInitialized??false;}
 hasBinding(id:string){return this.entries.has(id);}
 canRemove(id:string){const e=this.entries.get(id);return !e||!e.draft&&!e.unknownDraft&&!e.running&&!e.loading;}
 private storeDraft(e:Entry){return this.persist(e.id,{map_draft:e.draft?structuredClone(e.draft):null});}
 private request(e:Entry,graph:MapGraph,revision:number):SavePaperMapRequest{return{...e.source,mapId:e.mapId,expectedRevision:revision,requestId:'map_edit_'+crypto.randomUUID().replaceAll('-',''),updatedAt:new Date().toISOString(),graph:structuredClone(graph)};}
 update(id:string,raw:unknown,options:GraphEditOptions={}):boolean{return this.applyUpdate(id,raw,options);}
 undo(id:string){return this.historyUpdate(id,'undo');}
 redo(id:string){return this.historyUpdate(id,'redo');}
 private historyUpdate(id:string,kind:'undo'|'redo'){
  const e=this.entries.get(id),state=this.get(id);if(!e?.record||e.record.graph.version!==1||!(kind==='undo'?state.history.canUndo:state.history.canRedo))return false;
  const target=kind==='undo'?e.history.undoTarget(e.record.graph):e.history.redoTarget(e.record.graph);if(!target)return false;
  return this.applyUpdate(id,{...target,paper_version_id:e.source.paperVersionId,asset_sha256:e.source.assetSha256,viewport:e.viewport},{},{kind,before:structuredClone(e.record.graph),target});
 }
 private applyUpdate(id:string,raw:unknown,options:GraphEditOptions,action?:HistoryAction):boolean{
  const e=this.entries.get(id);if(!e||!e.record||e.record.graph.version!==1||e.status==='loading'||e.status==='read_only')return false;
  try{const value=object(raw);if(value.paper_version_id!==e.source.paperVersionId||value.asset_sha256!==e.source.assetSha256)throw Error('MAP_SOURCE_MISMATCH');const graph=graphFromReadingMap(raw),viewport=ViewportSchema.parse(value.viewport);
   const previous=e.draft?.latestGraph??e.record.graph;if(e.historyAction&&!same(graph,previous))return false;
   if(!same(viewport,e.viewport)){if(!this.persist(id,{map_viewport:viewport}))throw Error('导图视野保存未确认。');e.viewport=viewport;}
   if(same(graph,previous)){this.changed();return true;}
   e.draft=e.draft?{...e.draft,latestGraph:structuredClone(graph)}:{version:1,request:this.request(e,graph,e.record.revision),latestGraph:structuredClone(graph)};
   if(action)e.historyAction=action;else e.history.record(previous,graph,options.historyGroup);
   if(!this.storeDraft(e))throw Error('本地导图稿保存未确认，窗口暂不能关闭。');this.changed();if(e.status!=='error'&&e.status!=='conflict')this.start(e);return true;
  }catch(error){e.status='error';e.message=String((error as Error).message||error);this.changed();return false;}
 }
 private start(e:Entry){if(e.running||e.loading||!e.draft||e.status==='read_only'||e.status==='loading')return;e.status='saving';e.message='';e.running=this.drain(e).finally(()=>{e.running=null;this.changed();});this.changed();}
 private async drain(e:Entry){while(e.draft){const request=structuredClone(e.draft.request);try{await this.beforeSend();const r=await this.api.savePaperMap(request);if(r.status==='error'||r.status==='conflict'){e.status=r.status;e.message=r.message;return;}if(r.status!=='saved'||r.acknowledgedRevision!==request.expectedRevision+1)throw Error('导图保存回执无法核对，原请求和本地稿保留。');const map=PaperMapSchema.parse(r.map);if(map.id!==e.mapId||map.paper_version_id!==e.source.paperVersionId||map.asset_sha256!==e.source.assetSha256||map.revision<r.acknowledgedRevision)throw Error('导图回执来源或修订无法核对。');
    e.record=map;for(const other of this.entries.values())if(other.mapId===e.mapId&&other!==e&&!other.draft&&!other.unknownDraft&&other.status!=='read_only'&&same(other.source,e.source)){if(other.record&&!same(other.record.graph,map.graph))other.history.clear('另一窗口已更新此图，本窗口旧撤销记录已失效。');other.record=map;other.status='ready';other.message='';}
    const latest=e.draft.latestGraph,old=e.draft;e.draft=same(latest,request.graph)?null:{version:1,request:this.request(e,latest,r.acknowledgedRevision),latestGraph:latest};if(!this.storeDraft(e)){e.draft=old;throw Error('导图已提交，但窗口草稿确认尚未落盘，请保留窗口重试。');}
    if(e.historyAction){const action=e.historyAction;if(same(map.graph,action.target)&&map.revision===r.acknowledgedRevision){if(action.kind==='undo')e.history.acceptUndo(action.before);else e.history.acceptRedo(action.before);}else e.history.clear('已收到更晚的图版本，旧撤销记录已失效。');e.historyAction=null;}else if(!e.draft&&!same(map.graph,request.graph))e.history.clear('已收到更晚的图版本，旧撤销记录已失效。');
    e.status=e.draft?'saving':'ready';e.message='';this.changed();
   }catch(error){e.status='error';e.message=String((error as Error).message||error);return;}}
 }
 async retry(id:string){const e=this.entries.get(id);if(!e||e.status==='read_only')return;this.start(e);await e.running;}
 async ready(){for(let i=0;i<100;i++){const jobs=[...this.entries.values()].flatMap(e=>[e.loading,e.running]).filter((x):x is Promise<void>=>Boolean(x));if(!jobs.length)return;await Promise.all(jobs);}throw Error('Map work did not settle');}
 async flush(){return[...this.entries.values()].every(e=>!e.draft&&(!e.unknownDraft||e.status==='read_only')&&!e.running&&!e.loading);}
 setViewport(id:string,raw:unknown){const e=this.entries.get(id);if(!e?.record||e.status!=='ready'||e.draft||e.unknownDraft)return false;try{const vp=ViewportSchema.parse(raw);if(!this.persist(id,{map_viewport:vp,map_viewport_initialized:true}))return false;e.viewport=vp;e.viewportInitialized=true;this.changed();return true;}catch{return false;}}
 setReading(id:string,raw:unknown){const e=this.entries.get(id);if(!e?.record||e.record.graph.version!==3||e.status!=='ready'||e.draft||e.unknownDraft)return false;const p=PackageMapReadingSchema.safeParse(raw);if(!p.success||p.data.map_id!==e.mapId||p.data.selected_node_id!==null&&!e.record.graph.nodes.some(n=>n.id===p.data.selected_node_id))return false;return this.persist(id,{package_map_reading:p.data});}
 localCopy(id:string){const e=this.entries.get(id);return JSON.stringify({format:'paperbus-local-map-copy',source:e?.source,map_id:e?.mapId,draft:e?.draft??e?.unknownDraft??null},null,2);}
 async useSaved(id:string){const e=this.entries.get(id);if(!e||e.running||e.loading||e.unknownDraft)return false;let accepted=false;e.status='loading';e.loading=(async()=>{try{const r=await this.api.readPaperMap({...e.source,mapId:e.mapId});if(!('map'in r))throw Error(r.message);const map=PaperMapSchema.parse(r.map);if(map.id!==e.mapId||map.paper_version_id!==e.source.paperVersionId||map.asset_sha256!==e.source.assetSha256)throw Error('导图来源无法核对。');const old=e.draft;e.draft=null;if(!this.storeDraft(e)){e.draft=old;throw Error('草稿替换尚未落盘。');}e.record=map;e.history.clear('已使用保存版本，旧撤销记录已清除。');e.historyAction=null;e.status='ready';e.message='';accepted=true;}catch{e.status='error';e.message='已保存版本暂时无法读取或替换，本地导图稿保留，请稍后重试。';}})().finally(()=>{e.loading=null;this.changed();});this.changed();await e.loading;return accepted;}
}

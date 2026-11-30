import type{ToolViewInstance,ViewCommand}from'../../shared/workspace';
import type{PaperAsset}from'../../shared/workspace-api';
import type{CanonicalPaperMapRecord,PaperMapApi}from'../../shared/map-artifact-api';
import{readEvidenceMap}from'../reading/evidence-map';
import{MapBindingSchema,resourceMapView}from'./MapArtifactHost';
export interface MapBindingPreparation{
 selected:CanonicalPaperMapRecord;
 current:()=>{view:ToolViewInstance;paper:PaperAsset}|null;
 canSwitch:(view:ToolViewInstance)=>boolean;
 prepareNotes:()=>Promise<boolean>;
 acquire:(owner:string)=>boolean;
 release:(owner:string)=>void;
 api:Pick<PaperMapApi,'readPaperMap'>;
 flush:()=>Promise<void>;
 command:(command:ViewCommand)=>boolean;
}
function requireCurrent(p:MapBindingPreparation,expected?:{id:string;paper:string;sha:string;binding:string|null}){
 const state=p.current();if(!state||state.view.tool_type!=='pdf'||(state.view.local_state as Record<string,unknown>).mode!=='canvas')throw Error('原阅读窗口已关闭或模式已变化，未切换导图。');
 const source=state.view.resource_refs.find(r=>r.entity_type==='paper_version');if(!source||source.entity_id!==state.paper.paperVersionId||source.asset_sha256!==state.paper.sha256)throw Error('此窗口的论文来源无法核对，原绑定保持。');
 if(expected&&(state.view.view_id!==expected.id||state.paper.paperVersionId!==expected.paper||state.paper.sha256!==expected.sha))throw Error('准备期间论文来源已变化，未使用旧选择切换。');
 const local=state.view.local_state as Record<string,unknown>;
 if(expected&&((local.map_resource as {map_id?:string}|undefined)?.map_id??null)!==expected.binding)throw Error('此窗口已有较新的绑定，未使用等待中的旧选择覆盖；请核对当前导图。');
 if(local.map_resource!==undefined){if(!MapBindingSchema.safeParse(local.map_resource).success)throw Error('当前导图绑定格式无法核对，请保留此窗口，另开视图查看成果。');}
 else{const old=readEvidenceMap(state.view,state.paper);if(old.status!=='ready'||!old.document)throw Error('窗口原图格式无法核对，原记录保持，请先处理原图。');if(old.document.nodes.length||old.document.edges.length)throw Error('窗口原图有内容，请先点“登记为独立导图”，保留原图入口后再切换。');}
 if(!p.canSwitch(state.view))throw Error('当前导图仍有未确认稿或正在读取，请保留窗口并先处理保存回执。');return state;
}
/** Reuse the existing atomic binding command; never copy or coerce graph provenance. */
export async function bindExistingMap(p:MapBindingPreparation):Promise<void>{
 const before=requireCurrent(p),expected={id:before.view.view_id,paper:before.paper.paperVersionId,sha:before.paper.sha256,binding:(before.view.local_state as Record<string,any>).map_resource?.map_id??null},chosen=p.selected;
 if(chosen.lifecycle!=='active'||chosen.paper_version_id!==expected.paper||chosen.asset_sha256!==expected.sha)throw Error('所选导图不属于此论文版本，原绑定保持。');
 if((before.view.local_state as Record<string,any>).map_resource?.map_id===chosen.id)return;
 if(!await p.prepareNotes())throw Error('笔记输入或草稿尚未确认，请保留内容后重试。');requireCurrent(p,expected);
 const owner='map-bind-'+crypto.randomUUID();if(!p.acquire(owner))throw Error('请先确认进行中的保存或采用回执，再切换导图。');
 try{await p.flush();requireCurrent(p,expected);const result=await p.api.readPaperMap({paperVersionId:expected.paper,assetSha256:expected.sha,mapId:chosen.id});if(result.status!=='ready'||!('map'in result))throw Error('所选导图读取未确认，当前图保持，请刷新目录后重试。');const map=result.map;
  if(map.id!==chosen.id||map.lifecycle!=='active'||map.paper_version_id!==expected.paper||map.asset_sha256!==expected.sha)throw Error('导图来源或身份已变化，原绑定保持。');const latest=requireCurrent(p,expected);if((latest.view.local_state as Record<string,any>).map_resource?.map_id===chosen.id)return;
  const bound=resourceMapView(latest.view,map),resource=bound.resource_refs.find(r=>r.entity_type==='paper_map')!;if(!p.command({type:'BindMapResource',view_id:latest.view.view_id,resource,viewport:(bound.local_state as Record<string,any>).map_viewport}))throw Error('导图绑定未被接受，当前现场保持，请稍后重试。');
  try{await p.flush();}catch{throw Error('导图绑定保存回执尚未确认，请保留当前窗口，从布局状态重试保存；原成果文件保持。');}
 }finally{p.release(owner);}
}

import type{PaperAsset}from'../../shared/workspace-api';
import{ToolViewInstanceSchema,type ToolViewInstance}from'../../shared/workspace';
export function checkedImageSource(view:ToolViewInstance,paper:PaperAsset|null){
 const source=paper?.source,pv=view.resource_refs.find(r=>r.entity_type==='paper_version'),original=view.resource_refs.find(r=>r.entity_type==='asset');
 if(view.tool_type!=='image'||!paper||!source||source.status!=='ready'||!['png','jpeg'].includes(source.format)||pv?.entity_id!==paper.paperVersionId||pv.asset_sha256!==paper.sha256||original?.entity_id!==source.assetId||original.asset_sha256!==source.sha256)throw Error('IMAGE_ORIGINAL_BINDING_UNAVAILABLE');return source;
}
export function imageResourceView(paper:PaperAsset,point:{x:number;y:number}):ToolViewInstance{
 const s=paper.source;if(!s||s.status!=='ready'||!['png','jpeg'].includes(s.format))throw Error('NOT_IMAGE_ORIGINAL');
 return ToolViewInstanceSchema.parse({view_id:'view_'+crypto.randomUUID().replaceAll('-',''),tool_type:'image',tool_version:'1.0.0',state_version:1,resource_refs:[{entity_id:paper.paperVersionId,entity_type:'paper_version',binding:'fixed',revision:1,paper_version_id:paper.paperVersionId,asset_sha256:paper.sha256},{entity_id:s.assetId,entity_type:'asset',binding:'fixed',revision:1,asset_sha256:s.sha256}],rect:{x:point.x,y:point.y,width:560,height:460},z_order:1,local_state:{image_scale:1,fit_mode:'fit',scroll_left:0,scroll_top:0}});
}

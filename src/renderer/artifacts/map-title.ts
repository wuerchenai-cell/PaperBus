import type{ToolViewInstance}from'../../shared/workspace';
type TitleRecord={id:string;title:string;paper_version_id:string;asset_sha256:string};
/** Keep a stale host record from labelling another paper or map instance. */
export function boundMapTitle(view:ToolViewInstance,record:TitleRecord|null|undefined):string|null{
 if(view.tool_type!=='pdf'||!record)return null;
 const binding=(view.local_state as Record<string,unknown>).map_resource,papers=view.resource_refs.filter(r=>r.entity_type==='paper_version');
 if(!binding||typeof binding!=='object'||Array.isArray(binding)||papers.length!==1)return null;
 if((binding as Record<string,unknown>).map_id!==record.id||papers[0].entity_id!==record.paper_version_id||papers[0].asset_sha256!==record.asset_sha256)return null;
 return record.title.trim()||null;
}

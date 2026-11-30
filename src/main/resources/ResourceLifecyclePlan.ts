import type{Entity,Snapshot}from'../store/VaultStore';import type{ReferenceGraph}from'./ResourceReferenceGraph';import type{ReferenceResource}from'../../shared/resource-reference-api';
/** Package membership is not proof of exclusive ownership. Keep changed user notes
 * and anything referenced outside this plan. Files/assets are never purged here. */
export function packageLifecyclePlan(snapshot:Snapshot,graph:ReferenceGraph,resource:ReferenceResource,target:string,deletedMembers:ReadonlySet<string>=new Set()){
 const pack=snapshot.entities[resource.id];if(pack?.entity_type!=='reading_package')return null;
 const candidate=new Set<string>();if(pack.origin==='agent_package'||target!=='deleted'){
 for(const id of pack.paper_version_ids??[])candidate.add(id);for(const item of pack.items??[])if(item.resource_ref)candidate.add(item.resource_ref.entity_id);
 for(const id of [...candidate]){const e=snapshot.entities[id];if(e?.entity_type==='paper_artifact'&&e.note_id)candidate.add(e.note_id);}
 }
 const all=[...candidate].map(id=>graph.resources.find(r=>r.id===id)).filter((r):r is ReferenceResource=>!!r);const selected=new Set<string>();
 for(const r of all){const e=snapshot.entities[r.id];if(target==='deleted'){if(r.lifecycle==='deleted'||e.entity_type==='asset')continue;if(e.entity_type==='note'&&(!e.package_import||e.revision!==1))continue;selected.add(r.id);}else if(r.lifecycle==='deleted'&&deletedMembers.has(r.id))selected.add(r.id);}
 if(target==='deleted'){let changed=true;while(changed){changed=false;for(const id of [...selected]){const external=(graph.uses.get(id)??[]).some(use=>!use.frozen&&use.category!=='external_task'&&use.category!=='view'&&!(use.category==='canonical'&&(use.ownerState==='deleted'||use.ownerId===id||use.ownerId===resource.id||selected.has(use.ownerId))));if(external){selected.delete(id);changed=true;}}}}
 const related=all.filter(r=>selected.has(r.id)).sort((a,b)=>a.id.localeCompare(b.id));const retained=all.filter(r=>!selected.has(r.id));return{related,retained};
}

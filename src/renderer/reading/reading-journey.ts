import type{ResourceLibrarySnapshot}from'../../shared/resource-library-api';
import type{ReadingCatalogItem,ResourceOpenRequest}from'../../shared/reading-package-api';
export type ReadingGoal='overview'|'method'|'evidence';
export type JourneyRole='original'|'skim'|'deep'|'map'|'interactive_html';
export interface JourneyStep{role:JourneyRole;label:string;question:string;choices:{title:string;context:string;request:ResourceOpenRequest}[];request?:ResourceOpenRequest}
const info:Record<JourneyRole,[string,string]>={original:['原文','作者实际说了什么？随时回到原文核对。'],skim:['粗读','解决什么问题，核心想法和证据是什么？'],deep:['细读','关键步骤为什么成立，需要哪些条件？'],map:['概念图','概念和步骤怎样连接，下一步看哪里？'],interactive_html:['交互讲解','哪里难以想象？通过分步图解或操作理解机制。']};
export function readingJourney(snapshot:ResourceLibrarySnapshot,paperId:string,goal:ReadingGoal):JourneyStep[]{
 const order:JourneyRole[]=goal==='overview'?['skim','original','map','deep','interactive_html']:goal==='evidence'?['original','deep','skim','map','interactive_html']:['skim','deep','interactive_html','map','original'];
 const all=[...snapshot.packages.flatMap(p=>p.items.map(item=>({item,packageId:p.id,context:(p.title||'资料包')+(p.source_bundle_revision?' · 修订 '+p.source_bundle_revision:'')}))),...snapshot.legacy.map(item=>({item,packageId:undefined,context:'独立成果'}))];
 return order.map(role=>{const seen=new Set<string>(),choices:JourneyStep['choices']=[];for(const{item,packageId,context}of all){const ref=item.resource_ref;if(item.role!==role||item.state!=='available'||!item.paper_version_ids.includes(paperId)||!ref)continue;const live=snapshot.resources.find(r=>r.entity_id===ref.entity_id&&r.entity_type===ref.entity_type&&r.paper_version_ids.includes(paperId));if(!live||seen.has(ref.entity_type+':'+ref.entity_id))continue;seen.add(ref.entity_type+':'+ref.entity_id);choices.push({title:item.title,context,request:{...(packageId?{packageId}:{}),resource:{...ref,revision:live.revision},paperVersionId:paperId,intent:'open'}});}const[label,question]=info[role];return{role,label,question,choices,...(choices[0]?{request:choices[0].request}:{})};});
}

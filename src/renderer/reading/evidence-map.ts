import{z}from'zod';
import{assertJson,IdSchema,ViewportSchema,type ToolViewInstance,type ViewCommand}from'../../shared/workspace';
import type{PaperAsset}from'../../shared/workspace-api';
import type{EvidenceRecord}from'../../shared/evidence-api';
import{sourceAnchorForView}from'../evidence/source-view';

const coordinate=z.number().finite().min(-1e7).max(1e7);
const Card=z.object({id:IdSchema,evidence_id:IdSchema,x:coordinate,y:coordinate,width:z.number().finite().min(240).max(1e5),height:z.number().finite().min(140).max(1e5)}).passthrough();
export const RelationKind=z.enum(['related','supports','contradicts']);
const Link=z.object({id:IdSchema,source:IdSchema,target:IdSchema,kind:RelationKind,origin:z.literal('user'),review_status:z.literal('unverified'),source_evidence_ids:z.tuple([IdSchema,IdSchema])}).passthrough();
const MapSchema=z.object({version:z.literal(1),paper_version_id:IdSchema,asset_sha256:z.string().regex(/^[a-f0-9]{64}$/),nodes:z.array(Card),edges:z.array(Link),viewport:ViewportSchema}).passthrough().superRefine((m,ctx)=>{
 const nodes=new Map(m.nodes.map(n=>[n.id,n]));
 if(nodes.size!==m.nodes.length||new Set(m.edges.map(e=>e.id)).size!==m.edges.length)ctx.addIssue({code:'custom',message:'Duplicate map identity'});
 for(const e of m.edges){const a=nodes.get(e.source),b=nodes.get(e.target);if(!a||!b||a===b||e.source_evidence_ids[0]!==a.evidence_id||e.source_evidence_ids[1]!==b.evidence_id)ctx.addIssue({code:'custom',message:'Invalid source relation'});}
});
export type EvidenceMap=z.infer<typeof MapSchema>;
export type EvidenceMapCard=z.infer<typeof Card>;
export type MapRelationKind=z.infer<typeof RelationKind>;
const object=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
function bound(owner:ToolViewInstance,paper:PaperAsset){const r=owner.resource_refs.find(r=>r.entity_type==='paper_version');return owner.tool_type==='pdf'&&r?.entity_id===paper.paperVersionId&&(!r.paper_version_id||r.paper_version_id===paper.paperVersionId)&&r.asset_sha256===paper.sha256;}
function source(record:EvidenceRecord,paper:PaperAsset){return record.lifecycle==='active'&&Boolean(sourceAnchorForView(record.anchor,paper,record.anchor.page_index));}
function valid(map:EvidenceMap,paper?:PaperAsset){assertJson(map);const result=MapSchema.parse(map);if(paper&&(result.paper_version_id!==paper.paperVersionId||result.asset_sha256!==paper.sha256))throw Error('MAP_PAPER_MISMATCH');return result;}
export function readEvidenceMap(owner:ToolViewInstance,paper:PaperAsset|null):{status:'ready'|'future'|'invalid'|'unavailable';document?:EvidenceMap}{
 if(!paper||!bound(owner,paper))return{status:'unavailable'};
 const raw=object(owner.local_state).reading_map;
 if(raw===undefined)return{status:'ready',document:{version:1,paper_version_id:paper.paperVersionId,asset_sha256:paper.sha256,nodes:[],edges:[],viewport:{x:36,y:36,zoom:1}}};
 try{assertJson(raw);if(typeof object(raw).version==='number'&&Number(object(raw).version)>1)return{status:'future'};const doc=valid(raw as EvidenceMap,paper);return{status:'ready',document:doc};}catch{return{status:'invalid'};}
}
export function appendEvidenceCard(map:EvidenceMap,record:EvidenceRecord,paper:PaperAsset,id:string,position:{x:number;y:number}):EvidenceMap{
 const doc=valid(map,paper);if(!source(record,paper)||doc.nodes.some(n=>n.id===id))throw Error('MAP_SOURCE_MISMATCH');
 return valid({...doc,nodes:[...doc.nodes,{id,evidence_id:record.id,...position,width:300,height:180}]});
}
export function linkEvidenceCards(map:EvidenceMap,sourceId:string,targetId:string,kind:MapRelationKind,id:string):EvidenceMap{
 const doc=valid(map),a=doc.nodes.find(n=>n.id===sourceId),b=doc.nodes.find(n=>n.id===targetId);if(!a||!b||a===b||doc.edges.some(e=>e.id===id))throw Error('MAP_LINK_MISMATCH');
 return valid({...doc,edges:[...doc.edges,{id,source:sourceId,target:targetId,kind,origin:'user',review_status:'unverified',source_evidence_ids:[a.evidence_id,b.evidence_id]}]});
}
export function moveEvidenceCard(map:EvidenceMap,id:string,rect:Partial<Pick<EvidenceMapCard,'x'|'y'|'width'|'height'>>):EvidenceMap{
 const doc=valid(map);if(!doc.nodes.some(n=>n.id===id))throw Error('MAP_CARD_MISSING');return valid({...doc,nodes:doc.nodes.map(n=>n.id===id?{...n,...rect}:n)});
}
export function removeEvidenceCards(map:EvidenceMap,ids:readonly string[]):EvidenceMap{const doc=valid(map),removed=new Set(ids);return valid({...doc,nodes:doc.nodes.filter(n=>!removed.has(n.id)),edges:doc.edges.filter(e=>!removed.has(e.source)&&!removed.has(e.target))});}
export function mapViewCommand(owner:ToolViewInstance,map:EvidenceMap):Extract<ViewCommand,{type:'UpdateViewState'}>{
 const doc=valid(map),r=owner.resource_refs.find(r=>r.entity_type==='paper_version');if(owner.tool_type!=='pdf'||r?.entity_id!==doc.paper_version_id||r.asset_sha256!==doc.asset_sha256)throw Error('MAP_OWNER_MISMATCH');
 return{type:'UpdateViewState',view_id:owner.view_id,local_state:{...object(owner.local_state),reading_map:doc}};
}
export function resolveEvidenceCard(card:EvidenceMapCard,records:readonly EvidenceRecord[],paper:PaperAsset):EvidenceRecord|null{return records.find(r=>r.id===card.evidence_id&&source(r,paper))??null;}

/** File exchange and preview contracts only. These are not canonical paper_map v1. */
import {z} from 'zod';
import {IdSchema,RevisionSchema} from './workspace';

export const AI_MAP_TASK_MAX_BYTES=2*1024*1024;
export const AI_MAP_RESULT_MAX_BYTES=512*1024;
export const AI_MAP_MAX_EVIDENCE=200;
export const AI_MAP_MAX_EDGES=500;
const sha=z.string().regex(/^[a-f0-9]{64}$/);
const commit=z.string().regex(/^c_[a-f0-9]{32}$/);
const page=z.number().int().min(0).max(99999);
const text=(max:number)=>z.string().min(1).max(max).refine(s=>s.trim().length>0,'blank text');
export const AiMapEvidenceSchema=z.object({
 id:IdSchema,revision:RevisionSchema,object_sha256:sha,anchor_sha256:sha,
 page_index:page,quote:z.string().max(4000),
}).strict();
export const AiMapExportOptionsSchema=z.object({
 paperVersionId:IdSchema,assetSha256:sha,
 evidenceIds:z.array(IdSchema).min(1).max(AI_MAP_MAX_EVIDENCE).refine(ids=>new Set(ids).size===ids.length,'duplicate evidence'),
 requestId:IdSchema,instruction:text(8000),createdAt:z.string().datetime({offset:true}),
}).strict();
export const AiMapTaskSchema=z.object({
 format:z.literal('paperbus_ai_map_task'),version:z.literal(1),request_id:IdSchema,
 paper_version_id:IdSchema,asset_sha256:sha,original_sha256:sha,
 source_commit_id:commit,source_store_revision:RevisionSchema,
 created_at:z.string().datetime({offset:true}),file_name:text(255),page_count:z.number().int().min(1).max(100000),
 source_pdf:z.literal('source.pdf'),instruction:text(8000),
 evidence:z.array(AiMapEvidenceSchema).min(1).max(AI_MAP_MAX_EVIDENCE),
}).strict().superRefine((t,c)=>{
 if(new Set(t.evidence.map(e=>e.id)).size!==t.evidence.length)c.addIssue({code:'custom',message:'duplicate evidence'});
 if(t.evidence.some(e=>e.page_index>=t.page_count))c.addIssue({code:'custom',message:'page outside source'});
});
const kind=z.enum(['related','supports','contradicts']);
const resultNode=z.object({id:IdSchema,evidence_id:IdSchema,label:text(300)}).strict();
const resultEdge=z.object({id:IdSchema,source:IdSchema,target:IdSchema,kind,
 origin:z.literal('ai_candidate'),review_status:z.literal('unverified'),reason:text(2000),
}).strict();
export const AiMapResultSchema=z.object({
 format:z.literal('paperbus_ai_map_result'),version:z.literal(1),request_id:IdSchema,
 task_sha256:sha,paper_version_id:IdSchema,asset_sha256:sha,title:text(300),
 source_kind:z.literal('ai_candidate'),verification:z.literal('unreviewed'),
 nodes:z.array(resultNode).min(1).max(AI_MAP_MAX_EVIDENCE),edges:z.array(resultEdge).max(AI_MAP_MAX_EDGES),
}).strict().superRefine((r,c)=>{
 const nodes=new Set(r.nodes.map(n=>n.id));
 if(nodes.size!==r.nodes.length||new Set(r.edges.map(e=>e.id)).size!==r.edges.length)c.addIssue({code:'custom',message:'duplicate graph identity'});
 if(new Set(r.nodes.map(n=>n.evidence_id)).size!==r.nodes.length)c.addIssue({code:'custom',message:'one candidate card per source excerpt'});
 for(const e of r.edges)if(e.source===e.target||!nodes.has(e.source)||!nodes.has(e.target))c.addIssue({code:'custom',message:'invalid relation endpoint'});
});
const coord=z.number().finite().min(-1e7).max(1e7);
/** The distinct version prevents an accidental AI -> user coercion through v1 saves. */
export const AiMapDraftGraphSchema=z.object({
 version:z.literal(2),nodes:z.array(z.object({id:IdSchema,evidence_id:IdSchema,label:text(300),
  x:coord,y:coord,width:z.number().finite().min(240).max(1e5),height:z.number().finite().min(140).max(1e5),
 }).strict()).min(1).max(AI_MAP_MAX_EVIDENCE),
 edges:z.array(resultEdge.extend({source_evidence_ids:z.tuple([IdSchema,IdSchema])}).strict()).max(AI_MAP_MAX_EDGES),
}).strict().superRefine((g,c)=>{
 const nodes=new Map(g.nodes.map(n=>[n.id,n]));
 if(nodes.size!==g.nodes.length||new Set(g.edges.map(e=>e.id)).size!==g.edges.length)c.addIssue({code:'custom',message:'duplicate graph identity'});
 if(new Set(g.nodes.map(n=>n.evidence_id)).size!==g.nodes.length)c.addIssue({code:'custom',message:'one candidate card per source excerpt'});
 for(const e of g.edges){const a=nodes.get(e.source),b=nodes.get(e.target);
  if(!a||!b||a===b||a.evidence_id!==e.source_evidence_ids[0]||b.evidence_id!==e.source_evidence_ids[1])c.addIssue({code:'custom',message:'invalid evidence relation'});
 }
});
export const AiMapProvenanceSchema=z.object({
 version:z.literal(1),kind:z.literal('ai_evidence_map_candidate'),request_id:IdSchema,
 task_sha256:sha,result_sha256:sha,paper_version_id:IdSchema,asset_sha256:sha,original_sha256:sha,
 source_commit_id:commit,source_store_revision:RevisionSchema,
 evidence:z.array(AiMapEvidenceSchema.omit({quote:true})).min(1).max(AI_MAP_MAX_EVIDENCE),
 layout:z.literal('ai-evidence-grid@1'),initial_graph_sha256:sha,
}).strict();
export const AiMapCandidateSchema=z.object({
 id:IdSchema,title:text(300),canonical_write_allowed:z.literal(false),
 source_kind:z.literal('ai_candidate'),verification:z.literal('unreviewed'),
 graph:AiMapDraftGraphSchema,provenance:AiMapProvenanceSchema,
}).strict();
export type AiMapTask=z.infer<typeof AiMapTaskSchema>;
export type AiMapResult=z.infer<typeof AiMapResultSchema>;
export type AiMapExportOptions=z.infer<typeof AiMapExportOptionsSchema>;
export type AiMapCandidate=z.infer<typeof AiMapCandidateSchema>;

import {z} from 'zod';
import {IdSchema,RevisionSchema} from './workspace';
import {SourceLocationSchema,ReadingGraphSchema,type ReadingGraphExchangeV1} from './reading-package-api';
import {PackageImportOriginSchema} from './package-import-api';
const text=(max:number)=>z.string().min(1).max(max),sha=z.string().regex(/^[a-f0-9]{64}$/);
/** Distinct graph version preserves coarse page/section/line citations. It never
 * invents evidence_id or page rectangles to impersonate the excerpt graph. */
export const PackageMapGraphSchema=z.object({version:z.literal(3),nodes:z.array(z.object({id:IdSchema,label:text(1000),kind:z.enum(['concept','question','finding']),sources:z.array(SourceLocationSchema).max(1000),x:z.number().finite(),y:z.number().finite(),width:z.literal(320),height:z.literal(200)}).strict()).min(1).max(256),edges:z.array(z.object({id:IdSchema,source:IdSchema,target:IdSchema,kind:z.enum(['related','supports','contradicts']),reason:text(2000),sources:z.array(SourceLocationSchema).max(1000),origin:z.literal('external_package'),review_status:z.literal('unverified')}).strict()).max(512)}).strict();
export const PackagePaperMapSchema=z.object({schema_version:z.literal('1.0'),entity_type:z.literal('paper_map'),id:IdSchema.regex(/^pm_pkg_[a-f0-9]{32}$/),revision:RevisionSchema,created_at:z.string().datetime({offset:true}),updated_at:z.string().datetime({offset:true}),lifecycle:z.enum(['active','archived','deleted']),title:text(300),paper_version_id:IdSchema,asset_sha256:sha,paper_bindings:z.array(z.object({key:z.string(),paper_version_id:IdSchema,asset_sha256:sha}).strict()).min(1).max(2),graph:PackageMapGraphSchema,package_import:PackageImportOriginSchema,creation_request_id:IdSchema,registration_fingerprint:sha,last_request_id:IdSchema}).strict().superRefine((m,c)=>{
 const keys=new Set(m.paper_bindings.map(p=>p.key));
 const result=ReadingGraphSchema.safeParse({version:1,nodes:m.graph.nodes.map(n=>({key:n.id,label:n.label,kind:n.kind,sources:n.sources})),edges:m.graph.edges.map(e=>({key:e.id,source:e.source,target:e.target,kind:e.kind,reason:e.reason,sources:e.sources}))});
 if(!result.success||keys.size!==m.paper_bindings.length||!m.paper_bindings.some(p=>p.paper_version_id===m.paper_version_id&&p.asset_sha256===m.asset_sha256)||[...m.graph.nodes,...m.graph.edges].some(n=>n.sources.some(s=>!keys.has(s.paperKey))))c.addIssue({code:'custom',message:'package graph source binding mismatch'});
});
export type PackagePaperMapRecord=z.infer<typeof PackagePaperMapSchema>;
export function packageGraphFromExchange(g:ReadingGraphExchangeV1):z.infer<typeof PackageMapGraphSchema>{return{version:3,nodes:g.nodes.map((n,i)=>({id:n.key,label:n.label,kind:n.kind,sources:structuredClone(n.sources),x:(i%3)*360,y:Math.floor(i/3)*240,width:320,height:200})),edges:g.edges.map(e=>({id:e.key,source:e.source,target:e.target,kind:e.kind,reason:e.reason,sources:structuredClone(e.sources),origin:'external_package',review_status:'unverified'}))};}

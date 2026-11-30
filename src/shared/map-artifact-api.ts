import {PackagePaperMapSchema} from './package-map-api';
import{GeneratedMapFromSchema}from'./evidence-map-generation-api';
import{AiPaperMapSchema}from'./ai-map-canonical';
import{z}from'zod';import{assertJson,IdSchema,RevisionSchema,JsonValueSchema}from'./workspace';import{ArtifactSourceSchema}from'./paper-artifact-api';
const coord=z.number().finite().min(-1e7).max(1e7);
export const GraphCardSchema=z.object({id:IdSchema,evidence_id:IdSchema,x:coord,y:coord,width:z.number().finite().min(240).max(1e5),height:z.number().finite().min(140).max(1e5),extensions:z.record(JsonValueSchema).optional()}).strict();
export const GraphEdgeSchema=z.object({id:IdSchema,source:IdSchema,target:IdSchema,kind:z.enum(['related','supports','contradicts']),origin:z.literal('user'),review_status:z.literal('unverified'),source_evidence_ids:z.tuple([IdSchema,IdSchema]),extensions:z.record(JsonValueSchema).optional()}).strict();
/** Graph coordinates belong to the resource. A window's viewport belongs to its view. */
export const MapGraphSchema=z.object({version:z.literal(1),nodes:z.array(GraphCardSchema).max(10000),edges:z.array(GraphEdgeSchema).max(20000),extensions:z.record(JsonValueSchema).optional()}).strict().superRefine((g,c)=>{
 try{assertJson(g);}catch(e){c.addIssue({code:'custom',message:String(e)});}
 if(['viewport','paper_version_id','asset_sha256','body','local_state'].some(k=>Object.hasOwn(g,k)))c.addIssue({code:'custom',message:'Graph must not duplicate source identity or window state'});
 const nodes=new Map(g.nodes.map(n=>[n.id,n]));if(nodes.size!==g.nodes.length||new Set(g.edges.map(e=>e.id)).size!==g.edges.length)c.addIssue({code:'custom',message:'Duplicate graph identity'});
 for(const e of g.edges){const a=nodes.get(e.source),b=nodes.get(e.target);if(!a||!b||a===b||a.evidence_id!==e.source_evidence_ids[0]||b.evidence_id!==e.source_evidence_ids[1])c.addIssue({code:'custom',message:'Invalid evidence relation'});}
});
export type MapGraph=z.infer<typeof MapGraphSchema>;
export const PaperMapSchema=z.object({schema_version:z.literal('1.0'),entity_type:z.literal('paper_map'),id:IdSchema,revision:RevisionSchema,created_at:z.string().datetime({offset:true}),updated_at:z.string().datetime({offset:true}),lifecycle:z.enum(['active','archived','deleted']),title:z.string().min(1).max(300),paper_version_id:IdSchema,asset_sha256:z.string().regex(/^[a-f0-9]{64}$/),graph:MapGraphSchema,generated_from:GeneratedMapFromSchema.optional(),creation_request_id:IdSchema,registration_fingerprint:z.string().regex(/^[a-f0-9]{64}$/),last_request_id:IdSchema}).strict();
export type PaperMapRecord=z.infer<typeof PaperMapSchema>;
/** Read union only: the public user create/save graph schemas below remain v1. */
export const CanonicalPaperMapSchema=z.union([PaperMapSchema.refine(m=>!m.id.startsWith('pmai_'),'Reserved AI map identity'),AiPaperMapSchema,PackagePaperMapSchema]);
export type CanonicalPaperMapRecord=z.infer<typeof CanonicalPaperMapSchema>;
export const CreatePaperMapSchema=ArtifactSourceSchema.extend({title:z.string().min(1).max(300),graph:MapGraphSchema,expectedRevision:RevisionSchema,requestId:IdSchema}).strict();
export const ReadPaperMapSchema=ArtifactSourceSchema.extend({mapId:IdSchema}).strict();
export const SavePaperMapSchema=ReadPaperMapSchema.extend({graph:MapGraphSchema,expectedRevision:RevisionSchema,requestId:IdSchema,updatedAt:z.string().datetime({offset:true})}).strict();
export type CreatePaperMapRequest=z.infer<typeof CreatePaperMapSchema>;export type SavePaperMapRequest=z.infer<typeof SavePaperMapSchema>;export type ReadPaperMapRequest=z.infer<typeof ReadPaperMapSchema>;
export type MapFailure={status:'error'|'conflict';code:string;message:string};
export type MapResult={status:'ready'|'created'|'existing'|'saved';map:CanonicalPaperMapRecord;storeRevision:number;acknowledgedRevision?:number}|MapFailure;
export type MapList={status:'ready'|'read_only';revision:number;maps:CanonicalPaperMapRecord[];unavailable:{id:string;reason:string}[]}|MapFailure;
export interface PaperMapApi{listPaperMaps(source:z.infer<typeof ArtifactSourceSchema>):Promise<MapList>;readPaperMap(request:ReadPaperMapRequest):Promise<MapResult>;createPaperMap(request:CreatePaperMapRequest):Promise<MapResult>;savePaperMap(request:SavePaperMapRequest):Promise<MapResult>}

import{z}from'zod';import{IdSchema,RevisionSchema}from'./workspace';import{ArtifactSourceSchema}from'./paper-artifact-api';
const sha=z.string().regex(/^[a-f0-9]{64}$/);export const AiKindSchema=z.enum(['skim','deep']);
export const AiExportSchema=ArtifactSourceSchema.extend({kind:AiKindSchema,instruction:z.string().max(5000),requestId:IdSchema}).strict();
export const AiResultSchema=z.object({format:z.literal('paperbus_ai_reading_result'),version:z.literal(1),request_id:IdSchema,paper_version_id:IdSchema,asset_sha256:sha,kind:AiKindSchema,title:z.string().min(1).max(280),body:z.string().min(1).max(80000),evidence_ids:z.array(IdSchema).max(200),source_kind:z.literal('ai_candidate'),verification:z.literal('unreviewed')}).strict().refine(r=>new Set(r.evidence_ids).size===r.evidence_ids.length,'Duplicate evidence');
export const AiProvenanceSchema=z.object({request_id:IdSchema,result_sha256:sha,source_kind:z.literal('ai_candidate'),verification:z.literal('unreviewed')}).strict();
export type AiProvenance=z.infer<typeof AiProvenanceSchema>;export type AiExportRequest=z.infer<typeof AiExportSchema>;export type AiResult=z.infer<typeof AiResultSchema>;
export const AiTaskSchema=z.object({format:z.literal('paperbus_ai_reading_task'),version:z.literal(1),request_id:IdSchema,paper_version_id:IdSchema,asset_sha256:sha,original_sha256:sha,kind:AiKindSchema,instruction:z.string().max(5000),created_at:z.string().datetime(),file_name:z.string().max(1024),page_count:z.number().int().positive(),source_pdf:z.literal('source.pdf'),evidence:z.array(z.object({id:IdSchema,revision:RevisionSchema,anchor_sha256:sha,page_index:z.number().int().nonnegative(),quote:z.string().max(2000)}).strict()).max(200)}).strict();
export const AiTaskJournalSchema=z.object({format:z.literal('paperbus_ai_tasks'),version:z.literal(1),requests:z.array(AiTaskSchema).max(1000)}).strict().refine(j=>new Set(j.requests.map(r=>r.request_id)).size===j.requests.length,'Duplicate request');
export const AI_JOURNAL_MAX_BYTES=8*1024*1024;
export function parseAiTaskJournal(text:string){if(new TextEncoder().encode(text).byteLength>AI_JOURNAL_MAX_BYTES)throw Object.assign(new Error('AI_JOURNAL_LIMIT'),{code:'AI_JOURNAL_LIMIT'});return AiTaskJournalSchema.parse(JSON.parse(text));}
export const AiAdoptSchema=z.object({candidateId:IdSchema,expectedRevision:RevisionSchema,confirmed:z.literal(true)}).strict();
export type AiTask=z.infer<typeof AiTaskSchema>;export type AiAdoptRequest=z.infer<typeof AiAdoptSchema>;
export type AiFailure={status:'error'|'conflict';code:string;message:string};
export type AiCandidate={candidateId:string;storeRevision:number;requestId:string;responseSha256:string;source:z.infer<typeof ArtifactSourceSchema>;kind:'skim'|'deep';title:string;body:string;verification:'unreviewed';evidence:{id:string;quote:string;pageIndex:number}[]};
export type AiExportResult={status:'exported';directory:string;request:AiTask}|{status:'cancelled'}|AiFailure;
export type AiPreviewResult={status:'preview';candidate:AiCandidate}|{status:'cancelled'}|AiFailure;
export type AiAdoptResult={status:'adopted'|'already_adopted';noteId:string;artifactId:string;paperVersionId:string;kind:'skim'|'deep'}|AiFailure;
export interface AiReadingApi{exportAiReading(request:AiExportRequest):Promise<AiExportResult>;previewAiReading(source:z.infer<typeof ArtifactSourceSchema>):Promise<AiPreviewResult>;adoptAiReading(request:AiAdoptRequest):Promise<AiAdoptResult>}

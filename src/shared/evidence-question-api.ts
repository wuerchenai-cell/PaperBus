import{z}from'zod';import{IdSchema,RevisionSchema}from'./workspace';import{SourceAnchorSchema}from'./evidence-api';
const sha=z.string().regex(/^[a-f0-9]{64}$/);
export const QuestionSourceSchema=z.object({evidenceId:IdSchema,expectedEvidenceRevision:RevisionSchema,paperVersionId:IdSchema,assetSha256:sha}).strict();
export const QuestionExportSchema=QuestionSourceSchema.extend({question:z.string().trim().min(1).max(5000),requestId:IdSchema}).strict();
export const QuestionSelectionSchema=SourceAnchorSchema.pick({page_index:true,page_label:true,coordinate_space:true,rectangles:true,quote:true});
export const QuestionTaskSchema=z.object({format:z.literal('paperbus_evidence_question_task'),version:z.literal(1),request_id:IdSchema,paper_version_id:IdSchema,asset_sha256:sha,file_name:z.string().max(1024),question:z.string().min(1).max(5000),created_at:z.string().datetime(),evidence:z.object({id:IdSchema,revision:RevisionSchema,anchor_sha256:sha,selection:QuestionSelectionSchema}).strict()}).strict();
export const QuestionJournalSchema=z.object({format:z.literal('paperbus_evidence_question_tasks'),version:z.literal(1),requests:z.array(z.object({task:QuestionTaskSchema,task_sha256:sha}).strict()).max(1000)}).strict().refine(j=>new Set(j.requests.map(x=>x.task.request_id)).size===j.requests.length,'Duplicate request');
export const QuestionResultSchema=z.object({format:z.literal('paperbus_evidence_question_result'),version:z.literal(1),request_id:IdSchema,task_sha256:sha,title:z.string().trim().min(1).max(240),body:z.string().min(1).max(60000),source_kind:z.literal('ai_candidate'),verification:z.literal('unreviewed')}).strict();
export const QuestionAdoptSchema=z.object({candidateId:IdSchema,expectedRevision:RevisionSchema,confirmed:z.literal(true)}).strict();
export type QuestionSource=z.infer<typeof QuestionSourceSchema>;export type QuestionExportRequest=z.infer<typeof QuestionExportSchema>;export type QuestionTask=z.infer<typeof QuestionTaskSchema>;export type QuestionResult=z.infer<typeof QuestionResultSchema>;export type QuestionAdoptRequest=z.infer<typeof QuestionAdoptSchema>;
export type QuestionFailure={status:'error'|'conflict';code:string;message:string};
export type QuestionCandidate={candidateId:string;storeRevision:number;requestId:string;taskSha256:string;responseSha256:string;source:QuestionSource;question:string;title:string;body:string;verification:'unreviewed';selection:z.infer<typeof QuestionSelectionSchema>};
export type QuestionExportResult={status:'exported';directory:string;request:QuestionTask;taskSha256:string}|{status:'cancelled'}|QuestionFailure;
export type QuestionPreviewResult={status:'preview';candidate:QuestionCandidate}|{status:'cancelled'}|QuestionFailure;
export type QuestionAdoptResult={status:'adopted'|'already_adopted';noteId:string;paperVersionId:string;evidenceId:string}|QuestionFailure;
export interface EvidenceQuestionApi{exportEvidenceQuestion(request:QuestionExportRequest):Promise<QuestionExportResult>;previewEvidenceQuestion(source:QuestionSource):Promise<QuestionPreviewResult>;adoptEvidenceQuestion(request:QuestionAdoptRequest):Promise<QuestionAdoptResult>}

import{z}from'zod';import{IdSchema,RevisionSchema}from'./workspace';import{QuestionSourceSchema,QuestionSelectionSchema}from'./evidence-question-api';import{AnswerOriginSchema}from'./web-selection-api';
const sha=z.string().regex(/^[a-f0-9]{64}$/),raw=z.string().min(1).max(60000).refine(s=>Boolean(s.trim()),'Empty answer');
export const ManualAnswerPreviewSchema=z.object({questionPreviewId:IdSchema,expectedPromptSha256:sha,requestId:IdSchema,title:z.string().trim().min(1).max(240),rawAnswer:raw,webSelectionId:IdSchema.optional(),originModel:z.string().trim().min(1).max(100).optional()}).strict();
export const ManualAnswerAdoptSchema=z.object({candidateId:IdSchema,expectedRevision:RevisionSchema,confirmed:z.literal(true)}).strict();
export const ManualAnswerRecordSchema=z.object({version:z.literal(1),request_id:IdSchema,request_sha256:sha,source:QuestionSourceSchema,source_commit_id:z.string().regex(/^c_[a-f0-9]{32}$/),anchor_sha256:sha,selection:QuestionSelectionSchema,file_name:z.string().min(1).max(1024),question:z.string().min(1).max(5000),prompt_text:z.string().min(1).max(524288),prompt_sha256:sha,mode:z.enum(['excerpt','context']),context_text:z.string().max(40000),answer_title:z.string().min(1).max(240),raw_text:raw,raw_sha256:sha,created_at:z.string().datetime(),answer_origin:AnswerOriginSchema.optional()}).strict();
export const ManualAnswerReadSchema=z.object({noteId:IdSchema}).strict();
export interface ManualAnswerApi{
 previewManualAnswer(request:z.infer<typeof ManualAnswerPreviewSchema>):Promise<ManualAnswerPreviewResult>;
 adoptManualAnswer(request:z.infer<typeof ManualAnswerAdoptSchema>):Promise<ManualAnswerAdoptResult>;
 readManualAnswer(request:z.infer<typeof ManualAnswerReadSchema>):Promise<{status:'ready';noteId:string;title:string;record:ManualAnswerRecord}|ManualAnswerFailure>;
}
export type ManualAnswerRecord=z.infer<typeof ManualAnswerRecordSchema>;
export type ManualAnswerCandidate={candidateId:string;storeRevision:number;record:ManualAnswerRecord};
export type ManualAnswerFailure={status:'error'|'conflict';code:string;message:string};
export type ManualAnswerPreviewResult={status:'preview';candidate:ManualAnswerCandidate}|ManualAnswerFailure;
export type ManualAnswerAdoptResult={status:'adopted'|'already_adopted';noteId:string;paperVersionId:string;evidenceId:string}|ManualAnswerFailure;

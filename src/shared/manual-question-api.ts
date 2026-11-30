import {z} from 'zod';
import {IdSchema} from './workspace';
import {QuestionSourceSchema,QuestionSelectionSchema,type QuestionSource} from './evidence-question-api';
const sha=z.string().regex(/^[a-f0-9]{64}$/);
export const ManualQuestionPrepareSchema=QuestionSourceSchema.extend({question:z.string().trim().min(1).max(5000),mode:z.enum(['excerpt','context']),contextText:z.string().max(40000).default('')}).strict().superRefine((v,c)=>{if(v.mode==='excerpt'&&v.contextText!=='')c.addIssue({code:z.ZodIssueCode.custom,message:'Excerpt mode must not contain hidden context'});if(v.mode==='context'&&!v.contextText.trim())c.addIssue({code:z.ZodIssueCode.custom,message:'Explicit edited context required'});});
export const ManualQuestionCopySchema=z.object({previewId:IdSchema,expectedTextSha256:sha}).strict();
export const ManualQuestionRevokeSchema=z.object({previewId:IdSchema}).strict();
export interface ManualQuestionApi{
 prepareManualQuestion(request:z.input<typeof ManualQuestionPrepareSchema>):Promise<ManualQuestionPrepareResult>;
 copyManualQuestion(request:z.infer<typeof ManualQuestionCopySchema>):Promise<ManualQuestionCopyResult>;
 revokeManualQuestion(request:z.infer<typeof ManualQuestionRevokeSchema>):Promise<{status:'revoked';previewId:string}>;
}
export type ManualQuestionPreview={previewId:string;text:string;textSha256:string;source:QuestionSource;sourceCommitId:string;anchorSha256:string;fileName:string;selection:z.infer<typeof QuestionSelectionSchema>;scope:{mode:'excerpt'|'context';includesSelectedExcerpt:true;includesUserContext:boolean;includesOriginalFile:false;includesOtherNotes:false}};
export type ManualQuestionFailure={status:'error';code:string;message:string};
export type ManualQuestionPrepareResult={status:'preview';preview:ManualQuestionPreview}|ManualQuestionFailure;
export type ManualQuestionCopyResult={status:'copied';previewId:string;textSha256:string}|ManualQuestionFailure;

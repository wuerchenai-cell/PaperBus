import {z} from 'zod';
import {IdSchema,RevisionSchema} from './workspace';
import {QuestionSourceSchema} from './evidence-question-api';
import {ManualAnswerRecordSchema} from './manual-answer-api';
export const ManualAnswerCandidateSchema=z.object({candidateId:IdSchema,storeRevision:RevisionSchema,record:ManualAnswerRecordSchema}).strict();
const saved=z.object({status:z.enum(['adopted','already_adopted']),noteId:IdSchema,paperVersionId:IdSchema,evidenceId:IdSchema}).strict();
export const ManualAnswerDraftSchema=z.object({source:QuestionSourceSchema,question:z.string().max(5000),mode:z.enum(['excerpt','context']),contextText:z.string().max(40000),title:z.string().max(240),raw:z.string().max(60000),requestId:IdSchema.nullable(),candidate:ManualAnswerCandidateSchema.nullable(),phase:z.enum(['draft','preview','pending','adopted']),adopted:saved.nullable()}).strict().superRefine((r,c)=>{
 const candidate=r.candidate,record=candidate?.record;
 if((r.phase==='draft')!==(candidate===null)||Boolean(r.adopted)!==(r.phase==='adopted'))c.addIssue({code:'custom',message:'Recovery phase/candidate mismatch'});
 if(record&&(manualRecoveryKey(record.source)!==manualRecoveryKey(r.source)||record.request_id!==r.requestId||record.raw_text!==r.raw||record.answer_title!==r.title.trim()||record.question!==r.question.trim()||record.mode!==r.mode||record.context_text!==r.contextText))c.addIssue({code:'custom',message:'Recovery candidate differs from exact local draft'});
 if(r.adopted&&(r.adopted.evidenceId!==r.source.evidenceId||r.adopted.paperVersionId!==r.source.paperVersionId))c.addIssue({code:'custom',message:'Recovery adopted source mismatch'});
});
export type ManualAnswerDraft=z.infer<typeof ManualAnswerDraftSchema>;
export const manualRecoveryKey=(s:z.infer<typeof QuestionSourceSchema>)=>JSON.stringify([s.evidenceId,s.expectedEvidenceRevision,s.paperVersionId,s.assetSha256]);
export const ManualAnswerDraftInputSchema=z.object({source:QuestionSourceSchema,question:z.string().max(5000),mode:z.enum(['excerpt','context']),contextText:z.string().max(40000),title:z.string().max(240),raw:z.string().max(60000)}).strict();
export const ManualRecoveryWriteSchema=z.object({draft:ManualAnswerDraftInputSchema,expectedGeneration:z.number().int().nonnegative(),requestId:IdSchema}).strict();
export const ManualRecoveryActionSchema=z.object({source:QuestionSourceSchema,expectedGeneration:z.number().int().nonnegative(),requestId:IdSchema,confirmed:z.literal(true)}).strict();
export type ManualAnswerRecoveryEntry={record:ManualAnswerDraft;generation:number};
export type ManualRecoveryState={entries:ManualAnswerRecoveryEntry[];versions:{source:z.infer<typeof QuestionSourceSchema>;generation:number}[];persisted:boolean;code?:string;message?:string};
export type ManualRecoveryResult=ManualRecoveryState&({status:'ready'|'read_only'|'error'|'conflict';code?:string;message?:string}|{status:'saved';generation:number;replayed?:boolean});
export interface ManualAnswerRecoveryApi{
 loadManualAnswerRecovery():Promise<ManualRecoveryResult>;
 writeManualAnswerDraft(request:z.infer<typeof ManualRecoveryWriteSchema>):Promise<ManualRecoveryResult>;
 discardManualAnswerRecovery(request:z.infer<typeof ManualRecoveryActionSchema>):Promise<ManualRecoveryResult>;
 restoreManualAnswerRecovery(request:z.infer<typeof ManualRecoveryActionSchema>):Promise<ManualRecoveryRestoreResult>;
}
export type ManualRecoveryRestoreResult={status:'restored';record:ManualAnswerDraft;generation:number;candidate:z.infer<typeof ManualAnswerCandidateSchema>|null;adoption:z.infer<typeof saved>|null}|{status:'error'|'conflict';code:string;message:string};

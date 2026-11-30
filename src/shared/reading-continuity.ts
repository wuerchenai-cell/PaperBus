import {z} from 'zod';
import {IdSchema} from './workspace';
import {QuestionSourceSchema,type QuestionSource} from './evidence-question-api';
import {isCanonicalTimestamp} from './canonical-timestamp';

const at=z.string().refine(isCanonicalTimestamp,'Use a complete valid timestamp');
export const ReadingGoalSchema=z.enum(['overview','method','evidence']);
/** One latest deliberate original-reading location, not a history or a claim of understanding. */
export const ReadingCheckpointSchema=z.object({
 version:z.literal(1),paperVersionId:IdSchema,assetSha256:z.string().regex(/^[a-f0-9]{64}$/),viewId:IdSchema,
 pageIndex:z.number().int().min(0).max(99999),pdfScale:z.number().finite().positive().max(100),
 pageOffset:z.number().finite().min(0).max(1e9),layout:z.enum(['continuous','single','spread']),
 fitMode:z.enum(['width','manual']).optional(),coverSeparate:z.boolean().optional(),scrollLeft:z.number().finite().min(0).max(1e9).optional(),
 goal:ReadingGoalSchema,at,
}).strict();
export type ReadingCheckpoint=z.infer<typeof ReadingCheckpointSchema>;
const ResumeLocationSchema=ReadingCheckpointSchema.omit({at:true});
export const readingResumeToken=(checkpoint:ReadingCheckpoint)=>{const {at:_,...location}=checkpoint;return JSON.stringify(ResumeLocationSchema.parse(location));};
export const ReadingResumeTokenSchema=z.string().max(2048).refine(value=>{try{return ResumeLocationSchema.safeParse(JSON.parse(value)).success;}catch{return false;}},'Unknown reading resume location');
export const readingQuestionKey=(s:QuestionSource)=>JSON.stringify([s.evidenceId,s.expectedEvidenceRevision,s.paperVersionId,s.assetSha256]);
export const ReadingQuestionDispositionSchema=z.enum(['open','deferred','understood']);
export type ReadingQuestionDisposition=z.infer<typeof ReadingQuestionDispositionSchema>;
export const ReadingQuestionMarkSchema=z.object({source:QuestionSourceSchema,disposition:ReadingQuestionDispositionSchema,at}).strict();
export const ReadingQuestionMarksSchema=z.array(ReadingQuestionMarkSchema).max(1024).refine(rows=>new Set(rows.map(r=>readingQuestionKey(r.source))).size===rows.length,'Duplicate question mark');
export type ReadingQuestionMark=z.infer<typeof ReadingQuestionMarkSchema>;

export const ReadingCheckpointsSchema=z.array(ReadingCheckpointSchema).max(4096).refine(rows=>
 new Set(rows.map(row=>JSON.stringify([row.paperVersionId,row.assetSha256]))).size===rows.length,'Duplicate reading source');
export function checkpointForPaper(checkpoints:readonly ReadingCheckpoint[]|undefined,legacy:ReadingCheckpoint|null|undefined,paperVersionId:string,assetSha256:string){
 const matches=(entry:ReadingCheckpoint)=>entry.paperVersionId===paperVersionId&&entry.assetSha256===assetSha256;
 return checkpoints?.find(matches)??(legacy&&matches(legacy)?legacy:null);
}
export function checkpointsWith(checkpoints:readonly ReadingCheckpoint[]|undefined,legacy:ReadingCheckpoint|null|undefined,current:ReadingCheckpoint){
 const rows=[...checkpoints??[]];
 if(legacy&&!rows.some(row=>row.paperVersionId===legacy.paperVersionId&&row.assetSha256===legacy.assetSha256))rows.push(legacy);
 return ReadingCheckpointsSchema.parse([...rows.filter(row=>row.paperVersionId!==current.paperVersionId||row.assetSha256!==current.assetSha256),current]);
}

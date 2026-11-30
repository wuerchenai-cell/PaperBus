import {z} from 'zod';
import {IdSchema} from './workspace';
import {isCanonicalTimestamp} from './canonical-timestamp';

export const ReadingDecisionValueSchema=z.enum(['later','deep','skip']);
export type ReadingDecisionValue=z.infer<typeof ReadingDecisionValueSchema>;
export type ReadingDecisionChoice=ReadingDecisionValue|null;
export const ReadingDecisionRecordSchema=z.object({
  paperVersionId:IdSchema,
  assetSha256:z.string().regex(/^[a-f0-9]{64}$/),
  value:ReadingDecisionValueSchema,
  at:z.string().refine(isCanonicalTimestamp),
}).strict();
export type ReadingDecisionRecord=z.infer<typeof ReadingDecisionRecordSchema>;
type DecisionSource=Pick<ReadingDecisionRecord,'paperVersionId'|'assetSha256'>;
const sourceKey=(source:DecisionSource)=>JSON.stringify([source.paperVersionId,source.assetSha256]);
export const ReadingDecisionRecordsSchema=z.array(ReadingDecisionRecordSchema).max(4096)
  .refine(records=>new Set(records.map(sourceKey)).size===records.length,'Duplicate reading decision');

export const readingDecisionLabels:Record<ReadingDecisionValue,string>={later:'待读',deep:'准备细读',skip:'暂不读'};

export function readingDecision(records:readonly ReadingDecisionRecord[]|undefined,source:DecisionSource){
  return records?.find(record=>record.paperVersionId===source.paperVersionId&&record.assetSha256===source.assetSha256)??null;
}

export function changeReadingDecision(records:readonly ReadingDecisionRecord[]|undefined,source:DecisionSource,value:ReadingDecisionChoice,at=new Date().toISOString()){
  if((readingDecision(records,source)?.value??null)===value)return null;
  const key=sourceKey(source);
  const next=(records??[]).filter(record=>sourceKey(record)!==key);
  if(value!==null)next.push({...source,value,at});
  return ReadingDecisionRecordsSchema.parse(next);
}

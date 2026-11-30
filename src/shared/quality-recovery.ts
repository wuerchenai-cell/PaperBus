/** Recovery preserves unfinished whitespace; canonical quality still validates separately. */
import {z} from 'zod';
import {IdSchema} from './workspace';
import {SaveQualitySchema,RollbackQualitySchema} from './document-quality-api';
const textCoverage=z.enum(['not_checked','text_usable','scanned_no_text','partial_garble','extraction_failed']);
const appendixState=z.enum(['not_checked','provided_imported','not_provided']);
const revision=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER-1);
export const QualityRecoveryFieldsSchema=z.object({textCoverage,appendixState,notes:z.string().max(4000),reason:z.string().max(2000)}).strict();
export const QualityRecoveryBaseSchema=z.object({id:IdSchema,revision:revision.refine(n=>n>0),paperVersionId:IdSchema,paperId:IdSchema,assetSha256:z.string().regex(/^[a-f0-9]{64}$/),textCoverage,appendixState,notes:z.string().max(4000),revisions:z.array(z.object({kind:z.enum(['initial','user_edit','user_rollback']),at:z.string().max(100),author:z.literal('local_user'),base_quality_revision:revision,text_coverage:textCoverage,appendix_state:appendixState,notes:z.string().max(4000),reason:z.string().max(2000)}).strict()).max(10000)}).strict();
export const QualityRecoveryPendingSchema=z.discriminatedUnion('method',[
 z.object({method:z.literal('save'),request:SaveQualitySchema}).strict(),
 z.object({method:z.literal('rollback'),request:RollbackQualitySchema}).strict(),
]);
export type QualityRecoveryOperation=z.infer<typeof QualityRecoveryPendingSchema>;

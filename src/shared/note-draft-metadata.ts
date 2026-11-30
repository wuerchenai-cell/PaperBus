import {z} from 'zod';
import {RevisionSchema} from './workspace';

/** Shared by recovery UI and resource-reference inspection. Unknown versions
 * stay preserved and incomplete; neither side guesses their semantics. */
export const HISTORY_RESTORE_FIELD='paperbus_history_restore';
export const HistoryRestoreMarkerSchema=z.object({
  version:z.literal(1),title:z.string().max(300),targetRevision:RevisionSchema,
}).strict();
export const DRAFT_RECYCLE_FIELD='paperbus_draft_recycle';
export const DraftRecycleMarkerSchema=z.object({
  version:z.literal(1),state:z.enum(['recycled','active']),
  recycledAt:z.string().datetime(),restoredAt:z.string().datetime().optional(),
}).strict();

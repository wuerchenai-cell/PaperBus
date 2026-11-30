import {z} from 'zod';
import {DraftRecordSchema,IdSchema,RevisionSchema} from './workspace';

export const DRAFT_TRASH_FIELD='paperbus_draft_trash';
export const DraftTrashEntrySchema=z.object({
  trash_id:IdSchema,source_generation:RevisionSchema,
  recycled_at:z.string().datetime(),record:DraftRecordSchema,
}).strict();
export const DraftTrashSchema=z.object({version:z.literal(1),entries:z.array(DraftTrashEntrySchema).max(10000)}).strict();
export type DraftTrashEntry=z.infer<typeof DraftTrashEntrySchema>;
export function validateDraftTrash(entries:unknown):DraftTrashEntry[]{
  const parsed=DraftTrashSchema.parse({version:1,entries});
  if(new Set(parsed.entries.map(entry=>entry.trash_id)).size!==parsed.entries.length)throw Error('Duplicate draft recycle identity');
  return parsed.entries;
}
export function draftTrashOf(journal:Record<string,unknown>):DraftTrashEntry[]{
  if(!Object.hasOwn(journal,DRAFT_TRASH_FIELD))return [];
  const parsed=DraftTrashSchema.parse(journal[DRAFT_TRASH_FIELD]);
  return validateDraftTrash(parsed.entries);
}

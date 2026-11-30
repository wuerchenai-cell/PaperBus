import {z} from 'zod';
import {IdSchema,assertJson} from './workspace';
import type {VersionedBody} from './domain';
import {validateBody} from '../domain/notes/NoteService';

/** Unconfirmed user intent only. Canonical note bodies remain in the existing
 * note entity; restoring this request never grants permission to execute it. */
export const NoteCreationRecoverySchema=z.object({
 version:z.literal(1),
 request:z.object({
  noteId:z.literal(''),expectedRevision:z.literal(0),
  title:z.string().min(1).max(300),
  body:z.custom<VersionedBody>(value=>validateBody(value).ok),
  idempotencyKey:IdSchema,paperVersionId:IdSchema.optional(),
 }).strict(),
}).strict();
export type NoteCreationRecovery=z.infer<typeof NoteCreationRecoverySchema>;
export function parseNoteCreationRecovery(raw:unknown):NoteCreationRecovery{
 assertJson(raw);return structuredClone(NoteCreationRecoverySchema.parse(raw));
}

import{z}from'zod';import{IdSchema}from'./workspace';import type{NoteRecord}from'./workspace-api';
export const NoteDuplicateSchema=z.object({sourceNoteId:IdSchema,expectedRevision:z.number().int().positive(),requestId:IdSchema,title:z.string().trim().min(1).max(300).refine(s=>!/[\u0000-\u001f\u007f]/.test(s))}).strict();
export type NoteDuplicateRequest=z.infer<typeof NoteDuplicateSchema>;
/** Both success variants return the copy's current snapshot as read after acknowledgement.
 * copied acknowledges an applied request (including command-level replay); already_copied
 * recognizes it during the initial read. Neither promises a unique caller or reverts edits. */
export type NoteDuplicateResult={status:'copied'|'already_copied';note:NoteRecord;source:{noteId:string;revision:number}}|{status:'conflict'|'read_only'|'error';code:string;message:string};
export interface NoteDuplicateApi{duplicateNote(request:NoteDuplicateRequest):Promise<NoteDuplicateResult>}

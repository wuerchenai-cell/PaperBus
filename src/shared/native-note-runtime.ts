import{z}from'zod';import{IdSchema,RevisionSchema,DraftRecordSchema,assertJson}from'./workspace';import{validateBody}from'../domain/workspace/BaselineNoteService';import type{VersionedBody}from'./workspace';
export const NativeBodySchema=z.custom<VersionedBody>(v=>{try{assertJson(v);return validateBody(v).ok;}catch{return false;}},'Expected canonical paperbus_ast_v1 body');
export const NativeOpenSchema=z.object({noteId:IdSchema}).strict();
export const NativeSaveSchema=z.object({noteId:IdSchema,viewId:IdSchema,title:z.string().max(300),body:NativeBodySchema,expectedRevision:RevisionSchema,idempotencyKey:IdSchema}).strict();
export const NativeCopySchema=z.object({noteId:z.literal('').optional(),title:z.string().max(300),body:NativeBodySchema,expectedRevision:z.literal(0),idempotencyKey:IdSchema}).strict();
const identity=z.object({note_id:IdSchema,view_id:IdSchema,base_revision:RevisionSchema}).strict();
export const NativeDraftMutationSchema=z.discriminatedUnion('action',[
 z.object({action:z.literal('put'),draft:DraftRecordSchema,expectedGeneration:z.number().int().nonnegative(),requestId:IdSchema}).strict(),
 z.object({action:z.literal('remove'),identity,expectedGeneration:z.number().int().nonnegative(),requestId:IdSchema}).strict(),
 z.object({action:z.literal('recycle'),identity,expectedGeneration:z.number().int().nonnegative(),requestId:IdSchema,trashId:IdSchema,recycledAt:z.string().datetime()}).strict(),
 z.object({action:z.literal('restore_recycled'),identity,expectedGeneration:z.number().int().nonnegative(),requestId:IdSchema,trashId:IdSchema,sourceGeneration:RevisionSchema,sourceViewId:IdSchema}).strict(),
]);
export interface NativeBinding{noteId:string;viewId:string}

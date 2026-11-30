import {z} from 'zod';import {IdSchema} from './workspace';import type {NoteRecord} from './workspace-api';
export const NoteHistoryListSchema=z.object({noteId:IdSchema,cursor:z.string().regex(/^nhc_[a-f0-9]{32}$/).optional()}).strict();
export const NoteHistoryReadSchema=z.object({noteId:IdSchema,historyId:z.string().regex(/^nhr_[a-f0-9]{32}$/)}).strict();
export interface NoteHistoryEntry{historyId:string;revision:number;title:string;updatedAt:string;sha256:string;bytes:number;commitId:string}
export type NoteHistoryFailure={status:'error';code:string;message:string};
export type NoteHistoryListResult={status:'ready';noteId:string;currentRevision:number;entries:NoteHistoryEntry[];nextCursor:string|null;scannedCommits:number}|NoteHistoryFailure;
export type NoteHistoryReadResult={status:'ready';entry:NoteHistoryEntry;note:NoteRecord}|NoteHistoryFailure;
export interface NoteHistoryApi{listNoteHistory(request:z.infer<typeof NoteHistoryListSchema>):Promise<NoteHistoryListResult>;readNoteHistory(request:z.infer<typeof NoteHistoryReadSchema>):Promise<NoteHistoryReadResult>}

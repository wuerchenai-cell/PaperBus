import type{ExportLoss}from'../domain/export/note-markdown';
import {z} from 'zod';
export interface ExportNoteRequest{note_id:string;expectedRevision?:number}
export type ExportNoteResult={status:'saved';note_id:string;revision:number;file_path:string;bytes:number;sha256:string;losses:ExportLoss[]}|{status:'cancelled'}|{status:'error';code:string;message:string};
export interface ExportApi{exportNoteMarkdown(request:ExportNoteRequest):Promise<ExportNoteResult>}
export const ExportNoteResultSchema=z.discriminatedUnion('status',[
 z.object({status:z.literal('saved'),note_id:z.string().min(1),revision:z.number().int().positive().safe(),file_path:z.string().min(1),bytes:z.number().int().positive().safe(),sha256:z.string().regex(/^[a-f0-9]{64}$/),losses:z.array(z.object({code:z.string(),path:z.string(),message:z.string()}).strict())}).strict(),
 z.object({status:z.literal('cancelled')}).strict(),
 z.object({status:z.literal('error'),code:z.string(),message:z.string()}).strict(),
]);

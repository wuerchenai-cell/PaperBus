import {z} from 'zod';import {IdSchema} from './workspace';
export const NoteConnectionsRequestSchema=z.object({noteId:IdSchema,direction:z.enum(['targets','incoming','outgoing']),query:z.string().max(200).default(''),offset:z.number().int().min(0).max(100000).default(0),limit:z.number().int().min(1).max(50).default(20)}).strict();
export const OpenNoteConnectionSchema=z.object({noteId:IdSchema,targetId:IdSchema}).strict();
export type NoteConnectionsRequest=z.input<typeof NoteConnectionsRequestSchema>;
export type OpenNoteConnectionRequest=z.infer<typeof OpenNoteConnectionSchema>;
export interface NoteConnectionItem{id:string;title:string;revision:number;state:'active'|'recycled';candidateContent:boolean}
export type NoteConnectionsResult={status:'ready';noteId:string;noteRevision:number;storeRevision:number;direction:'targets'|'incoming'|'outgoing';items:NoteConnectionItem[];total:number;offset:number;limit:number;hasMore:boolean;readOnly:boolean}|{status:'error';code:string;message:string};
export interface NoteConnectionsApi{
 listNoteConnections(request:NoteConnectionsRequest):Promise<NoteConnectionsResult>;
 openNoteConnection(request:OpenNoteConnectionRequest):Promise<{status:'opened';noteId:string}|{status:'error';code:string;message:string}>;
}

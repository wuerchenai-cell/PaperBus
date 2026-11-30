import {z} from 'zod';
import {DraftRecordSchema,IdSchema,RevisionSchema,VersionedBodySchema,assertJson,type DraftRecord} from '../../shared/workspace';
import type {SaveNoteInput,SaveNoteResult} from '../../shared/workspace-api';
import {draftRecycleState} from './draft-recycle';
import {HISTORY_RESTORE_FIELD,HistoryRestoreMarkerSchema as metadata} from '../../shared/note-draft-metadata';
export {HISTORY_RESTORE_FIELD};
const requestSchema=z.object({noteId:IdSchema,title:z.string().max(300),body:VersionedBodySchema,expectedRevision:RevisionSchema,idempotencyKey:IdSchema}).strict();
export type HistoryRestoreRequest=z.infer<typeof requestSchema>;
export const hasHistoryRestoreIntent=(draft:DraftRecord):boolean=>Object.hasOwn(draft,HISTORY_RESTORE_FIELD);
export function historyRestoreRequest(draft:DraftRecord):HistoryRestoreRequest{
 if(draftRecycleState(draft)!=='active')throw Error('此请求在草稿回收站或格式暂不支持，请先核对并还原；未写入正文。');
 assertJson(draft);DraftRecordSchema.parse(draft);
 const meta=metadata.parse(draft[HISTORY_RESTORE_FIELD]);
 if(meta.targetRevision>draft.base_revision)throw Error('待确认历史修订超出原请求基线；记录保留，未提交。');
 return requestSchema.parse({noteId:draft.note_id,title:meta.title,body:draft.body,expectedRevision:draft.base_revision,idempotencyKey:draft.idempotency_key});
}
export function historyRestoreRecord(input:SaveNoteInput,viewId:string,targetRevision:number):DraftRecord{
 assertJson(input);const request=requestSchema.parse(input),meta=metadata.parse({version:1,title:request.title,targetRevision});
 if(meta.targetRevision>request.expectedRevision)throw Error('历史修订与当前基线不匹配。');
 return DraftRecordSchema.parse({note_id:request.noteId,view_id:IdSchema.parse(viewId),base_revision:request.expectedRevision,body:structuredClone(request.body),selection:null,idempotency_key:request.idempotencyKey,[HISTORY_RESTORE_FIELD]:meta});
}
export function historyRequestKey(request:SaveNoteInput):string{
 const r=requestSchema.parse(request);return JSON.stringify([r.noteId,r.title,r.body,r.expectedRevision,r.idempotencyKey]);
}
export function matchingHistoryReceipt(request:SaveNoteInput,result:SaveNoteResult):boolean{
 const r=requestSchema.parse(request),note=result.note;
 return result.status==='saved'&&note?.entity_type==='note'&&note.id===r.noteId&&note.title===r.title&&note.revision===r.expectedRevision+1&&JSON.stringify(note.body)===JSON.stringify(r.body);
}
export function historyRestoreDescription(draft:DraftRecord):{supported:boolean;title:string;targetRevision?:number}{
 try{historyRestoreRequest(draft);const meta=metadata.parse(draft[HISTORY_RESTORE_FIELD]);return{supported:true,title:meta.title,targetRevision:meta.targetRevision};}
 catch{return{supported:false,title:'历史恢复请求格式暂不支持，原记录保留'};}
}

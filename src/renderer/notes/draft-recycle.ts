import {DraftRecordSchema,type DraftRecord} from '../../shared/workspace';
import {DRAFT_RECYCLE_FIELD,DraftRecycleMarkerSchema as markerSchema} from '../../shared/note-draft-metadata';
export {DRAFT_RECYCLE_FIELD};
export type DraftRecycleState='active'|'recycled'|'unsupported';

export function draftRecycleState(record:DraftRecord):DraftRecycleState{
  if(!Object.hasOwn(record,DRAFT_RECYCLE_FIELD))return 'active';
  const marker=markerSchema.safeParse(record[DRAFT_RECYCLE_FIELD]);
  return marker.success?marker.data.state:'unsupported';
}

/** Keep the original body, identity and any pending history request. The put
 * is still protected by the existing journal's exact generation and key. */
export function withDraftRecycleState(record:DraftRecord,state:'active'|'recycled'):DraftRecord{
  const current=draftRecycleState(record);
  if(current==='unsupported'||current===state)throw Error('草稿回收状态不匹配，原记录保留。');
  const previous=record[DRAFT_RECYCLE_FIELD];
  const now=new Date().toISOString();
  const marker=state==='recycled'
    ?{version:1 as const,state,recycledAt:now}
    :{...markerSchema.parse(previous),state,restoredAt:now};
  return DraftRecordSchema.parse({...structuredClone(record),[DRAFT_RECYCLE_FIELD]:marker});
}

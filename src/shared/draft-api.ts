import type {DraftEnvelope,DraftRecord} from './workspace';
import type {DraftTrashEntry} from './draft-trash';

export interface DraftIdentity {note_id:string;view_id:string;base_revision:number}
export interface DraftVersion extends DraftIdentity {generation:number}
export type DraftMutation =
 | {action:'put';draft:DraftRecord;expectedGeneration:number;requestId:string}
 | {action:'remove';identity:DraftIdentity;expectedGeneration:number;requestId:string}
 | {action:'recycle';identity:DraftIdentity;expectedGeneration:number;requestId:string;trashId:string;recycledAt:string}
 | {action:'restore_recycled';identity:DraftIdentity;expectedGeneration:number;requestId:string;trashId:string;sourceGeneration:number;sourceViewId:string};
export interface DraftLoadResult {
 status:'ready'|'read_only'|'error';document:DraftEnvelope|null;versions:DraftVersion[];
 persisted:boolean;message?:string;code?:string;
 trash?:DraftTrashEntry[];
}
export interface DraftCommitResult {
 status:'saved'|'conflict'|'read_only'|'error';document:DraftEnvelope|null;versions:DraftVersion[];
 generation?:number;replayed?:boolean;message?:string;code?:string;
 trash?:DraftTrashEntry[];
}
export interface DraftsApi {
 loadDrafts():Promise<DraftLoadResult>;
 commitDraft(request:DraftMutation):Promise<DraftCommitResult>;
}
export const draftIdentityKey=(value:DraftIdentity):string=>JSON.stringify([value.note_id,value.view_id,value.base_revision]);

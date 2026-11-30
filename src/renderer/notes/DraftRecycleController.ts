import {DraftRecordSchema,type DraftRecord} from '../../shared/workspace';
import {draftIdentityKey} from '../../shared/draft-api';
import type {DraftJournalSession} from './DraftJournalSession';
import type {RestorableDraft} from './NoteJournalAdapter';

const contentKey=(record:DraftRecord)=>{const value=DraftRecordSchema.parse(record);delete value.draft_revision;return JSON.stringify(value);};
const planKey=(item:RestorableDraft,state:string)=>JSON.stringify([state,item.trashId??draftIdentityKey(item.identity),item.generation]);
type Plan={trashId:string;target?:RestorableDraft['identity'];expectedGeneration:number;original?:DraftRecord};

/** Active drafts and immutable recycle copies have independent identities.
 * All moves are one existing journal CAS, not two renderer-side writes. */
export class DraftRecycleController{
  private plans=new Map<string,Plan>();
  constructor(private readonly journal:DraftJournalSession){}
  recycle(item:RestorableDraft):boolean{
    const snap=this.journal.getSnapshot();
    if(item.trashId||snap.status!=='saved'||snap.pending||item.generation<1)return false;
    const current=snap.document?.drafts.find(record=>draftIdentityKey(record)===draftIdentityKey(item.identity));
    if(!current||this.journal.confirmedGeneration(item.identity)!==item.generation||JSON.stringify(current)!==JSON.stringify(item.draft))return false;
    const existing=snap.trash.find(entry=>contentKey(entry.record)===contentKey(item.draft));
    const trashId=existing?.trash_id??'drafttrash_'+crypto.randomUUID().replaceAll('-','');
    if(!this.journal.recycleConfirmed(item.identity,item.generation,trashId))return false;
    this.plans.set(planKey(item,'recycled'),{trashId,expectedGeneration:item.generation});return true;
  }
  restore(item:RestorableDraft):boolean{
    const snap=this.journal.getSnapshot();
    if(!item.trashId||snap.status!=='saved'||snap.pending)return false;
    const entry=snap.trash.find(value=>value.trash_id===item.trashId);
    if(!entry||entry.source_generation!==item.generation)return false;
    const shown=structuredClone(item.draft),actual=structuredClone(entry.record);delete shown.paperbus_draft_recycle;delete actual.paperbus_draft_recycle;
    if(contentKey(shown)!==contentKey(actual))return false;
    const source=entry.record;
    const occupied=snap.document?.drafts.some(record=>draftIdentityKey(record)===draftIdentityKey(source));
    const target={note_id:source.note_id,view_id:occupied?'draftview_'+crypto.randomUUID().replaceAll('-',''):source.view_id,base_revision:source.base_revision};
    const expectedGeneration=this.journal.confirmedGeneration(target);
    if(!this.journal.restoreRecycledConfirmed(entry,target))return false;
    this.plans.set(planKey(item,'active'),{trashId:item.trashId,target,expectedGeneration,original:structuredClone(entry.record)});return true;
  }
  matches(item:RestorableDraft,state:'active'|'recycled'):boolean{
    const plan=this.plans.get(planKey(item,state)),snap=this.journal.getSnapshot();
    if(!plan||snap.status!=='saved'||snap.pending)return false;
    const entry=snap.trash.find(value=>value.trash_id===plan.trashId);
    if(state==='recycled')return !!entry&&contentKey(entry.record)===contentKey(item.draft)&&!snap.document?.drafts.some(record=>draftIdentityKey(record)===draftIdentityKey(item.identity))&&this.journal.confirmedGeneration(item.identity)===plan.expectedGeneration+1;
    if(entry||!plan.target)return false;
    const restored=snap.document?.drafts.find(record=>draftIdentityKey(record)===draftIdentityKey(plan.target!));
    const original=plan.original!;
    return !!restored&&this.journal.confirmedGeneration(plan.target)===plan.expectedGeneration+1&&contentKey(restored)===contentKey({...original,...plan.target});
  }
  restoredTarget(item:RestorableDraft):RestorableDraft['identity']|undefined{
    const plan=this.plans.get(planKey(item,'active'));return this.matches(item,'active')&&plan?.target?{...plan.target}:undefined;
  }
}

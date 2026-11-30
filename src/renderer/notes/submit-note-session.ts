import type{NoteViewSession}from'./NoteViewSession';import type{NoteJournalAdapter}from'./NoteJournalAdapter';
/** Same journal capture / canonical submit / confirmed-generation cleanup as
 * the editor Save button. Never obtains a new base revision from props.
 */
export async function submitNoteSession(session:NoteViewSession,adapter:NoteJournalAdapter):Promise<boolean>{
 if(session.isComposing||session.isPreparingAttachment||session.currentStatus==='submitting')return false;
 if(!session.isDirty){await adapter.flush();return true;}
 if(!adapter.syncSession(session))return false;await adapter.flush();const capture=adapter.captureForCommit(session),outcome=await session.submit();
 if(outcome.status!=='saved'||!outcome.result?.note)return false;
 if(capture&&JSON.stringify([outcome.result.note.body,session.inspect().selection??null])===capture.bodyKey)adapter.confirmCommitted(capture);
 await adapter.flush();return outcome.acknowledged&&!session.isDirty;
}

import type {WorkbenchUiSession} from '../workbench/WorkbenchUiSession';
import type {NoteCreationRecoveryPort} from './NoteCreationSession';
import {parseNoteCreationRecovery} from '../../shared/note-creation-recovery';

/** Reuses the UI sidecar's original CAS writer and bounded backup contract.
 * It stores a pending operation, never submits canonical note content itself. */
export function noteCreationRecoveryPort(ui:WorkbenchUiSession,active:()=>boolean):NoteCreationRecoveryPort{
 return{
  active,
  async load(){
   await ui.start();if(!active())throw Error('CREATION_PROJECT_CHANGED');
   const before=ui.get();if(!['ready','saving'].includes(before.status))throw Error('CREATION_RECOVERY_NOT_READY');
   if((before.pending||before.status==='saving')&&!await ui.flush())throw Error('CREATION_RECOVERY_NOT_CONFIRMED');
   const state=ui.get();if(state.pending||state.status!=='ready')throw Error('CREATION_RECOVERY_NOT_CONFIRMED');
   return state.state.pending_note_creation?parseNoteCreationRecovery(state.state.pending_note_creation):null;
  },
  async save(request){
   if(!active())return false;
   const value=request?parseNoteCreationRecovery(request):null;
   if(!ui.update({pending_note_creation:value})||!await ui.retry()||!active())return false;
   const state=ui.get();return state.status==='ready'&&!state.pending&&JSON.stringify(state.state.pending_note_creation??null)===JSON.stringify(value);
  },
 };
}

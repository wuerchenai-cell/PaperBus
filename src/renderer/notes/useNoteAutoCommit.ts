import {useEffect,useRef} from 'react';import type {NoteViewSession} from './NoteViewSession';
/** Only schedule a fresh dirty generation. Errors/conflicts require an explicit
 * retry; the original journal, request identity and CAS remain authoritative. */
export function useNoteAutoCommit(session:NoteViewSession,blocked:boolean,save:()=>Promise<void>,onFailure:(message:string)=>void){
 const callbacks=useRef({save,onFailure});callbacks.current={save,onFailure};
 const gate=useRef({session,attempted:-1,paused:false});if(gate.current.session!==session)gate.current={session,attempted:-1,paused:false};
 const generation=session.currentGeneration,status=session.currentStatus,dirty=session.isDirty,composing=session.isComposing,attachment=session.isPreparingAttachment;
 useEffect(()=>{if(status==='saved'&&!dirty)gate.current.paused=false;if(blocked||!dirty||composing||attachment||gate.current.paused||gate.current.attempted===generation||status==='conflict'||status==='error'||status==='submitting')return;const timer=setTimeout(()=>{
  if(session.currentGeneration!==generation||!session.isDirty||session.isComposing||session.isPreparingAttachment||['conflict','error','submitting'].includes(session.currentStatus))return;
  gate.current.attempted=generation;void callbacks.current.save().then(()=>{if(gate.current.session===session&&(['error','conflict'].includes(session.currentStatus)||session.isDirty&&session.currentGeneration===generation))gate.current.paused=true;}).catch(()=>{if(gate.current.session===session)gate.current.paused=true;callbacks.current.onFailure('自动保存回执未确认，草稿保留。请用立即保存明确重试，不会自动循环覆盖。');});
 },1200);return()=>clearTimeout(timer);},[session,blocked,generation,status,dirty,composing,attachment]);
}

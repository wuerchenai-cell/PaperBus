import {useEffect,useRef,useState} from 'react';
import {researchRecoveryKey,type ResearchRecoveryEntry} from '../../shared/research-recovery-api';

interface Context { owner:object; scope:unknown }
interface Consent { context:Context; key:string; generation:number; record:string }
const keyOf=(entry:ResearchRecoveryEntry)=>researchRecoveryKey(entry.record.identity);
const matches=(consent:Consent,entry:ResearchRecoveryEntry)=>consent.key===keyOf(entry)
 &&consent.generation===entry.generation&&consent.record===JSON.stringify(entry.record);

/** Local confirmation only; the journal still enforces its own exact-generation CAS. */
export function useRecoveryDiscard(owner:object,scope:unknown,entries:readonly ResearchRecoveryEntry[]){
 const context=useRef<Context>({owner,scope});
 if(context.current.owner!==owner||context.current.scope!==scope)context.current={owner,scope};
 const held=useRef<Consent|null>(null);
 const [visible,setVisible]=useState<Consent|null>(null);
 const current=(consent:Consent)=>consent.context===context.current&&entries.some(entry=>matches(consent,entry));
 const clear=()=>{held.current=null;setVisible(null);};
 useEffect(()=>{
  const previous=held.current;
  if(previous&&!current(previous)){
   held.current=null;
   setVisible(value=>value===previous?null:value);
  }
 });
 return {
  begin(entry:ResearchRecoveryEntry){
   const consent={context:context.current,key:keyOf(entry),generation:entry.generation,record:JSON.stringify(entry.record)};
   if(!current(consent))return;
   held.current=consent;setVisible(consent);
  },
  confirmed(entry:ResearchRecoveryEntry){return Boolean(visible&&current(visible)&&matches(visible,entry));},
  cancel:clear,
  take(entry:ResearchRecoveryEntry){
   const consent=held.current;
   if(!consent||!current(consent)||!matches(consent,entry))return false;
   // Consume before awaiting IO. Its eventual reply cannot clear a later consent.
   clear();return true;
  },
 };
}

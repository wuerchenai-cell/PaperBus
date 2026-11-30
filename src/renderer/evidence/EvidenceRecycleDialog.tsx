import {useEffect,useRef,useSyncExternalStore} from 'react';
import type {EvidenceRecord} from '../../shared/evidence-api';
import type {ResourceLifecycleSession} from '../resources/ResourceLifecycleSession';
import {ResourceLifecycleControls} from '../resources/ResourceLifecycleControls';

export function EvidenceRecycleDialog({entry,session,onClose,onApplied}:{
  entry:EvidenceRecord;session:ResourceLifecycleSession;onClose:()=>void;onApplied:()=>Promise<void>;
}){
  const state=useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot);
  const dialog=useRef<HTMLElement>(null);
  const locked=['preparing','submitting','uncertain'].includes(state.phase)||session.leaving;
  const resource={id:entry.id,type:'evidence',title:entry.anchor.quote.slice(0,120)||`第 ${entry.anchor.page_index+1} 页区域摘录`,revision:entry.revision,lifecycle:entry.lifecycle};
  useEffect(()=>{
    const prior=document.activeElement;
    dialog.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    return()=>{if(prior instanceof HTMLElement&&prior.isConnected)prior.focus({preventScroll:true});};
  },[]);
  const close=()=>{if(!locked&&session.reset())onClose();};
  return <div className="pb-agent-backdrop"><section ref={dialog} className="pb-agent-dialog" role="dialog" aria-modal="true" aria-label="回收摘录" onKeyDown={event=>{
    if(event.nativeEvent.isComposing)return;
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}
    if(event.key==='Tab'){
      const targets=[...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href]')],first=targets[0],last=targets.at(-1);
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
    }
  }}>
    <header><h2>回收摘录</h2><button type="button" disabled={locked} onClick={close}>返回摘录</button></header>
    <div style={{padding:16,overflow:'auto',maxHeight:'65vh'}}>
      <blockquote>{entry.anchor.quote||'区域摘录'}</blockquote>
      <p>第 {entry.anchor.page_index+1} 页。确认回收后，可以从回收站还原，或按 Ctrl+Z 撤销回收。</p>
      <ResourceLifecycleControls resource={resource} session={session} onApplied={onApplied}/>
    </div>
  </section></div>;
}

import {useCallback,useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {CanvasSession} from './CanvasSession';
import type {CloseAttempt} from './prepareWorkbenchClose';
export function useCanvasSession(options?:{beforeClose?:(attempt:CloseAttempt)=>Promise<boolean>;finalClose?:()=>boolean}){
 const optionsRef=useRef(options);optionsRef.current=options;
 const [session]=useState(()=>new CanvasSession(window.paperbusWorkspace));
 const state=useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot);
 useEffect(()=>{void session.start();let closeGeneration=0;const final=()=>{try{if(optionsRef.current?.finalClose?.()===false){session.cancelClose();return false;}return true;}catch{session.cancelClose();return false;}};
  const unlisten=window.paperbusWorkspace.onBeforeClose(async()=>{
   const generation=++closeGeneration;
   const attempt:CloseAttempt={isCurrent:()=>generation===closeGeneration};
   try{if(optionsRef.current?.beforeClose&&!await optionsRef.current.beforeClose(attempt))return false;if(!attempt.isCurrent())return false;if(!await session.prepareClose())return false;if(!attempt.isCurrent())return false;return final();}catch{if(attempt.isCurrent())session.cancelClose();return false;}
  });
  const unfinal=window.paperbusWorkspace.onFinalizeClose?.(final),cancel=window.paperbusWorkspace.onCloseCancelled?.(()=>{closeGeneration++;session.cancelClose();});return()=>{closeGeneration++;session.cancelClose();unlisten();unfinal?.();cancel?.();};
 },[session]);
 const flush=useCallback(()=>session.flush(),[session]);
 const getDocument=useCallback(()=>session.getSnapshot().document,[session]);
 return{state,historyAction:session.historyAction,historyState:()=>session.historyState(),command:session.dispatch,retry:()=>session.retry(),resolveConflict:()=>session.resolveConflict(copy=>window.paperbusWorkspace.saveConflictCopy(copy)),flush,getDocument};
}

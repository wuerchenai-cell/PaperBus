import {useEffect} from 'react';
/** Synchronous capture closes the gap before a controlled input's change/effect
 * reaches its draft session. Never treat an unfinished IME phrase as saved. */
export function useToolCompositionGuard(session:{setViewComposing:(id:string,active:boolean)=>void},viewId:string){
 useEffect(()=>()=>session.setViewComposing(viewId,false),[session,viewId]);
 return{onCompositionStartCapture:()=>session.setViewComposing(viewId,true),onCompositionEndCapture:()=>session.setViewComposing(viewId,false)};
}

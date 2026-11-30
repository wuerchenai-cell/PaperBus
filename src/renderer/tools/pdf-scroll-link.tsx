import React,{createContext,useContext,useLayoutEffect,useMemo,useRef,useSyncExternalStore} from 'react';
import {PdfScrollLinkSession,type LinkedPdfView} from './PdfScrollLinkSession';
const Context=createContext<PdfScrollLinkSession|null>(null);
const empty={views:[] as readonly LinkedPdfView[],peers:Object.create(null) as Readonly<Record<string,string>>,notices:Object.create(null) as Readonly<Record<string,string>>};
const noopSubscribe=()=>()=>{},emptySnapshot=()=>empty;
export function PdfScrollLinkProvider({scope,children}:{scope:string;children:React.ReactNode}){
 const session=useMemo(()=>new PdfScrollLinkSession(),[scope]);
 return <Context.Provider value={session}>{children}</Context.Provider>;
}
export function usePdfScrollLink(view:LinkedPdfView,receive:(progress:number)=>boolean){
 const session=useContext(Context),current=useRef({view,receive});current.current={view,receive};
 const registration=useRef<ReturnType<PdfScrollLinkSession['register']>|null>(null);
 const state=useSyncExternalStore(session?.subscribe??noopSubscribe,session?.getSnapshot??emptySnapshot,emptySnapshot);
 useLayoutEffect(()=>{
  if(!session)return;
  const own=session.register(current.current.view,p=>current.current.receive(p));registration.current=own;
  return()=>{if(registration.current===own)registration.current=null;own.remove();};
 },[session,view.id]);
 useLayoutEffect(()=>{registration.current?.update(view);},[session,view.id,view.identity,view.label,view.active]);
 const peerId=state.peers[view.id],peer=state.views.find(v=>v.id===peerId),notice=state.notices[view.id];
 const controls=session?<span style={{display:'inline-flex',alignItems:'center',flexWrap:'wrap',gap:6,maxWidth:'100%'}}>
  <label title="仅联动相对页进度，不是内容自动匹配；倍率与笔记保持独立。">联动阅读 <select aria-label={`${view.id} 联动阅读`} value={peerId??''} disabled={!view.active&&!peerId} style={{maxWidth:'min(240px,100%)'}} onChange={event=>{if(event.currentTarget.value)session.pair(view.id,event.currentTarget.value);else session.unpair(view.id);}}>
   <option value="">独立阅读</option>
   {state.views.filter(v=>v.id!==view.id).map(v=><option key={v.id} value={v.id} disabled={!v.active||Boolean(state.peers[v.id]&&state.peers[v.id]!==view.id)}>{v.label}{!v.active?'（暂停）':''}</option>)}
  </select></label>
  {peerId&&<><button type="button" aria-label={`${view.id} 停止联动`} onClick={()=>session.unpair(view.id)}>停止联动</button><small role="status">{view.active&&peer?.active?'按相对页进度联动 · 倍率独立':'联动已暂停 · 保留当前阅读位置'}</small></>}
  {notice&&<small role="status">{notice}</small>}
 </span>:null;
 return {controls,publish:(progress:number|null)=>{if(progress!==null)registration.current?.publish(progress);}};
}

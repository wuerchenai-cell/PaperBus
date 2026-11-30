import{useEffect,useMemo,useRef,useState}from'react';import type{NativeNoteWindowInitData}from'../../shared/native-note-api';import type{ToolViewInstance}from'../../shared/workspace';import{useNoteHost}from'./useNoteHost';import{NoteDraftRecovery}from'./NoteDraftRecovery';import './native-note-host.css';
import {NativeDraftConflictPanel} from './NativeDraftConflictPanel';
export function NativeNoteHostApp(){
 const bridge=window.paperbusNativeNote,ref=useRef<ReturnType<typeof useNoteHost>|null>(null),jumpLock=useRef(false);
 const[init,setInit]=useState<NativeNoteWindowInitData|null>(null),[error,setError]=useState(''),[recover,setRecover]=useState(false);
 const host=useNoteHost(undefined,id=>{void(async()=>{
  if(jumpLock.current)return;
  jumpLock.current=true;
  try{
   if(!await ref.current?.prepareReading())return;
   if(!bridge||await bridge.jumpEvidence(id)!==true)throw Error('Source jump unconfirmed');
   setError('');
  }catch{setError('原文尚未打开，当前笔记和阅读位置保留；请核对来源后重试。');}
  finally{jumpLock.current=false;}
 })();});
 ref.current=host;
 useEffect(()=>{let alive=true;void bridge?.init().then(r=>{if(alive)setInit(r);}).catch(()=>setError('笔记窗口初始化未确认，请保留草稿并回主工作台核对。'));return()=>{alive=false;};},[bridge]);
 useEffect(()=>bridge?.onNoteUpdated(()=>{void ref.current?.refreshNotes();}),[bridge]);
 useEffect(()=>{const stop=window.paperbusWorkspace.onBeforeClose(()=>ref.current?.preparePackage()??Promise.resolve(false)),final=window.paperbusWorkspace.onFinalizeClose?.(()=>Boolean(ref.current&&!ref.current.isComposing()&&!ref.current.isPreparingAttachment()));return()=>{stop();final?.();};},[]);
 const view=useMemo<ToolViewInstance|null>(()=>init?{view_id:init.viewId,tool_type:'note',tool_version:'1.0.0',resource_refs:[{entity_id:init.noteId,entity_type:'note',binding:'live',revision:init.revision}],rect:{x:0,y:0,width:800,height:650},z_order:1,state_version:1,local_state:{scroll_left:0,scroll_top:0,selection:null}}:null,[init]);
 return<div className="native-note-host"><header><span>PaperBus · 独立笔记</span><strong>{init?.title??'正在读取笔记…'}</strong><button onClick={()=>void bridge?.resetToPrimary()}>找回主屏</button>{host.recovery.length>0&&<button onClick={()=>setRecover(true)}>待恢复草稿 {host.recovery.length}</button>}</header>{error&&<p role="alert">{error}</p>}{host.canonicalReadOnly&&<p role="alert">项目规范正文只读。可识别的已有内容与本地稿保留；请回主工作台核对不支持的记录。</p>}<main>{view&&host.renderNote(view)}</main><footer role="status" data-testid="native-note-draft-status">{host.draftState.message||(host.draftState.persisted?'草稿已保存在项目':'草稿保存未确认')}{host.notice&&host.notice!==host.draftState.message&&' · '+host.notice}<NativeDraftConflictPanel state={host.draftState} canProceed={()=>!host.isComposing()&&!host.isPreparingAttachment()} onResolve={host.resolveDraftConflict}/>{host.draftState.status==='error'&&<button onClick={()=>void host.retryDrafts()}>重试草稿写盘</button>}</footer>{recover&&<NoteDraftRecovery items={host.recovery} noteTitleOf={()=>init?.title} onRestore={item=>{void host.restoreDraft(item);setRecover(false);}} onSaveAsCopy={item=>void host.saveAsCopy(item)} onDiscard={item=>void host.discardDraft(item)} onDismiss={()=>setRecover(false)}/>}</div>;
}

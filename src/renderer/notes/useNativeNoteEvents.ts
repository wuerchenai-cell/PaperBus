import{useEffect,useRef}from'react';
import type{EvidenceRecord}from'../../shared/evidence-api';
type Scope={projectKey:string|null;workspaceId:string|null;active:boolean;writable:boolean};
interface Options{
 api:Pick<Window['paperbusWorkspace'],'onNativeNoteEvent'|'getProjectContext'|'listEvidence'>;
 scope:()=>Scope;acquire:(owner:string)=>boolean;release:(owner:string)=>void;
 prepare:()=>Promise<boolean>;refresh:()=>Promise<unknown>;open:(entry:EvidenceRecord)=>void;notice:(message:string)=>void;
}
/** Keep one owned source request; a stale response never opens another workspace. */
export function useNativeNoteEvents(options:Options){
 const current=useRef(options);current.current=options;
 const scope=options.scope(),scopeKey=JSON.stringify([scope.active,scope.projectKey,scope.workspaceId]),lifetime=useRef({key:scopeKey,epoch:0});
 if(lifetime.current.key!==scopeKey)lifetime.current={key:scopeKey,epoch:lifetime.current.epoch+1};
 useEffect(()=>{
  let alive=true,busy=false;const api=options.api;
  const unsubscribe=api.onNativeNoteEvent?.(event=>{
   const port=current.current,origin=port.scope(),epoch=lifetime.current.epoch;
   const present=()=>{const now=current.current.scope();return alive&&lifetime.current.epoch===epoch&&current.current.api===api&&now.active&&now.projectKey===origin.projectKey&&now.workspaceId===origin.workspaceId;};
   if(!present())return;
   if(event.kind==='updated'){void port.refresh().catch(()=>{if(present())current.current.notice('笔记列表尚未刷新，原笔记与草稿保留；请稍后重试。');});return;}
   if(busy)return;
   if(!origin.projectKey||!origin.workspaceId||!origin.writable){port.notice('工作区尚未就绪，原文尚未打开；请先确认项目和布局保存状态后重试。');return;}
   const owner='native-source-'+crypto.randomUUID().replaceAll('-','');
   if(!port.acquire(owner)){port.notice('原文尚未打开，请先完成当前输入、保存或冲突处理，再点击来源。');return;}
   busy=true;port.notice('正在定位来源…');
   void(async()=>{
    try{
     if(!await port.prepare()){if(present())current.current.notice('原文尚未打开，请先结束组词并确认草稿保存，再点击来源。');return;}
     if(!present())return;
     const before=await api.getProjectContext();if(!present()||before.path_key!==origin.projectKey)throw Error('SOURCE_PROJECT_CHANGED');
     const rows=await api.listEvidence();if(!present())return;
     const after=await api.getProjectContext();if(!present())return;
     if(after.path_key!==before.path_key)throw Error('SOURCE_PROJECT_CHANGED');
     if(!current.current.scope().writable)throw Error('SOURCE_LAYOUT_NOT_WRITABLE');
     const entry=rows.find(row=>row.id===event.evidenceId&&row.lifecycle==='active');
     if(!entry){current.current.notice('来源记录暂不可用，可能已移入回收站；引用和笔记正文保持，请核对来源后重试。');return;}
     current.current.open(entry);
    }catch{if(present())current.current.notice('原文尚未打开，当前笔记和阅读位置保留；请核对来源及项目状态后重试。');}
    finally{busy=false;port.release(owner);}
   })();
  });
  return()=>{alive=false;unsubscribe?.();};
 },[options.api]);
}

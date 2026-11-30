import type {NativeLeaveGuard} from './NativeLeaveGuard';

export interface CloseAttempt {isCurrent():boolean}
export interface WorkbenchClosePreparation {
 attempt:CloseAttempt;
 guard:NativeLeaveGuard;
 flushParse:()=>Promise<boolean>;
 flushAnnotations?:()=>Promise<boolean>;
 captureHtml:()=>Promise<boolean>;
 flushMaps:()=>Promise<boolean>;
 flushDock:()=>boolean;
 captureWeb:()=>Promise<boolean>;
 bibliographyReady:()=>boolean;
 researchReady:()=>boolean;
 notify:(message:string)=>void;
}

/** The public workbench's content preparation, before the canvas is frozen. */
export async function prepareWorkbenchClose(p:WorkbenchClosePreparation):Promise<boolean>{
 if(!p.attempt.isCurrent())return false;
 const parseSaved=await p.flushParse();
 // A native timeout/cancellation can happen while the durable draft write waits.
 // An obsolete attempt must never acquire fresh ownership after that wait.
 if(!p.attempt.isCurrent())return false;
 if(!parseSaved){p.notify('解析输入尚未确认写盘，请重试写盘或导出输入副本后再关闭。');return false;}
 const annotationsSaved=await (p.flushAnnotations?.()??Promise.resolve(true));
 if(!p.attempt.isCurrent())return false;
 if(!annotationsSaved){p.notify('批注草稿尚未确认写盘，或正在输入法组词。请完成输入并重试保存后再关闭，原稿保持。');return false;}
 const owner=p.guard.begin();
 if(!owner){p.notify('请先确认资料回收还原、摘录提问、证据图生成、HTML、AI采用或笔记副本的保存回执，保存书目，并处理资料质量 / 解析的未提交输入，再关闭软件。');return false;}
 let ready=false;
 const current=()=>p.attempt.isCurrent()&&p.guard.isCurrent(owner);
 const refused=(message:string)=>{if(current())p.notify(message);return false;};
 try{
  const html=await p.captureHtml();if(!current())return false;
  if(!html)return refused('HTML 阅读位置尚未确认保存，请保留窗口并重试关闭。');
  const maps=await p.flushMaps();if(!current())return false;
  if(!maps)return refused('思维导图改动尚未确认保存，请在导图中重试保存后再关闭。');
  if(!p.flushDock())return refused('停靠布局尚未确认保存，请保留窗口并重试保存后再关闭。');
  if(!current())return false;
  const web=await p.captureWeb();if(!current())return false;
  if(!web)return refused('网页阅读位置尚未确认保存，请保留窗口并重试关闭。');
  if(!p.bibliographyReady())return refused('书目信息尚未确认保存，请处理书目输入后再关闭。');
  if(!p.researchReady())return refused('研究目标、比较或研究工具仍有未提交输入，请保存或明确处理后再关闭。');
  ready=current();
  return ready;
 }catch(error){
  if(current())p.notify('关闭前保存未完成，请保留窗口并重试；现有内容未被放弃。');
  throw error;
 }finally{p.guard.finish(owner,ready);}
}

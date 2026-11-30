/** A preparation cancellation stops waiting, never rolls back a durable save. */
export interface PackagePreparationAttempt{owner:string;signal:AbortSignal}
export interface PackagePreparation{
 attempt:PackagePreparationAttempt;
 webActive:()=>boolean;
 flushParse:()=>Promise<boolean>;
 acquire:(owner:string)=>boolean;
 release:(owner:string)=>void;
 captureHtml:()=>Promise<boolean>;
 flushMaps:()=>Promise<boolean>;
 flushNotes:()=>Promise<boolean>;
 flushDock:()=>boolean;
 flushEvidence:()=>Promise<void>;
 flushLayout:()=>Promise<void>;
 bibliographyReady:()=>boolean;
 researchReady:()=>boolean;
 notify:(message:string)=>void;
}
export async function prepareResearchPackage(p:PackagePreparation):Promise<boolean>{
 const{signal,owner}=p.attempt,current=()=>!signal.aborted;
 if(!current())return false;
 const refused=(message:string)=>{if(current())p.notify(message);return false;};
 if(p.webActive())return refused('请先从交互网页返回，保存现场后再导出研究包。');
 const parsed=await p.flushParse();if(!current())return false;
 if(!parsed)return refused('解析输入仍在处理或尚未确认写盘；请先重试写盘，再导出研究包。');
 if(!p.acquire(owner))return refused('请先确认正在进行的保存或采用回执，并处理书目、资料质量或解析输入，再导出研究包。');
 let ready=false;const cancel=()=>p.release(owner);signal.addEventListener('abort',cancel,{once:true});
 try{
  const html=await p.captureHtml();if(!current())return false;if(!html)return refused('HTML 阅读位置尚未确认，请保留窗口并重试保存。');
  const maps=await p.flushMaps();if(!current())return false;if(!maps)return refused('思维导图仍有未确认稿，请重试保存后再导出研究包。');
  const notes=await p.flushNotes();if(!current())return false;if(!notes)return refused('笔记或草稿尚未确认保存，请保留窗口后重试。');
  if(!p.flushDock())return refused('停靠布局尚未确认保存，请重试后再导出研究包。');if(!current())return false;
  await p.flushEvidence();if(!current())return false;
  await p.flushLayout();if(!current())return false;
  if(!p.bibliographyReady())return refused('书目信息尚未确认保存，请处理输入后再导出研究包。');
  if(!p.researchReady())return refused('研究目标、比较或工具仍有未提交输入，请处理后再导出研究包。');
  ready=current();return ready;
 }catch{if(current())p.notify('准备研究包时保存尚未确认，现有内容保留，请重试。');return false;}
 finally{signal.removeEventListener('abort',cancel);if(!ready)p.release(owner);}
}

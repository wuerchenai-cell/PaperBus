import{CanvasHistory}from'./CanvasHistory';
import type {CanvasApi,CanvasCommitRequest} from '../../shared/canvas-api';
import type {ViewCommand,WorkspaceDocument} from '../../shared/workspace';
import {parseWorkspaceSessionDocument,applyViewCommand} from '../../domain/workspace/runtime';
import {canvasFailure,safeCanvasDiagnostic,type CanvasDiagnostic} from '../../shared/canvas-diagnostic';
import type {PreserveConflictCopy} from '../../shared/conflict-copy-api';
import {LocalReadTimeout,withLocalReadDeadline} from '../async/local-read-deadline';
export interface CanvasSessionSnapshot{document:WorkspaceDocument|null;status:'loading'|'saved'|'saving'|'error'|'conflict'|'read_only'|'closing';pending:number;canUndo?:boolean;canRedo?:boolean;persisted:boolean;message:string;code?:string;diagnostic?:CanvasDiagnostic}
interface Pending{command:ViewCommand;key:string;request?:CanvasCommitRequest}
type Host=Pick<CanvasApi,'loadCanvas'|'commitCanvas'>;
function coalesceKey(command:ViewCommand):string|null{return command.type==='SetViewport'?'viewport':command.type==='SetCanvasRect'?'rect:'+command.view_id:command.type==='UpdateViewState'?'state:'+command.view_id:null;}
/** Owns unsent commands, not canonical content. A slow acknowledgement never replaces newer UI state. */
export class CanvasSession{
 private snapshot:CanvasSessionSnapshot={document:null,status:'loading',pending:0,persisted:false,message:'正在恢复工作区…'};
 private history=new CanvasHistory();private replaying=false;
 private base:WorkspaceDocument|null=null;
 private listeners=new Set<()=>void>();
 private queue:Pending[]=[];
 private started:Promise<void>|null=null;
 private initialLoading=false;
 private draining:Promise<void>|null=null;
 private closing=false;
 private closeGeneration=0;
 private resolvingConflict=false;
 constructor(private readonly host:Host){}
 getSnapshot=():CanvasSessionSnapshot=>this.snapshot;
 subscribe=(listener:()=>void):(()=>void)=>{this.listeners.add(listener);return()=>this.listeners.delete(listener);};
 private publish(patch:Partial<CanvasSessionSnapshot>):void{this.snapshot={...this.snapshot,...patch,pending:this.queue.length,canUndo:this.history.canUndo,canRedo:this.history.canRedo};for(const listener of this.listeners)listener();}
 start():Promise<void>{
  if(!this.started){
   this.initialLoading=true;
   // Own the shared Promise before loading notifications can reenter start().
   this.started=Promise.resolve().then(async()=>{
    this.publish({status:'loading',document:null,persisted:false,message:'正在读取原布局…',code:undefined,diagnostic:undefined});
    try{
     const loaded=await withLocalReadDeadline(()=>this.host.loadCanvas());
     if(!loaded.document||loaded.status==='error'){
      this.publish({status:'error',document:null,message:loaded.message||'布局读取失败，原文件已保留，请重新读取。',code:loaded.code,diagnostic:safeCanvasDiagnostic(loaded.diagnostic)??undefined});return;
     }
     const doc=parseWorkspaceSessionDocument(loaded.document);this.base=doc;
     this.publish({document:doc,persisted:loaded.persisted,status:loaded.status==='read_only'?'read_only':'saved',message:loaded.message||'',code:loaded.code,diagnostic:safeCanvasDiagnostic(loaded.diagnostic)??undefined});
    }catch(error){
     this.publish({status:'error',document:null,...canvasFailure('load','transport',undefined),message:error instanceof LocalReadTimeout?'布局读取等待超时，原文件保留；请重新读取布局。':'布局读取尚未确认，原文件保留；请重新读取布局。'});
    }finally{this.initialLoading=false;}
   });
  }
  return this.started;
 }
 dispatch=(command:ViewCommand):boolean=>{
  if(!this.base||!this.snapshot.document||this.snapshot.status==='read_only'||this.closing)return false;
  try{
   const next=applyViewCommand(this.snapshot.document,command),last=this.queue.at(-1),key=coalesceKey(command);
   if(last&&!last.request&&key&&coalesceKey(last.command)===key)last.command=structuredClone(command);
   else this.queue.push({command:structuredClone(command),key:'layout_'+crypto.randomUUID().replaceAll('-','')});
   if(!this.replaying)this.history.record(this.snapshot.document,command);
   const paused=this.snapshot.status==='error'||this.snapshot.status==='conflict';
   this.publish({document:next,status:paused?this.snapshot.status:'saving'});if(!paused)this.kick();return true;
  }catch{this.publish({message:'这项布局操作无法应用，原状态仍保留。'});return false;}
 };
 historyState(){return{version:this.history.version,undo:this.history.target('undo'),redo:this.history.target('redo'),undoKind:this.history.kind('undo'),redoKind:this.history.kind('redo'),undoAt:this.history.at('undo')};}
 historyAction=(direction:'undo'|'redo'):boolean=>{if(!['saved','saving'].includes(this.snapshot.status)||this.closing)return false;this.replaying=true;try{const ok=this.history.apply(direction,this.dispatch);if(ok)this.publish({});return ok;}finally{this.replaying=false;}};
 private kick():void{
  if(this.draining||!this.queue.length)return;
  this.draining=this.drain().finally(()=>{this.draining=null;if(this.queue.length&&(this.snapshot.status==='saving'||this.snapshot.status==='closing'))this.kick();});
 }
 private async drain():Promise<void>{
  while(this.queue.length&&this.base){
   const first=this.queue[0];if(!first.request)first.request={expectedRevision:this.base.revision,idempotencyKey:first.key,command:structuredClone(first.command)};
   try{
    const result=await this.host.commitCanvas(first.request);
    if(result.status!=='saved'||!result.document){this.publish({status:result.status==='conflict'?'conflict':result.status==='read_only'?'read_only':'error',message:result.message||'布局保存失败，当前修改仍保留。',code:result.code,diagnostic:safeCanvasDiagnostic(result.diagnostic)??undefined});return;}
    const confirmed=parseWorkspaceSessionDocument(result.document);this.base=confirmed;this.queue.shift();
    let visible=confirmed;
    try{for(const pending of this.queue)visible=applyViewCommand(visible,pending.command);}catch{this.publish({status:'conflict',persisted:true,code:'CANVAS_REAPPLY_CONFLICT',diagnostic:undefined,message:'已保存布局与待保存操作发生冲突，未确认修改仍保留。'});return;}
    this.publish({document:visible,status:this.queue.length?'saving':'saved',persisted:true,message:'',code:undefined,diagnostic:undefined});
   }catch{this.publish({status:'error',...canvasFailure('commit','transport',undefined)});return;}
  }
 }
 async flush():Promise<void>{
  await this.start();
  if(!this.base||this.snapshot.status==='error'||this.snapshot.status==='conflict'||this.snapshot.status==='read_only')throw new Error(this.snapshot.message||'Canvas is not writable');
  do{
   if(this.queue.length)this.kick();
   if(this.draining)await this.draining;
   const current=this.getSnapshot();
   if(current.status==='error'||current.status==='conflict'||current.status==='read_only')throw new Error(current.message||'Pending canvas commands');
  }while(this.queue.length||this.draining);
 }
 async retry():Promise<void>{
  if(this.closing)throw Error('正在关闭工作区；请先取消关闭，再重试布局。');
  // Only a failed initial read can retire its completed read attempt. Unknown
  // commit acknowledgements always retain the original base and request queue.
  if(!this.base&&!this.initialLoading&&this.snapshot.status==='error')this.started=null;
  await this.start();if(this.closing||!this.base||this.snapshot.status==='read_only')throw new Error(this.snapshot.message||'Canvas is unavailable');
  if(this.draining)await this.draining;
  this.publish({status:this.queue.length?'saving':'saved',message:''});this.kick();await this.flush();
 }
 /** Explicit user action only. An uncertain ACK must use retry(), never rebase. */
 async resolveConflict(preserve:PreserveConflictCopy):Promise<boolean>{
  if(this.resolvingConflict||this.snapshot.status!=='conflict'||this.snapshot.code!=='STALE_CANVAS_REVISION'||!this.snapshot.document)throw Error('只能处理已明确确认的布局版本冲突；未确认回执请使用重试。');
  this.resolvingConflict=true;
  try{
   if(this.draining)await this.draining;
   const pending=JSON.stringify(this.queue),local=structuredClone(this.snapshot.document),loaded=await withLocalReadDeadline(()=>this.host.loadCanvas());
   if(loaded.status!=='ready'||!loaded.document)throw Error('无法读取最新布局，当前修改仍保留。');
   const remote=parseWorkspaceSessionDocument(loaded.document);
   // Validate replay before saving a copy or changing any local baseline.
   let visible=remote;for(const item of this.queue)visible=applyViewCommand(visible,item.command);
   const copy=await preserve({kind:'canvas',local,remote:structuredClone(remote),pending:structuredClone(this.queue)});
   if(copy.status!=='saved')throw Error(copy.message||'冲突副本未保存，未继续提交。');
   if(JSON.stringify(this.queue)!==pending)throw Error('保存副本期间又有新操作，当前修改保留，请重新处理冲突。');
   this.base=remote;this.history=new CanvasHistory();
   for(const item of this.queue){item.request=undefined;item.key='layout_'+crypto.randomUUID().replaceAll('-','');}
   this.publish({document:visible,status:'conflict',message:'双方布局副本已保留，正在保存你明确选择的本窗口操作。'});
   await this.retry();this.publish({message:'冲突已处理；双方布局副本保存在 '+copy.path});return true;
  }finally{this.resolvingConflict=false;}
 }
 async prepareClose():Promise<boolean>{
  const generation=++this.closeGeneration;
  await this.start();if(generation!==this.closeGeneration)return false;this.closing=true;const previous=this.snapshot.status;
  if(!this.queue.length&&(previous==='read_only'||(previous==='error'&&!this.snapshot.document)))return true;
  if(previous==='saved'||previous==='saving')this.publish({status:'closing'});
  try{await this.flush();return generation===this.closeGeneration;}catch{if(generation!==this.closeGeneration)return false;this.closing=false;if(this.snapshot.status==='closing')this.publish({status:'error',message:'仍有未保存布局，请保留窗口后重试。'});return false;}
 }
 cancelClose():void{this.closeGeneration++;this.closing=false;if(this.snapshot.status==='closing')this.publish({status:this.queue.length?'saving':'saved',message:''});}
}

import type {WorkspaceApi,NoteRecord} from '../../shared/workspace-api';
import type {VersionedBody} from '../../shared/domain';
import {isValidEntityId} from '../../shared/domain';
import {createEmptyBody} from '../../domain/notes/NoteService';
import {isProjectContext} from '../../shared/project-context';
import {parseNoteCreationRecovery,type NoteCreationRecovery} from '../../shared/note-creation-recovery';

export interface NoteCreationRecoveryPort{
 load():Promise<NoteCreationRecovery|null>;
 save(request:NoteCreationRecovery|null):Promise<boolean>;
 active?():boolean;
}
export interface NoteCreationState{
 status:'loading'|'idle'|'saving'|'unconfirmed'|'error'|'saved';
 busy:boolean;message:string;request:NoteCreationRecovery|null;
 durable:boolean;note:NoteRecord|null;recoveryLoaded:boolean;
}
type Api=Pick<WorkspaceApi,'saveNote'|'snapshot'>&Partial<Pick<WorkspaceApi,'getProjectContext'>>;
type Options={recovery?:NoteCreationRecoveryPort;canWrite?:()=>boolean;keyFactory?:()=>string;acknowledgementMs?:number};
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
function failureMessage(reason:string|undefined,stage:string):string{
 if(reason==='CREATION_PROJECT_CHANGED')return'项目已切换或身份未确认，原请求保留，未向新项目继续创建。';
 if(reason==='CREATION_READ_ONLY_OR_BUSY')return'当前正文只读、正在组词或处理图片，原新建请求保持；请完成当前操作后再显式重试。';
 if(reason==='CREATION_SAVED_BUT_BUSY')return'笔记已核对保存，当前输入法组合或图片处理尚未结束，未切换焦点；请完成当前操作后重试确认原请求。';
 if(stage==='recovery')return'原新建请求尚未确认写盘，未开始正式创建；请保留窗口并重试，或先复制本地请求。';
 if(stage==='readback')return'新建回执已收到，但当前活动笔记未核对成功；可能已被修改或回收。原请求保留，不恢复旧正文或重新建一篇。';
 if(stage==='clear')return'笔记已核对保存，恢复请求收尾尚未确认；请重试同一次请求，不会再建一篇。';
 return'新建保存回执未确认，正文可能已经写入。原请求与重试标识保留；请显式重试确认，不要重新创建。';
}

/** Exactly one unconfirmed creation intention. Only the existing saveNote owns
 * canonical content; this class retains its retry key, never a second note DB. */
export class NoteCreationSession{
 private pending:NoteCreationRecovery|null=null;
 private pendingProjectKey:string|null|undefined=undefined;
 private durable=false;
 private initialized:boolean;
 private loading:Promise<boolean>|null=null;
 private running:Promise<NoteRecord|null>|null=null;
 private listeners=new Set<()=>void>();
 private operationDeadline:number|null=null;
 private state:NoteCreationState;
 constructor(private readonly api:Api,private readonly options:Options={}){
  this.initialized=!options.recovery;
  this.state={status:options.recovery?'loading':'idle',busy:!!options.recovery,message:'',request:null,durable:false,note:null,recoveryLoaded:this.initialized};
 }
 getSnapshot=()=>this.state;
 subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>this.listeners.delete(listener);};
 private publish(status=this.state.status,message=this.state.message,note=this.state.note){
  this.state={status,message,note:note?structuredClone(note):null,request:this.pending?structuredClone(this.pending):null,durable:this.durable,busy:!!this.running||!!this.loading,recoveryLoaded:this.initialized};
  for(const listener of this.listeners)listener();
 }
 private timeoutMs(){const requested=this.options.acknowledgementMs??15000;return Number.isFinite(requested)?Math.max(1,Math.min(60000,requested)):15000;}
 private wait<T>(operation:Promise<T>):Promise<T>{
  // Stop waiting, not the underlying write. Its original key and durable
  // request remain available; a late completion cannot acknowledge a new intent.
  const remaining=this.operationDeadline===null?this.timeoutMs():Math.max(1,this.operationDeadline-Date.now());
  return new Promise<T>((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('CREATION_ACK_TIMEOUT')),remaining);
   Promise.resolve(operation).then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});
  });
 }
 start():Promise<boolean>{
  if(this.initialized)return Promise.resolve(true);
  if(this.loading)return this.loading;
  this.loading=(async()=>{
   try{
    const saved=await this.wait(this.options.recovery!.load());
    this.pending=saved?parseNoteCreationRecovery(saved):null;this.durable=!!saved;this.initialized=true;
    this.publish(saved?'unconfirmed':'idle',saved?'有一次新建笔记尚待确认；原请求已保留，未自动重放。请查看后显式重试。':'');return true;
   }catch{this.publish('error','新建笔记恢复记录尚未读取；未以空请求覆盖原文件，也未创建正文。请重试读取。');return false;}
  })().finally(()=>{this.loading=null;this.publish();});
  return this.loading;
 }
 canClose():boolean{return!this.running&&!this.loading&&(!this.pending||this.durable);}
 canNavigate():boolean{return this.canClose();}
 private run(job:()=>Promise<NoteRecord|null>){
  if(this.running)return Promise.resolve(null);
  this.running=job().finally(()=>{this.running=null;this.publish();});this.publish();return this.running;
 }
 async create(title='新建笔记',paperVersionId?:string,body:VersionedBody=createEmptyBody()):Promise<NoteRecord|null>{
  if(this.running)return null;
  let captured:NoteCreationRecovery;
  try{captured=parseNoteCreationRecovery({version:1,request:{noteId:'',expectedRevision:0,title,body,idempotencyKey:this.options.keyFactory?.()??'nc_'+crypto.randomUUID().replaceAll('-',''),...(paperVersionId?{paperVersionId}:{})}});}
  catch{this.publish('error','新建输入不符合笔记格式，未发送创建；原输入保留。');return null;}
  return this.run(async()=>{
   if(!await this.start())return null;
   if(this.pending){this.publish('unconfirmed','上一次新建还未确认；没有用新内容或新键覆盖它。请先重试确认原请求。');return null;}
   if(this.options.canWrite?.()===false){this.publish('error','当前正文只读、正在组词或处理图片，未开始新建。请先完成当前操作。');return null;}
   this.pending=captured;this.pendingProjectKey=undefined;this.durable=false;this.publish('saving','正在保留本次新建请求…',null);return this.execute();
  });
 }
 retry():Promise<NoteRecord|null>{
  return this.run(async()=>{if(!await this.start()||!this.pending)return null;return this.execute();});
 }
 private async context(){
  if(this.options.recovery?.active?.()===false)throw Error('CREATION_PROJECT_CHANGED');
  if(!this.api.getProjectContext)return null;
  const context=await this.wait(this.api.getProjectContext());if(!isProjectContext(context))throw Error('CREATION_PROJECT_CHANGED');return context.path_key;
 }
 private async sameContext(key:string|null){if(await this.context()!==key)throw Error('CREATION_PROJECT_CHANGED');}
 private async execute():Promise<NoteRecord|null>{
  if(!this.pending)return null;
  const original=parseNoteCreationRecovery(this.pending);let stage='recovery';
  this.operationDeadline=Date.now()+this.timeoutMs();
  this.publish('saving','正在确认同一次新建，原请求与重试标识保持…');
  try{
   if(this.options.canWrite?.()===false)throw Error('CREATION_READ_ONLY_OR_BUSY');
   const context=await this.context();
   if(this.pendingProjectKey!==undefined&&this.pendingProjectKey!==context)throw Error('CREATION_PROJECT_CHANGED');
   this.pendingProjectKey=context;
   if(this.options.recovery&&!this.durable){
    if(!await this.wait(this.options.recovery.save(structuredClone(original))))throw Error('CREATION_RECOVERY_UNCONFIRMED');
    this.durable=true;this.publish();await this.sameContext(context);
   }
   stage='canonical';await this.sameContext(context);
   if(this.options.canWrite?.()===false)throw Error('CREATION_READ_ONLY_OR_BUSY');
   if(Date.now()>=this.operationDeadline!)throw Error('CREATION_ACK_TIMEOUT');
   const result=await this.wait(this.api.saveNote(structuredClone(original.request))),reply=result.status==='saved'?result.note:null;
   if(!reply||reply.entity_type!=='note'||reply.lifecycle!=='active'||!isValidEntityId(reply.id)||reply.revision!==1||reply.title!==original.request.title||!same(reply.body,original.request.body)||
    (original.request.paperVersionId?reply.note_scope!=='paper'||reply.paper_version_id!==original.request.paperVersionId:reply.note_scope!=='standalone'))throw Error('CREATION_ACK_UNCONFIRMED');
   // A replay acknowledges historical r1. Read the current entity before
   // returning; never inject that historical body into an edited live note.
   stage='readback';await this.sameContext(context);
   const snapshot=await this.wait(this.api.snapshot());
   if(snapshot.compatibility?.readOnly)throw Error('CREATION_CANONICAL_READ_ONLY');
   const current=snapshot.notes.find(note=>note.id===reply.id&&note.entity_type==='note'&&note.lifecycle==='active'&&note.revision>=reply.revision&&
    (original.request.paperVersionId?note.note_scope==='paper'&&note.paper_version_id===original.request.paperVersionId:note.note_scope==='standalone'));
   if(!current)throw Error('CREATION_NOT_ACTIVE');await this.sameContext(context);
   if(this.options.canWrite?.()===false)throw Error('CREATION_SAVED_BUT_BUSY');
   stage='clear';
   if(Date.now()>=this.operationDeadline!)throw Error('CREATION_ACK_TIMEOUT');
   if(this.options.recovery&&!await this.wait(this.options.recovery.save(null)))throw Error('CREATION_RECOVERY_CLEAR_UNCONFIRMED');
   await this.sameContext(context);
   this.pending=null;this.pendingProjectKey=undefined;this.durable=false;this.publish('saved','笔记已确认保存；使用当前规范修订，原请求未重复创建。',current);return structuredClone(current);
  }catch(error){
   const reason=(error as Error)?.message;
   this.publish('unconfirmed',failureMessage(reason,stage));return null;
  }finally{this.operationDeadline=null;}
 }
}

import {DraftEnvelopeSchema,DraftRecordSchema,RevisionSchema,IdSchema,assertJson,type DraftRecord,type DraftEnvelope} from '../../shared/workspace';
import {draftIdentityKey,type DraftsApi,type DraftIdentity,type DraftMutation,type DraftVersion,type DraftCommitResult} from '../../shared/draft-api';
import type {PreserveConflictCopy} from '../../shared/conflict-copy-api';
import {validateDraftTrash,type DraftTrashEntry} from '../../shared/draft-trash';

export interface DraftJournalSnapshot {
 document:DraftEnvelope|null;versions:DraftVersion[];
 trash:DraftTrashEntry[];
 status:'loading'|'saved'|'saving'|'error'|'conflict'|'read_only';pending:number;persisted:boolean;message:string;code?:string;
}
type AtomicRequest=Extract<DraftMutation,{action:'recycle'|'restore_recycled'}>;
type Pending={action:'put';draft:DraftRecord;key:string;request?:DraftMutation}|{action:'remove';identity:DraftIdentity;expectedGeneration:number;key:string;request?:DraftMutation}|{action:'atomic';identity:DraftIdentity;original:DraftRecord;key:string;request:AtomicRequest};
const identity=(pending:Pending):DraftIdentity=>pending.action==='put'?pending.draft:pending.identity;
function validate(document:unknown,versions:DraftVersion[]):DraftEnvelope {
 assertJson(document);assertJson(versions);const doc=DraftEnvelopeSchema.parse(document),keys=new Map<string,number>();
 for(const v of versions){IdSchema.parse(v.note_id);IdSchema.parse(v.view_id);RevisionSchema.parse(v.base_revision);RevisionSchema.parse(v.generation);const key=draftIdentityKey(v);if(keys.has(key))throw Error('Duplicate draft version');keys.set(key,v.generation);}
 if(doc.schema_version===1)for(const draft of doc.drafts)if(keys.get(draftIdentityKey(draft))!==draft.draft_revision)throw Error('Invalid draft version receipt');
 return doc;
}
function visible(base:DraftEnvelope,pending:Pending[]):DraftEnvelope {
 let drafts=structuredClone(base.drafts);
 for(const op of pending){if(op.action==='atomic')continue;const key=draftIdentityKey(identity(op)),old=drafts.find(d=>draftIdentityKey(d)===key);drafts=drafts.filter(d=>draftIdentityKey(d)!==key);if(op.action==='put')drafts.push({...old,...structuredClone(op.draft)});}
 return{...structuredClone(base),drafts};
}

/** Persist DraftLayer snapshots without submitting notes or changing their locked base revision. */
export class DraftJournalSession {
 private state:DraftJournalSnapshot={document:null,versions:[],trash:[],status:'loading',pending:0,persisted:false,message:'正在恢复草稿…'};
 private base:DraftEnvelope|null=null;
 private versions:DraftVersion[]=[];
 private queue:Pending[]=[];
 private listeners=new Set<()=>void>();
 private started:Promise<void>|null=null;
 private draining:Promise<void>|null=null;
 private resolvingConflict=false;
 constructor(private readonly host:DraftsApi){}
 getSnapshot=():DraftJournalSnapshot=>this.state;
 /** Confirmed recovery records must remain discoverable while an optimistic
  * removal is still waiting for its durable receipt. Never expose mutable base. */
 getConfirmedDrafts=():DraftRecord[]=>structuredClone(this.base?.drafts??[]);
 hasPendingRemoval=(id:DraftIdentity,generation:number):boolean=>this.queue.some(op=>op.action==='remove'&&draftIdentityKey(op.identity)===draftIdentityKey(id)&&op.expectedGeneration===generation);
 hasPendingRecycle(record:DraftRecord):boolean{
  const key=(value:DraftRecord)=>{const copy=DraftRecordSchema.parse(value);delete copy.draft_revision;return JSON.stringify(copy);};
  return this.queue.some(op=>op.action==='atomic'&&op.request.action==='recycle'&&key(op.original)===key(record));
 }
 subscribe=(listener:()=>void):(()=>void)=>{this.listeners.add(listener);return()=>this.listeners.delete(listener);};
 private publish(patch:Partial<DraftJournalSnapshot>):void{this.state={...this.state,...patch,pending:this.queue.length};for(const listener of this.listeners)listener();}
 confirmedGeneration=(id:DraftIdentity):number=>this.versions.find(v=>draftIdentityKey(v)===draftIdentityKey(id))?.generation??0;
 start():Promise<void>{
  if(!this.started)this.started=(async()=>{try{
   const loaded=await this.host.loadDrafts();if(loaded.status==='error'||!loaded.document){this.publish({status:'error',document:null,message:loaded.message||'草稿读取失败，原文件保留。'});return;}
   const doc=validate(loaded.document,loaded.versions),trash=validateDraftTrash(loaded.trash??[]);this.base=doc;this.versions=structuredClone(loaded.versions);
   this.publish({document:doc,versions:structuredClone(this.versions),trash,persisted:loaded.persisted,status:loaded.status==='read_only'||doc.schema_version!==1?'read_only':'saved',message:loaded.message||''});
  }catch{this.publish({status:'error',document:null,message:'草稿读取失败，原文件保留。'});}})();return this.started;
 }
 private accept(pending:Pending):boolean {
  if(!this.base||!this.state.document||this.state.status==='read_only')return false;
  const last=this.queue.at(-1);
  if(pending.action==='put'&&last?.action==='put'&&!last.request&&draftIdentityKey(last.draft)===draftIdentityKey(pending.draft))last.draft=pending.draft;
  else this.queue.push(pending);
  const paused=this.state.status==='error'||this.state.status==='conflict';this.publish({document:visible(this.base,this.queue),status:paused?this.state.status:'saving'});if(!paused)this.kick();return true;
 }
 put=(raw:DraftRecord):boolean=>{try{assertJson(raw);const draft=DraftRecordSchema.parse(raw);return this.accept({action:'put',draft:structuredClone(draft),key:'draft_'+crypto.randomUUID().replaceAll('-','')});}catch{return false;}};
 /** Call only with the generation captured for the canonical commit; never with the latest props revision. */
 removeConfirmed=(id:DraftIdentity,generation:number):boolean=>{
  if(!Number.isSafeInteger(generation)||generation<1||this.confirmedGeneration(id)!==generation||this.queue.some(op=>draftIdentityKey(identity(op))===draftIdentityKey(id)))return false;
  return this.accept({action:'remove',identity:structuredClone(id),expectedGeneration:generation,key:'draft_'+crypto.randomUUID().replaceAll('-','')});
 };
 recycleConfirmed(id:DraftIdentity,generation:number,trashId:string):boolean{
  if(this.state.status!=='saved'||this.queue.length||this.confirmedGeneration(id)!==generation)return false;
  const original=this.base?.drafts.find(record=>draftIdentityKey(record)===draftIdentityKey(id));if(!original)return false;
  const request:AtomicRequest={action:'recycle',identity:structuredClone(id),expectedGeneration:generation,trashId:IdSchema.parse(trashId),recycledAt:this.state.trash.find(entry=>entry.trash_id===trashId)?.recycled_at??new Date().toISOString(),requestId:'draft_'+crypto.randomUUID().replaceAll('-','')};
  return this.accept({action:'atomic',identity:structuredClone(id),original:structuredClone(original),key:request.requestId,request});
 }
 restoreRecycledConfirmed(entry:DraftTrashEntry,target:DraftIdentity):boolean{
  if(this.state.status!=='saved'||this.queue.length||this.base?.drafts.some(record=>draftIdentityKey(record)===draftIdentityKey(target)))return false;
  const current=this.state.trash.find(item=>item.trash_id===entry.trash_id);if(!current||JSON.stringify(current)!==JSON.stringify(entry))return false;
  const request:AtomicRequest={action:'restore_recycled',identity:structuredClone(target),expectedGeneration:this.confirmedGeneration(target),trashId:entry.trash_id,sourceGeneration:entry.source_generation,sourceViewId:entry.record.view_id,requestId:'draft_'+crypto.randomUUID().replaceAll('-','')};
  return this.accept({action:'atomic',identity:structuredClone(target),original:structuredClone(entry.record),key:request.requestId,request});
 }
 private kick():void{
  if(this.draining||!this.queue.length)return;
  this.draining=this.drain().finally(()=>{this.draining=null;if(this.queue.length&&this.state.status==='saving')this.kick();});
 }
 private checkReceipt(result:DraftCommitResult,request:DraftMutation,operation:Pending):DraftEnvelope {
  if(!result.document||result.generation!==request.expectedGeneration+1)throw Error('Invalid draft save receipt');
  const doc=validate(result.document,result.versions),key=draftIdentityKey(request.action==='put'?request.draft:request.identity),generation=result.versions.find(v=>draftIdentityKey(v)===key)?.generation;
  if(!generation||generation<result.generation)throw Error('Stale draft receipt');
  const trash=validateDraftTrash(result.trash??[]);
  if(this.state.trash.length&&result.trash===undefined)throw Error('Recycle state omitted from draft receipt');
  if(operation.action==='atomic'){
   if(generation!==result.generation)throw Error('Atomic draft receipt was superseded');
   const entry=trash.find(item=>item.trash_id===operation.request.trashId),saved=doc.drafts.find(record=>draftIdentityKey(record)===key);
   if(operation.request.action==='recycle'){
    const expected=DraftRecordSchema.parse({...operation.original,draft_revision:entry?.source_generation});
    if(saved||!entry||entry.source_generation>request.expectedGeneration||entry.recycled_at!==operation.request.recycledAt||JSON.stringify(entry.record)!==JSON.stringify(expected))throw Error('Original recycle body not confirmed');
   }else{
    const expected=DraftRecordSchema.parse({...operation.original,...operation.identity,draft_revision:result.generation});
    if(entry||!saved||JSON.stringify(saved)!==JSON.stringify(expected))throw Error('Restored recycle body not confirmed');
   }
  }
  if(generation===result.generation){
   const saved=doc.drafts.find(d=>draftIdentityKey(d)===key);
   if(request.action==='remove'&&saved)throw Error('Draft was not removed');
   if(request.action==='put'&&(!saved||JSON.stringify(saved.body)!==JSON.stringify(request.draft.body)||JSON.stringify(saved.selection)!==JSON.stringify(request.draft.selection)))throw Error('Draft content was not confirmed');
   if(request.action==='put'&&saved)for(const key of Object.keys(request.draft)){
    if(key!=='draft_revision'&&JSON.stringify(saved[key])!==JSON.stringify(request.draft[key]))throw Error('Draft metadata was not confirmed');
   }
  }
  return doc;
 }
 private async drain():Promise<void>{
  while(this.queue.length&&this.base){
   const first=this.queue[0];if(!first.request&&first.action!=='atomic')first.request=first.action==='put'
    ?{action:'put',draft:structuredClone(first.draft),expectedGeneration:this.confirmedGeneration(first.draft),requestId:first.key}
    :{action:'remove',identity:structuredClone(first.identity),expectedGeneration:first.expectedGeneration,requestId:first.key};
   try{
    const result=await this.host.commitDraft(first.request!);
    if(result.status!=='saved'){this.publish({status:result.status==='conflict'?'conflict':result.status==='read_only'?'read_only':'error',code:result.code,message:result.message||'草稿保存未确认，当前修改仍保留。'});return;}
    const doc=this.checkReceipt(result,first.request!,first);this.base=doc;this.versions=structuredClone(result.versions);this.queue.shift();
    this.publish({document:visible(doc,this.queue),versions:structuredClone(this.versions),trash:validateDraftTrash(result.trash??[]),status:this.queue.length?'saving':'saved',persisted:true,message:'',code:undefined});
   }catch{this.publish({status:'error',message:'草稿保存未确认，当前修改仍保留，可用原请求重试。'});return;}
  }
 }
 async flush():Promise<void>{
  await this.start();
  do{
   if(!this.base||['error','conflict','read_only'].includes(this.state.status))throw Error(this.state.message||'Draft journal is not writable');
   if(this.queue.length)this.kick();if(this.draining)await this.draining;
   if(['error','conflict','read_only'].includes(this.state.status))throw Error(this.state.message||'Draft journal is not writable');
  }while(this.queue.length||this.draining);
 }
 async retry():Promise<void>{
  // 启动读取失败时 base 为 null：清掉缓存的 started，允许重新读盘。
  // 提交失败的场景 base 已存在，必须保留队列里的原请求（requestId 不变）。
  if(!this.base)this.started=null;
  await this.start();if(!this.base||this.state.status==='read_only')throw Error(this.state.message||'Draft journal is unavailable');
  if(this.draining)await this.draining;this.publish({status:this.queue.length?'saving':'saved',message:''});this.kick();await this.flush();
 }
 /** After explicit consent, preserve both bodies before continuing with local drafts. */
 async resolveConflict(preserve:PreserveConflictCopy):Promise<boolean>{
  if(this.resolvingConflict||this.state.status!=='conflict'||this.state.code!=='STALE_DRAFT_GENERATION'||!this.state.document)throw Error('只能处理已明确确认的草稿代次冲突；未确认回执请使用重试。');
  this.resolvingConflict=true;
  try{
   if(this.draining)await this.draining;
   const pending=JSON.stringify(this.queue),local=structuredClone(this.state.document),loaded=await this.host.loadDrafts();
   if(loaded.status!=='ready'||!loaded.document)throw Error('最新磁盘草稿无法读取，当前修改仍保留。');
   const remote=validate(loaded.document,loaded.versions);
   if(remote.schema_version!==1)throw Error('最新草稿格式只读，未处理冲突。');
   if(this.queue.some(item=>item.action==='remove'))throw Error('草稿清理与远端修改冲突，请先保留并核对磁盘稿，未自动删除。');
   const cancellingAtomic=this.queue.some(item=>item.action==='atomic'),remoteTrash=validateDraftTrash(loaded.trash??[]);
   const withTrash=(doc:DraftEnvelope,trash:DraftTrashEntry[])=>trash.length?{...structuredClone(doc),paperbus_draft_trash:{version:1,entries:structuredClone(trash)}}:structuredClone(doc);
   const copy=await preserve({kind:'drafts',local:withTrash(local,this.state.trash),remote:withTrash(remote,remoteTrash),pending:structuredClone(this.queue)});
   if(copy.status!=='saved')throw Error(copy.message||'双方草稿副本未保存，未继续提交。');
   if(JSON.stringify(this.queue)!==pending)throw Error('保存副本期间又有输入，当前修改保留，请重新处理冲突。');
   this.base=remote;this.versions=structuredClone(loaded.versions);
   this.queue=this.queue.filter(item=>item.action!=='atomic');
   for(const item of this.queue){item.request=undefined;item.key='draft_'+crypto.randomUUID().replaceAll('-','');}
   this.publish({document:visible(remote,this.queue),versions:structuredClone(this.versions),trash:remoteTrash});
   await this.retry();this.publish({message:(cancellingAtomic?'本次回收或还原已取消，没有改用新代次覆盖；':'')+'双方冲突稿副本保存在 '+copy.path});return true;
  }finally{this.resolvingConflict=false;}
 }
}

/** 资料质量面板会话：每篇论文（paper_version）独立缓冲；权威在主进程 vault。
 * 草稿经主进程恢复日记落盘，重开明确恢复；恢复不会自动提交正文。 */
import type{DocumentQualityApi,PaperQualityRecord,TextCoverage,AppendixState}from'../../shared/document-quality-api';
import {SaveQualitySchema,RollbackQualitySchema}from'../../shared/document-quality-api';
import {LocalReadTimeout,withLocalReadDeadline}from'../async/local-read-deadline';
import {ResearchRecoveryClient} from '../research/ResearchRecoveryClient';
import {ResearchRecoveryRecordSchema,researchRecoveryKey,type ResearchRecoveryApi,type ResearchRecoveryEntry,type ResearchRecoveryRecord,type ResearchRecoveryIdentity} from '../../shared/research-recovery-api';
type QualityRecoveryRecord=Extract<ResearchRecoveryRecord,{identity:{kind:'quality'}}>;
export interface QualityDraft{textCoverage:TextCoverage;appendixState:AppendixState;notes:string;reason:string}
export interface QualityEntry{record:PaperQualityRecord|null;draft:QualityDraft;busy:'loading'|'saving'|'';conflict:PaperQualityRecord|null;readOnly:boolean;message:string}
export interface QualityState{entries:Record<string,QualityEntry>;leaving:boolean;notice:string}
const DEFAULT_DRAFT:QualityDraft={textCoverage:'not_checked',appendixState:'not_checked',notes:'',reason:''};
export class QualitySession{
 private api:DocumentQualityApi;private state:QualityState={entries:{},leaving:false,notice:''};
 private readonly loaded=new Set<string>();
 private pending=new Map<string,{method:'save'|'rollback';request:any;message:string}>();
 private listeners=new Set<()=>void>();
 private recovery:ResearchRecoveryClient|null;private recoveryLoaded=false;private recoveryLoad:Promise<boolean>|null=null;
 private recoveryActive=new Map<string,{identity:ResearchRecoveryIdentity;generation:number}>();private attempted=new Set<string>();
 private recoveryPending=false;private recoveryTimer:ReturnType<typeof setTimeout>|null=null;private recoveryTail:Promise<boolean>=Promise.resolve(true);
 private recoveryBusy=0;
 constructor(api:DocumentQualityApi,recoveryApi?:ResearchRecoveryApi){this.api=api;this.recovery=recoveryApi?new ResearchRecoveryClient(recoveryApi):null;this.recovery?.subscribe(()=>this.set({}));}
 subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);}};
 getSnapshot=()=>this.state;
 private set(patch:Partial<QualityState>,entryId?:string,entry?:Partial<QualityEntry>){
  this.state={...this.state,...patch,entries:entryId?{...this.state.entries,[entryId]:{...(this.state.entries[entryId] as QualityEntry),...entry}}:this.state.entries};
  for(const l of this.listeners)l();
 }
 entry(id:string):QualityEntry|undefined{return this.state.entries[id];}
 hasLoaded(id:string){return this.loaded.has(id);}
 private dirty(e:QualityEntry){return e.draft.textCoverage!==(e.record?.textCoverage??DEFAULT_DRAFT.textCoverage)||e.draft.appendixState!==(e.record?.appendixState??DEFAULT_DRAFT.appendixState)||e.draft.notes!==(e.record?.notes??'')||e.draft.reason!=='';}
 prepareLeave(){return!this.recoveryPending&&!this.recoveryBusy&&!this.pending.size&&!Object.values(this.state.entries).some(e=>e.busy==='saving'||this.dirty(e));}
 isUnconfirmed(id:string){return this.pending.has(id);}
 canDiscardLocal(id:string){const e=this.entry(id);return Boolean(e&&this.hasLoaded(id)&&!e.busy&&!this.pending.has(id)&&(!this.recovery||this.recoveryLoaded));}
 discard(id:string){const e=this.entry(id);if(!e||!this.canDiscardLocal(id))return false;this.set({},id,{draft:e.record?{textCoverage:e.record.textCoverage,appendixState:e.record.appendixState,notes:e.record.notes,reason:''}:{...DEFAULT_DRAFT},conflict:null,message:'已明确放弃当前本地质量输入；已提交历史和另一窗口恢复副本保持。'});this.scheduleRecovery();return true;}
 async activate(id:string){
  await this.loadRecovery();
  if(this.state.entries[id])return;
  this.set({},id,{record:null,draft:{...DEFAULT_DRAFT},busy:'loading',conflict:null,readOnly:false,message:''});
  try{const r=await withLocalReadDeadline(()=>this.api.listDocumentQuality());
   if(r.status!=='ready'){this.set({},id,{busy:'',readOnly:r.status==='read_only',message:'message'in r?r.message:''});return;}
   const record=r.snapshot.records.find(x=>x.paperVersionId===id)??null;
   this.loaded.add(id);
   this.set({},id,{record,busy:'',conflict:null,message:'',draft:record?{textCoverage:record.textCoverage,appendixState:record.appendixState,notes:record.notes,reason:''}:{...DEFAULT_DRAFT}});
  }catch(e){this.set({},id,{busy:'',message:e instanceof LocalReadTimeout?'质量记录读取超时，原有记录与输入保留；请重试读取。':'质量记录读取失败，尚未确认是否已有记录；请重试读取。'+String((e as Error).message)});}
 }
 edit(id:string,patch:Partial<QualityDraft>){const e=this.state.entries[id];if(!e||!this.hasLoaded(id)||e.readOnly||e.busy||this.pending.has(id)||this.recoveryBlocked(id))return;this.set({},id,{draft:{...e.draft,...patch}});this.scheduleRecovery();}
 async save(id:string){
  const e=this.state.entries[id];if(!e||!this.hasLoaded(id)||e.busy||e.readOnly||this.recoveryBlocked(id))return;
  if(this.pending.has(id))return this.submit(id,this.pending.get(id)!);
  const request:Record<string,unknown>={paperVersionId:id,expectedRevision:e.record?e.record.revision:0,requestId:'quality_'+crypto.randomUUID().replaceAll('-',''),fields:{textCoverage:e.draft.textCoverage,appendixState:e.draft.appendixState,notes:e.draft.notes,reason:e.draft.reason}};
  if(e.record)request.qualityId=e.record.id;
  return this.submit(id,{method:'save',request,message:'质量记录已保存。'});
 }
 private async submit(id:string,op:{method:'save'|'rollback';request:any;message:string}){
  const valid=(op.method==='save'?SaveQualitySchema:RollbackQualitySchema).safeParse(op.request);
  if(!valid.success){this.set({},id,{message:'输入尚不符合保存要求，请检查不支持的控制字符或长度；未提交，草稿保留且可继续编辑。'});this.scheduleRecovery();return;}
  this.pending.set(id,op);this.set({},id,{busy:'saving',message:'正在确认原请求…'});
  if(!await this.flushRecovery()){this.set({},id,{busy:'',message:'恢复副本尚未确认写盘，未发送正式提交；请重试原请求。'});return;}
  try{const r=op.method==='save'?await this.api.saveDocumentQuality(op.request):await this.api.rollbackDocumentQuality(op.request);
   if(r.status==='saved'||r.status==='already_applied'){this.pending.delete(id);this.set({},id,{record:r.record,conflict:null,message:op.message,draft:{textCoverage:r.record.textCoverage,appendixState:r.record.appendixState,notes:r.record.notes,reason:''}});return;}
   if(r.status==='conflict'){this.pending.delete(id);this.set({},id,{conflict:r.current,message:'另一窗口已更新这篇论文的质量记录；您的输入保留，请核对后明确合并。'});return;}
   if(r.status==='read_only'||/INVALID_INPUT|REQUEST_REUSE|MISSING_TARGET/.test('code'in r?r.code:''))this.pending.delete(id);
   this.set({},id,{readOnly:r.status==='read_only',message:('message'in r?r.message:'')+(this.pending.has(id)?' 回执未确认，请重试原请求。':'')});
  }catch(error){this.set({},id,{message:'回执未确认，输入已锁定；请重试原请求。'+String((error as Error).message)});}
  finally{this.set({},id,{busy:''});await this.flushRecovery();}
 }
 async rollback(id:string,targetRevisionEntry:number){
  const e=this.state.entries[id];if(!e||!e.record||e.busy||e.readOnly||this.recoveryBlocked(id))return;
  if(this.pending.has(id)){this.set({},id,{message:'请先重试原请求确认回执，再进行回退。'});return;}
  if(this.dirty({...e,draft:{...e.draft,reason:''}})){this.set({},id,{message:'请先保存或明确放弃质量输入，再回退历史。'});return;}
  const reason=e.draft.reason;
  return this.submit(id,{method:'rollback',request:{qualityId:e.record.id,paperVersionId:id,expectedRevision:e.record.revision,requestId:'quality_rb_'+crypto.randomUUID().replaceAll('-',''),targetRevisionEntry,reason},message:'已回退到第 '+targetRevisionEntry+' 条修订；历史全部保留。'});
 }
 rebase(id:string){const e=this.state.entries[id];if(!e||!e.conflict||e.busy||this.pending.has(id)||this.recoveryBlocked(id))return;this.set({},id,{record:e.conflict,conflict:null,draft:{textCoverage:e.conflict.textCoverage,appendixState:e.conflict.appendixState,notes:e.conflict.notes,reason:''},message:'已采用最新修订继续编辑；未自动提交。'});this.scheduleRecovery();}
 async refresh(id:string){const e=this.entry(id);if(!e)return this.activate(id);if(e.busy||this.pending.has(id))return;
  this.set({},id,{busy:'loading'});try{const r=await withLocalReadDeadline(()=>this.api.listDocumentQuality());if(r.status!=='ready'){this.set({},id,{readOnly:r.status==='read_only',message:r.message});return;}const latest=r.snapshot.records.find(x=>x.paperVersionId===id)??null,live=this.entry(id)!;
   this.loaded.add(id);this.set({},id,{readOnly:false});
   if(this.dirty(live)){this.set({},id,{conflict:latest,message:'最新记录已读取；本地输入保留，请核对后处理。'});return;}
   this.set({},id,{record:latest,conflict:null,draft:latest?{textCoverage:latest.textCoverage,appendixState:latest.appendixState,notes:latest.notes,reason:''}:{...DEFAULT_DRAFT},message:'最新记录已读取。'});
  }catch(error){this.set({},id,{message:error instanceof LocalReadTimeout?'质量记录读取超时，原基准与本地输入保留；请重试读取。':'读取失败；本地输入保留。'+String((error as Error).message)});}finally{this.set({},id,{busy:''});}
 }
 /** Fixed panel identity plus exact paper and baseline. No cross-paper fallback. */
 exportRecovery():QualityRecoveryRecord[]{const result:QualityRecoveryRecord[]=[];for(const[id,e]of Object.entries(this.state.entries))if(this.dirty(e)||this.pending.has(id)){const op=this.pending.get(id);result.push({identity:{kind:'quality',viewId:'view_quality_main',entityId:e.record?.id??null,dossierId:null,goalId:null,paperVersionId:id,baseRevision:e.record?.revision??0},base:e.record?{textCoverage:e.record.textCoverage,appendixState:e.record.appendixState,notes:e.record.notes,reason:''}:{...DEFAULT_DRAFT},draft:structuredClone(e.draft),qualityBase:structuredClone(e.record),pending:op?structuredClone({method:op.method,request:op.request}):null});}return result;}
 private loadRecovery():Promise<boolean>{if(!this.recovery||this.recoveryLoaded)return Promise.resolve(true);if(!this.recoveryLoad)this.recoveryLoad=this.recovery.load().then(ok=>{this.recoveryLoaded=ok;this.set({});return ok;});return this.recoveryLoad;}
 recoverySnapshot(){return this.recovery?.getSnapshot()??null;}
 recoveryCandidates(id:string):ResearchRecoveryEntry[]{return this.recovery?.getSnapshot().entries.filter(e=>e.record.identity.kind==='quality'&&e.record.identity.viewId==='view_quality_main'&&e.record.identity.paperVersionId===id&&this.recoveryActive.get(researchRecoveryKey(e.record.identity))?.generation!==e.generation)??[];}
 recoveryBlocked(id:string){return Boolean(this.recovery&&(!this.recoveryLoaded||this.recoveryCandidates(id).length));}
 restoreRecovery(entry:ResearchRecoveryEntry):boolean{
  const key=researchRecoveryKey(entry.record.identity),id=entry.record.identity.paperVersionId!,e=this.entry(id);
  if(!this.recovery||this.recoveryBusy||!e||!this.hasLoaded(id)||e.busy||this.dirty(e)||this.pending.has(id)||!ResearchRecoveryRecordSchema.safeParse(entry.record).success||!this.recoveryCandidates(id).some(c=>researchRecoveryKey(c.record.identity)===key&&c.generation===entry.generation))return false;
  const r=entry.record as QualityRecoveryRecord;if(r.qualityBase===undefined)return false;
  const latest=e.record;this.recoveryActive.set(key,{identity:structuredClone(r.identity),generation:entry.generation});
  if(r.pending)this.pending.set(id,{...structuredClone(r.pending),message:r.pending.method==='save'?'质量记录已保存。':'质量回退已确认；历史全部保留。'});
  this.set({},id,{record:structuredClone(r.qualityBase),draft:structuredClone(r.draft),conflict:latest&&latest.revision!==r.identity.baseRevision?latest:null,message:r.pending?'已恢复原输入与未确认票据；请明确重试原请求，未自动提交。':'已恢复未提交质量输入；正式质量记录未改变。'});return true;
 }
 discardRecovery(entry:ResearchRecoveryEntry){return this.enqueueRecovery(async()=>{const id=entry.record.identity.paperVersionId!,key=researchRecoveryKey(entry.record.identity);if(!this.recovery||!this.recoveryCandidates(id).some(e=>researchRecoveryKey(e.record.identity)===key&&e.generation===entry.generation))return false;this.recoveryBusy++;this.set({});try{const result=await this.recovery.remove(entry.record.identity,entry.generation);if(result.ok&&this.recoveryActive.has(key)){// Only this explicit, exact-generation discard can authorize retaining our local draft over its tombstone.
 this.recoveryActive.set(key,{identity:entry.record.identity,generation:result.generation!});this.scheduleRecovery();}this.set({});return result.ok;}finally{this.recoveryBusy--;this.set({});}});}
 private scheduleRecovery(){if(!this.recovery)return;this.recoveryPending=true;if(this.recoveryTimer)clearTimeout(this.recoveryTimer);this.recoveryTimer=setTimeout(()=>{this.recoveryTimer=null;void this.flushRecovery();},160);this.set({});}
 private enqueueRecovery(work:()=>Promise<boolean>){const job=this.recoveryTail.then(work,work);this.recoveryTail=job.catch(()=>false);return job;}
 flushRecovery():Promise<boolean>{if(!this.recovery)return Promise.resolve(true);if(this.recoveryTimer){clearTimeout(this.recoveryTimer);this.recoveryTimer=null;}return this.enqueueRecovery(()=>this.flushRecoveryNow());}
 private async flushRecoveryNow():Promise<boolean>{
  const client=this.recovery!;this.recoveryBusy++;this.set({});try{
   if(!await this.loadRecovery())return false;
   // Confirm any pending put OR remove before inspecting versions. Otherwise
   // client.prepare() could replay an unrelated removal inside a later persist,
   // accept a newer writer's version and silently expand our write authority.
   if(!(await client.retry()).ok){this.recoveryPending=true;return false;}
   for(const entry of client.getSnapshot().entries){const key=researchRecoveryKey(entry.record.identity);if(this.attempted.has(key)){this.recoveryActive.set(key,{identity:entry.record.identity,generation:entry.generation});this.attempted.delete(key);}}
   const records=this.exportRecovery(),fingerprint=JSON.stringify(records),keys=new Set(records.map(r=>researchRecoveryKey(r.identity)));
   for(const record of records){const key=researchRecoveryKey(record.identity),held=this.recoveryActive.get(key),seen=client.getSnapshot().versions.find(v=>researchRecoveryKey(v.identity)===key)?.generation??0;if(held&&seen!==held.generation||this.recoveryCandidates(record.identity.paperVersionId!).some(e=>researchRecoveryKey(e.record.identity)===key)){this.recoveryPending=true;this.set({},record.identity.paperVersionId!,{message:'另一窗口已更新恢复副本；两份输入保留，未覆盖它。请核对后明确处置。'});return false;}
    this.attempted.add(key);const result=await client.persist(record);if(!result.ok){this.recoveryPending=true;return false;}this.attempted.delete(key);this.recoveryActive.set(key,{identity:record.identity,generation:result.generation!});}
   for(const[key,old]of[...this.recoveryActive])if(!keys.has(key)){const seen=client.getSnapshot().versions.find(v=>researchRecoveryKey(v.identity)===key)?.generation??0;if(seen===old.generation&&!(await client.remove(old.identity,old.generation)).ok){this.recoveryPending=true;return false;}this.recoveryActive.delete(key);}
   const unchanged=fingerprint===JSON.stringify(this.exportRecovery());this.recoveryPending=!unchanged;if(!unchanged)this.scheduleRecovery();return unchanged;
  }catch{this.recoveryPending=true;return false;}finally{this.recoveryBusy--;this.set({});}
 }
 retryRecovery(){return this.enqueueRecovery(async()=>{if(!this.recovery)return true;this.recoveryBusy++;this.set({});try{const result=await this.recovery.retry();if(!result.ok)return false;this.recoveryLoaded=true;return this.flushRecoveryNow();}finally{this.recoveryBusy--;this.set({});}});}
}

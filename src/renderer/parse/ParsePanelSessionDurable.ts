/** Per-paper buffers; only persisted original requests cross a canonical write barrier. */
import type{ParseApi,ParseRevisionRecord,PendingReviewRecord,AnchorRepairRecord}from'../../shared/parse-api';
import type{PaperAsset}from'../../shared/workspace-api';
import{assertParseRecoveryRecord,parseRecoveryKey,type ParseRecoveryApi,type ParseRecoveryIdentity,type ParseRecoveryMutation,type ParseRecoveryRecord,type ParseRecoveryOperation}from'../../shared/parse-recovery-api';
import{LocalReadTimeout,withLocalReadDeadline}from'../async/local-read-deadline';
type Operation=ParseRecoveryOperation&{success?:string};
type Pending=NonNullable<ParseRecoveryRecord['pending']>;
type RecoveryStatus='memory'|'loading'|'saved'|'saving'|'error'|'conflict'|'read_only'|'candidate';
export interface ParsePanelState{paperVersionId:string;status:'loading'|'ready'|'read_only'|'error';message:string;running:boolean;unconfirmed:boolean;offlineJson:string;actionNote:string;parses:ParseRevisionRecord[];reviews:PendingReviewRecord[];repairs:AnchorRepairRecord[];notice:string;recoveryStatus:RecoveryStatus;recoveryMessage:string;recoveryAvailable:boolean;recoveryRejected:boolean}
const empty=(id:string):ParsePanelState=>({paperVersionId:id,status:'loading',message:'',running:false,unconfirmed:false,offlineJson:'',actionNote:'',parses:[],reviews:[],repairs:[],notice:'',recoveryStatus:'memory',recoveryMessage:'',recoveryAvailable:false,recoveryRejected:false});
interface RecoveryContext{identity:ParseRecoveryIdentity;generation:number;loaded:boolean;candidate:boolean;hasEntry:boolean;blocked:boolean;savedVersion:number;tail:Promise<boolean>;timer?:ReturnType<typeof setTimeout>;pendingWrite:{request:ParseRecoveryMutation;version:number}|null;intent:number;loading?:Promise<boolean>;restoring?:Promise<boolean>}
const copy=<T,>(v:T):T=>structuredClone(v);
const SUCCESS:Record<Operation['kind'],string>={run:'解析完成',resolve:'待复核已处理；历史保留。',propose:'已生成候选；仍须核对。',confirm:'修复已确认：新锚点只确认页级位置，旧锚点与历史保留。',reject:'已拒绝候选；旧引用原样保留。'};
export class ParsePanelSession{
 readonly api:ParseApi;
 private active='';private states=new Map<string,ParsePanelState>();private operations=new Map<string,Operation>();private pending=new Map<string,Pending>();private versions=new Map<string,number>();private epochs=new Map<string,number>();private listeners=new Set<()=>void>();private initial=empty('');private recovery=new Map<string,RecoveryContext>();
 private readonly recoveryApi:ParseRecoveryApi|null;
 private invoked=new Set<string>();private preparedCancels=new Set<string>();
 constructor(api:ParseApi&Partial<ParseRecoveryApi>){this.api=api;this.recoveryApi=typeof api.loadParseRecovery==='function'&&typeof api.readParseRecovery==='function'&&typeof api.commitParseRecovery==='function'?api as ParseApi&ParseRecoveryApi:null;}
 subscribe=(l:()=>void)=>{this.listeners.add(l);return()=>{this.listeners.delete(l);}};
 getSnapshot=()=>this.states.get(this.active)??this.initial;
 private entry(id:string){let state=this.states.get(id);if(!state){state=empty(id);this.states.set(id,state);}return state;}
 private emit(){for(const l of this.listeners)l();}
 private set(id:string,patch:Partial<ParsePanelState>){this.states.set(id,{...this.entry(id),...patch});this.emit();}
 private requestId(prefix:string){return prefix+'_'+crypto.randomUUID().replaceAll('-','');}
 private version(id:string){return this.versions.get(id)??0;}
 private touch(id:string,schedule=true){this.versions.set(id,this.version(id)+1);const c=this.recovery.get(id);if(c&&schedule){if(c.timer)clearTimeout(c.timer);c.timer=setTimeout(()=>{c.timer=undefined;void this.flushRecovery(id);},350);this.set(id,{recoveryStatus:'saving',recoveryMessage:'解析输入尚在等待写盘…'});}}
 bindPaper(paper:PaperAsset,viewId='parse_sidebar'){
  if(!this.recoveryApi)return;const identity={viewId,paperVersionId:paper.paperVersionId,assetSha256:paper.sha256},old=this.recovery.get(paper.paperVersionId);
  if(old){if(parseRecoveryKey(old.identity)!==parseRecoveryKey(identity)){old.blocked=true;this.set(paper.paperVersionId,{recoveryStatus:'read_only',recoveryMessage:'论文身份或原件摘要已变化，原恢复稿保留，不会串入新原件。'});}return;}
  this.recovery.set(paper.paperVersionId,{identity,generation:0,loaded:false,candidate:false,hasEntry:false,blocked:false,savedVersion:0,tail:Promise.resolve(true),pendingWrite:null,intent:0});this.set(paper.paperVersionId,{recoveryStatus:'loading',recoveryMessage:'正在读取本篇解析恢复记录…'});
 }
 private loadRecovery(id:string):Promise<boolean>{
  const c=this.recovery.get(id);
  if(!c)return Promise.resolve(!this.recoveryApi);
  if(c.blocked)return Promise.resolve(false);
  if(c.loaded)return Promise.resolve(true);
  if(c.loading)return c.loading;
  const job=(async()=>{
   try{
    const r=await withLocalReadDeadline(()=>{if(this.recovery.get(id)!==c||c.blocked)throw Error('恢复来源已退役');return this.recoveryApi!.loadParseRecovery();});
    if(this.recovery.get(id)!==c||c.blocked)return false;
    if(r.status!=='ready'){if(r.status==='read_only')c.blocked=true;this.set(id,{recoveryStatus:r.status==='read_only'?'read_only':'error',recoveryMessage:r.message});return false;}
    const key=parseRecoveryKey(c.identity),v=r.versions.find(x=>parseRecoveryKey(x.identity)===key),entry=r.entries.find(x=>parseRecoveryKey(x.identity)===key);
    c.generation=v?.generation??0;c.loaded=true;c.candidate=Boolean(entry);c.hasEntry=Boolean(entry);
    this.set(id,{recoveryAvailable:c.candidate,recoveryStatus:c.candidate?'candidate':'saved',recoveryMessage:c.candidate?'本篇有解析恢复稿。请先核对，再明确恢复或放弃；不会自动提交原请求。':'没有待恢复的解析输入。'});return true;
   }catch(error){
    if(this.recovery.get(id)===c&&!c.blocked)this.set(id,{recoveryStatus:'error',recoveryMessage:error instanceof LocalReadTimeout?'解析恢复记录读取超时，晚到结果不采用；本地输入保持，请明确重试。':'解析恢复记录读取失败；本地输入保持，不能假称已写盘。'});
    return false;
   }
  })();
  const tracked:Promise<boolean>=job.finally(()=>{if(c.loading===tracked)c.loading=undefined;});c.loading=tracked;return tracked;
 }
 private record(id:string):ParseRecoveryRecord|null{const c=this.recovery.get(id),s=this.entry(id);if(!c)return null;if(!s.offlineJson.length&&!s.actionNote.length&&!this.pending.has(id))return null;return{identity:copy(c.identity),fields:{offlineJson:s.offlineJson,actionNote:s.actionNote},editVersion:this.version(id),pending:copy(this.pending.get(id)??null)};}
 private async persist(id:string):Promise<boolean>{
  const c=this.recovery.get(id);if(!c)return !this.recoveryApi;if(!await this.loadRecovery(id)||c.blocked)return false;
  if(c.candidate){if(this.version(id)===0)return true;this.set(id,{recoveryStatus:'conflict',recoveryMessage:'已有未处理的恢复稿。当前输入保留，先核对两份内容，不能覆盖旧稿。'});return false;}
  for(let pass=0;pass<2;pass++){
   if(!c.pendingWrite){const version=this.version(id),record=this.record(id);if(version===c.savedVersion)return true;if(!record&&!c.hasEntry){c.savedVersion=version;this.set(id,{recoveryStatus:'saved',recoveryMessage:'没有未提交的解析输入。'});return true;}const request:ParseRecoveryMutation=record?{action:'put',record,expectedGeneration:c.generation,requestId:this.requestId('pdraft')}:{action:'remove',identity:copy(c.identity),expectedGeneration:c.generation,requestId:this.requestId('pclear')};c.pendingWrite={request,version};}
   const pending=c.pendingWrite;this.set(id,{recoveryStatus:'saving',recoveryMessage:'正在可靠写入解析恢复稿…',recoveryRejected:false});
   try{const result=await this.recoveryApi!.commitParseRecovery(copy(pending.request));
    const sourceBlocked=c.blocked;
    if(result.status!=='saved'){
     if(sourceBlocked){this.set(id,{recoveryStatus:'read_only',recoveryMessage:'原件已变化，旧输入的保存结果尚未确认；保持只读，可先导出副本。'});return false;}
     if(result.status==='conflict'||result.status==='read_only'){c.blocked=true;c.pendingWrite=null;}else if(result.definitive)c.pendingWrite=null;this.set(id,{recoveryStatus:result.status==='conflict'?'conflict':result.status==='read_only'?'read_only':'error',recoveryMessage:result.message,recoveryRejected:Boolean(result.definitive)});return false;
    }
    const latest=result.versions.find(x=>parseRecoveryKey(x.identity)===parseRecoveryKey(c.identity));if(result.generation!==pending.request.expectedGeneration+1||latest?.generation!==result.generation){c.blocked=true;c.pendingWrite=null;this.set(id,{recoveryStatus:sourceBlocked?'read_only':'conflict',recoveryMessage:sourceBlocked?'原件及恢复记录都已变化，未覆盖当前内容；原输入保持只读。':'原写盘已确认，但另一窗口随后更新了恢复稿；不能把新代次当覆盖授权。'});return false;}
    c.generation=result.generation;c.savedVersion=pending.version;c.hasEntry=pending.request.action==='put';c.pendingWrite=null;
    if(c.blocked)return false;
    const current=c.savedVersion===this.version(id);this.set(id,{recoveryStatus:current?'saved':'saving',recoveryMessage:current?'解析恢复稿已写盘；正式解析或修复仍需明确提交。':'旧代次已写盘，新的输入仍待保存。'});if(current)return true;
   }catch{this.set(id,{recoveryStatus:c.blocked?'read_only':'error',recoveryMessage:c.blocked?'原件已变化，旧输入的保存结果尚未确认；保持只读，可先导出副本。':'解析恢复写盘回执未确认；原请求和当前输入保留，请重试写盘。'});return false;}
  }return false;
 }
 async flushRecovery(id?:string):Promise<boolean>{if(id===undefined){for(const[key,c]of this.recovery)if((c.pendingWrite||this.version(key)!==c.savedVersion)&&!await this.flushRecovery(key))return false;return true;}const c=this.recovery.get(id);if(!c)return !this.recoveryApi;if(c.timer){clearTimeout(c.timer);c.timer=undefined;}const job=c.tail.then(()=>this.persist(id),()=>this.persist(id));c.tail=job.catch(()=>false);return job;}
 prepareLeave(){return![...this.states.values()].some(s=>{if(s.running||s.unconfirmed)return true;const c=this.recovery.get(s.paperVersionId);if(c)return Boolean(c.pendingWrite||this.version(s.paperVersionId)!==c.savedVersion);return Boolean(s.offlineJson.length||s.actionNote.length);});}
 readyForExport(){return![...this.states.values()].some(s=>{const c=this.recovery.get(s.paperVersionId);return s.running||Boolean(c?c.pendingWrite||this.version(s.paperVersionId)!==c.savedVersion:s.offlineJson.length||s.actionNote.length||s.unconfirmed);});}
 async prepareExport(){if([...this.states.values()].some(s=>s.running))return false;return await this.flushRecovery()&&this.readyForExport();}
 edit(id:string,patch:Partial<Pick<ParsePanelState,'offlineJson'|'actionNote'>>){const e=this.entry(id),c=this.recovery.get(id);if(e.status==='read_only'||c?.candidate||c?.blocked)return false;this.set(id,patch);this.touch(id);return true;}
 discard(id:string){const e=this.entry(id);if(e.running||e.unconfirmed||this.recovery.has(id))return false;this.set(id,{offlineJson:'',actionNote:'',notice:'已明确放弃本篇未提交输入；已保存成果保持。'});this.touch(id,false);return true;}
 async discardRecovery(id:string,confirmed:boolean){
  if(!confirmed)return false;const e=this.entry(id),c=this.recovery.get(id);if(e.running||this.operations.has(id))return false;if(!c)return this.discard(id);
  const intent=++c.intent,version=this.version(id);
  const current=()=>this.recovery.get(id)===c&&!c.blocked&&c.intent===intent&&this.version(id)===version&&!this.entry(id).running&&!this.operations.has(id);
  if(!await this.loadRecovery(id)||!current())return false;
  const job=c.tail.then(async()=>{if(!current())return false;if(c.pendingWrite&&!await this.persist(id))return false;if(!current())return false;if(!c.hasEntry){this.set(id,{offlineJson:'',actionNote:'',recoveryAvailable:false});this.touch(id,false);c.savedVersion=this.version(id);return true;}
   const request:ParseRecoveryMutation={action:'remove',identity:copy(c.identity),expectedGeneration:c.generation,requestId:this.requestId('pdiscard')};c.pendingWrite={request,version};c.candidate=false;this.set(id,{recoveryAvailable:false});const ok=await this.persist(id);if(!ok||this.version(id)!==version)return false;this.set(id,{offlineJson:'',actionNote:'',unconfirmed:false,recoveryAvailable:false,recoveryMessage:'已明确放弃此代次解析输入；正式内容与旧历史保持。'});this.touch(id,false);c.savedVersion=this.version(id);return true;});c.tail=job.catch(()=>false);return job;
 }
 restoreRecovery(id:string):Promise<boolean>{
  const c=this.recovery.get(id),s=this.entry(id);
  if(!c||c.blocked||!c.candidate||s.running||s.offlineJson.length||s.actionNote.length||this.operations.has(id)||c.pendingWrite)return Promise.resolve(false);
  if(c.restoring)return c.restoring;
  const intent=++c.intent,generation=c.generation,version=this.version(id);
  const current=()=>this.recovery.get(id)===c&&!c.blocked&&c.intent===intent&&c.candidate&&c.generation===generation&&this.version(id)===version&&!c.pendingWrite&&!this.entry(id).running&&!this.operations.has(id);
  this.set(id,{recoveryStatus:'loading',recoveryMessage:'正在读取本篇恢复稿，尚未替换当前输入…'});
  const job=(async()=>{
   try{
    const r=await withLocalReadDeadline(()=>{if(!current())throw Error('恢复请求已退役');return this.recoveryApi!.readParseRecovery(copy(c.identity));});
    if(!current())return false;
    if(r.status!=='ready'){if(r.status==='read_only')c.blocked=true;this.set(id,{recoveryStatus:r.status==='read_only'?'read_only':'error',recoveryMessage:r.message});return false;}
    if(!Number.isSafeInteger(r.generation)||r.generation<generation){this.set(id,{recoveryStatus:'error',recoveryMessage:'收到过期或无效的恢复结果，未替换原稿；请重试核对。'});return false;}
    if(r.record){assertParseRecoveryRecord(r.record);if(parseRecoveryKey(r.record.identity)!==parseRecoveryKey(c.identity)){this.set(id,{recoveryStatus:'error',recoveryMessage:'恢复稿与当前原件身份不一致，未替换输入。'});return false;}}
    if(!r.record){
     if(r.generation===generation){this.set(id,{recoveryStatus:'error',recoveryMessage:'没有读到恢复稿，也未确认它已被放弃；原状态保留，请重试核对。'});return false;}
     c.generation=r.generation;c.candidate=false;c.hasEntry=false;c.savedVersion=version;this.set(id,{recoveryAvailable:false,recoveryStatus:'saved',recoveryMessage:'本篇恢复稿已被清理，当前输入与正式成果保持；可继续输入。'});return false;
    }
    if(r.generation!==generation){c.generation=r.generation;this.set(id,{recoveryStatus:'candidate',recoveryMessage:'恢复稿刚被其他窗口更新，请重新核对后再点恢复。'});return false;}
    const record=r.record;this.versions.set(id,record.editVersion??0);c.savedVersion=this.version(id);c.candidate=false;c.hasEntry=true;
    if(record.pending){this.pending.set(id,copy(record.pending));this.operations.set(id,{...copy(record.pending.operation),success:SUCCESS[record.pending.operation.kind]});this.invoked.add(id);}
    this.set(id,{...record.fields,unconfirmed:Boolean(record.pending),recoveryAvailable:false,recoveryStatus:'saved',recoveryMessage:record.pending?'已恢复完整原请求。请明确重试确认，不会自动执行；已提交结果由幂等回执确认。':'已恢复解析输入，仍是未提交草稿。'});return true;
   }catch(error){
    if(current())this.set(id,{recoveryStatus:'error',recoveryMessage:error instanceof LocalReadTimeout?'本篇恢复读取超时，晚到结果不采用；原稿保持，可明确重试恢复。':'恢复读取失败，原文件与当前输入保持。'});
    return false;
   }
  })();
  const tracked:Promise<boolean>=job.finally(()=>{if(c.restoring===tracked)c.restoring=undefined;});c.restoring=tracked;return tracked;
 }
 async refresh(id:string){this.active=id;this.entry(id);this.emit();await this.loadRecovery(id);return this.load(id);}
 private async load(id:string){const epoch=(this.epochs.get(id)??0)+1;this.epochs.set(id,epoch);try{const[p,r,rep]=await Promise.all([this.api.listParses(id),this.api.listPendingReviews(id),this.api.listAnchorRepairs(id)]);if(this.epochs.get(id)!==epoch)return;if(p.status!=='ready'||r.status!=='ready'||rep.status!=='ready'){const failed=[p,r,rep].find(x=>x.status!=='ready')as{status:string;message?:string};this.set(id,{status:failed.status==='read_only'?'read_only':'error',message:failed.message??'读取失败；保留现有列表与输入。'});return;}this.set(id,{status:'ready',message:'',parses:p.parses,reviews:r.reviews.filter(x=>x.reviewStatus==='pending'),repairs:rep.repairs});}catch(e){if(this.epochs.get(id)===epoch)this.set(id,{status:'error',message:String((e as Error).message)});}}
 private async execute(id:string,operation:Operation,retry=false){
  const e=this.entry(id);if(e.running||!retry&&this.operations.has(id)||e.status==='read_only')return false;
  if(!retry){this.invoked.delete(id);this.preparedCancels.delete(id);this.operations.set(id,copy(operation));this.touch(id,false);const serialized={kind:operation.kind,request:copy(operation.request)}as ParseRecoveryOperation;this.pending.set(id,{operation:serialized,submitted:{offlineJson:e.offlineJson,actionNote:e.actionNote},submittedVersion:this.version(id)});}const submitted=this.pending.get(id);if(!submitted)return false;
  this.set(id,{running:true,unconfirmed:false,notice:retry?'正在确认原请求…':'正在保存原请求，随后才执行正式操作。'});
  try{
   if(!await this.flushRecovery(id)){if(this.entry(id).recoveryRejected&&!this.invoked.has(id)){this.operations.delete(id);this.pending.delete(id);this.touch(id,false);this.set(id,{unconfirmed:false,notice:'恢复请求被明确拒绝，正式操作未调用；请修正输入后重新提交，或导出输入副本。'});return false;}this.set(id,{unconfirmed:true,notice:'恢复写盘尚未确认，本次未调用正式解析/修复。原请求和输入保持，请重试写盘后再确认。'});return false;}
   if(this.preparedCancels.delete(id)&&!this.invoked.has(id)){this.operations.delete(id);this.pending.delete(id);this.touch(id,false);this.set(id,{unconfirmed:false,notice:'已取消尚未启动的解析；输入保留，正在确认恢复记录。'});await this.flushRecovery(id);return false;}
   this.invoked.add(id);let result:any;const original=submitted.operation;switch(original.kind){case'run':result=await this.api.runParse(copy(original.request));break;case'resolve':result=await this.api.resolvePendingReview(copy(original.request));break;case'propose':result=await this.api.proposeAnchorRepair(copy(original.request));break;case'confirm':result=await this.api.confirmAnchorRepair(copy(original.request));break;case'reject':result=await this.api.rejectAnchorRepair(copy(original.request));break;}
   if(result.status==='saved'||result.status==='already_applied'){
    const sameGeneration=this.version(id)===submitted.submittedVersion,clear=sameGeneration&&original.kind==='run'&&original.request.adapterKind==='offline_import'?{offlineJson:''}:sameGeneration&&['resolve','confirm','reject'].includes(original.kind)?{actionNote:''}:{};
    this.operations.delete(id);this.pending.delete(id);this.invoked.delete(id);this.touch(id,false);this.set(id,{unconfirmed:false,notice:original.kind==='run'?`解析完成（${result.record.parseStatus}）；待复核新增 ${result.pendingCreated} 条。`+(original.request.adapterKind==='offline_import'?'离线导入完成，来源已记录，不冒称本机运行。':''):operation.success??SUCCESS[original.kind],...clear});await this.flushRecovery(id);await this.load(id);return true;
   }
   if(result.status==='conflict'||result.status==='read_only'||/INVALID_INPUT|REQUEST_REUSE|MISSING_TARGET|VERSION_MISMATCH|FUZZY_NEEDS_NOTE|PAGE_TEXTS_UNAVAILABLE|TEXT_REVISION_MISMATCH|NO_PARSED_REVISION|SIZE_LIMIT|TEXT_SNAPSHOT_INVALID|TEXT_SNAPSHOT_LIMIT|SOURCE_MISMATCH/.test(result.code??'')){this.operations.delete(id);this.pending.delete(id);this.touch(id,false);this.set(id,{unconfirmed:false,notice:result.message||'请求被拒绝；保留输入，请核对后重新提交。',...(result.status==='read_only'?{status:'read_only' as const}:{})});await this.flushRecovery(id);}else this.set(id,{unconfirmed:true,notice:(result.message||'正式写入回执未确认。')+' 原请求已保留，请重试原请求；不会拿新输入换掉原参数。'});return false;
  }catch(e){this.set(id,{unconfirmed:true,notice:'正式回执未确认：'+String((e as Error).message)+'。原请求已保留，请明确重试。'});return false;}finally{this.set(id,{running:false});}
 }
 async retry(id:string){const op=this.operations.get(id);if(op)return this.execute(id,op,true);return this.flushRecovery(id);}
 async exportInput(id:string){const c=this.recovery.get(id),s=this.entry(id);if(!c||typeof this.recoveryApi?.exportParseRecoveryInput!=='function'){this.set(id,{notice:'当前宿主尚无输入副本导出入口，输入保持。'});return false;}try{const r=await this.recoveryApi.exportParseRecoveryInput({identity:copy(c.identity),fields:{offlineJson:s.offlineJson,actionNote:s.actionNote}});this.set(id,{notice:r.status==='exported'?'已导出未提交输入副本；它不是正式解析结果，也不表示请求已取消。':r.status==='cancelled'?'已取消导出，输入保持。':r.message});return r.status==='exported';}catch{this.set(id,{notice:'输入副本导出尚未确认；当前输入保持。'});return false;}}
 async runLocalParse(id:string){return this.execute(id,{kind:'run',request:{paperVersionId:id,adapterKind:'local_default',requestId:this.requestId('parse')},success:'解析完成'});}
 async runOfflineImport(id:string,payloadJson:string){let payload:unknown;try{payload=JSON.parse(payloadJson);}catch{this.set(id,{notice:'离线导入失败：JSON 无法解析。原始输入仍保留。'});return false;}return this.execute(id,{kind:'run',request:{paperVersionId:id,adapterKind:'offline_import',requestId:this.requestId('parse'),offlinePayload:payload as any},success:'离线导入完成（来源已记录，不冒称本机运行）。'});}
 async cancelCurrent(){const id=this.active,op=this.operations.get(id);if(!this.entry(id).running||op?.kind!=='run'){this.set(id,{notice:'当前没有进行中的解析。'});return;}if(!this.invoked.has(id)){this.preparedCancels.add(id);this.set(id,{notice:'已取消尚未启动的解析，等待恢复写盘确认；输入保留。'});return;}try{await this.api.cancelParse(op.request.requestId);this.set(id,{notice:'已请求取消；取消在页边界生效，旧解析保持可读。'});}catch{this.set(id,{notice:'取消回执未确认，等待原解析回执；请勿重复建修订。'});}}
 async resolveReview(id:string,review:PendingReviewRecord,toStatus:'resolved_unchanged'|'resolved_reviewed'|'dismissed'){return this.execute(id,{kind:'resolve',request:{reviewId:review.id,expectedRevision:review.revision,requestId:this.requestId('presolve'),toStatus,note:this.entry(id).actionNote},success:SUCCESS.resolve});}
 async proposeRepair(evidenceId:string,parseId?:string,paperVersionId=this.active){const request={evidenceId,requestId:this.requestId('prepair'),...(parseId?{parseId}:{})};const ok=await this.execute(paperVersionId,{kind:'propose',request,success:SUCCESS.propose});return{ok:ok===true,message:this.entry(paperVersionId).notice};}
 async confirmRepair(id:string,repair:AnchorRepairRecord,candidateIndex:number,fuzzy:boolean){const note=this.entry(id).actionNote;if(fuzzy&&!note.trim()){this.set(id,{notice:'模糊候选必须写说明才能确认。'});return false;}const candidate=repair.candidates[candidateIndex];if(!candidate)return false;return this.execute(id,{kind:'confirm',request:{repairId:repair.id,expectedRevision:repair.revision,requestId:this.requestId('pconf'),chosenIndex:candidateIndex,pageLabel:candidate.page_label??null,note},success:SUCCESS.confirm});}
 async rejectRepair(id:string,repair:AnchorRepairRecord){return this.execute(id,{kind:'reject',request:{repairId:repair.id,expectedRevision:repair.revision,requestId:this.requestId('prej'),note:this.entry(id).actionNote},success:SUCCESS.reject});}
}

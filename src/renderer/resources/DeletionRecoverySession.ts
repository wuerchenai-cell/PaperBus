import {DeletionRecoveryRecordsSchema,type DeletionRecoveryApi,type DeletionRecoveryRecord} from '../../shared/deletion-recovery-api';
import {assertJson} from '../../shared/workspace';
type State={status:'loading'|'ready'|'read_only';revision:number;records:DeletionRecoveryRecord[];busy:boolean;unconfirmed:boolean;canReload:boolean;message:string};
const clone=<T,>(v:T):T=>structuredClone(v);
/** Low-frequency recovery journal, separate from hot viewport/UI saves. Failed
 * ACKs retain the exact write. No caller may replace it with a fresh request. */
export class DeletionRecoverySession {
 private state:State={status:'loading',revision:0,records:[],busy:false,unconfirmed:false,canReload:false,message:''};
 private listeners=new Set<()=>void>();
 private pending:Parameters<DeletionRecoveryApi['saveDeletionRecovery']>[0]|null=null;
 private starting:Promise<boolean>|null=null;
 private rejectedRecords:DeletionRecoveryRecord[]|null=null;
 constructor(private api:DeletionRecoveryApi){}
 get=()=>this.state;
 subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn);};};
 private set(p:Partial<State>){this.state={...this.state,...p};this.listeners.forEach(fn=>fn());}
 async start(){if(this.state.status!=='loading')return this.state.status==='ready';if(this.starting)return this.starting;this.starting=this.load();return this.starting;}
 private async load(){try{const r=await this.api.loadDeletionRecovery();assertJson(r);if(r.status!=='ready'){this.set({status:'read_only',message:r.message});return false;}const records=DeletionRecoveryRecordsSchema.parse(r.records);if(!Number.isSafeInteger(r.revision)||r.revision<0)throw Error('revision');this.set({status:'ready',revision:r.revision,records:clone(records),message:''});return true;}catch{this.set({status:'read_only',message:'回收前窗口记录尚未读取，不能安全关闭并回收资料。原数据保持。'});return false;}}
 async save(records:DeletionRecoveryRecord[]):Promise<boolean>{
  if(!await this.start()||this.state.busy)return false;
  let next;try{next=clone(DeletionRecoveryRecordsSchema.parse(records));}catch{this.set({message:'恢复记录超过支持范围或未通过校验，尚未关闭或回收。'});return false;}
  if(this.pending&&JSON.stringify(this.pending.records)!==JSON.stringify(next)){this.set({message:'上一份恢复记录的保存回执未确认，请先重试原记录。'});return false;}
  if(!this.pending)this.pending={expectedRevision:this.state.revision,idempotencyKey:'deletion_journal_'+crypto.randomUUID().replaceAll('-',''),records:next};
  return this.retrySave();
 }
 async retrySave(){
  if(!this.pending||this.state.busy)return false;const request=clone(this.pending);this.set({busy:true,message:'正在保存回收前窗口记录…'});
  try{const r=await this.api.saveDeletionRecovery(request);assertJson(r);if(r.status!=='saved'){this.set({unconfirmed:true,canReload:r.status==='conflict',message:r.message});return false;}const records=DeletionRecoveryRecordsSchema.parse(r.records);if(!Number.isSafeInteger(r.revision)||r.revision<=request.expectedRevision)throw Error('invalid revision');if(JSON.stringify(records)!==JSON.stringify(request.records)){this.set({unconfirmed:true,canReload:true,message:'原记录曾保存，但另一窗口已继续更新。未继续关闭或回收；请重新读取并保留现有窗口。'});return false;}this.pending=null;this.set({revision:r.revision,records:clone(records),unconfirmed:false,canReload:false,message:''});return true;}catch{this.set({unconfirmed:true,canReload:false,message:'恢复记录的保存回执未确认，原写入请求保留。请先重试，不要继续关闭窗口。'});return false;}finally{this.set({busy:false});}
 }
 /** Only a definitive rejection or authenticated newer journal can unlock a
  * reload. Unknown ACKs must be settled with the original write first. */
 async reloadAfterConflict(){if(!this.state.canReload||this.state.busy)return false;this.set({busy:true});try{const r=await this.api.loadDeletionRecovery();assertJson(r);if(r.status!=='ready'||!Number.isSafeInteger(r.revision)||r.revision<0)return false;const records=DeletionRecoveryRecordsSchema.parse(r.records);this.rejectedRecords=clone(this.pending?.records??[]);this.pending=null;this.set({status:'ready',revision:r.revision,records:clone(records),unconfirmed:false,canReload:false,message:'已读取最新恢复记录。现有窗口保持，请重新检查要处理的资料。'});return true;}catch{return false;}finally{this.set({busy:false});}}
 async update(id:string,change:(r:DeletionRecoveryRecord)=>DeletionRecoveryRecord){const old=this.state.records.find(r=>r.id===id);if(!old)return false;return this.save(this.state.records.map(r=>r.id===id?change(clone(r)):r));}
 getRecord(id:string){return clone(this.state.records.find(r=>r.id===id)??null);}
 prepareLeave(){return !this.state.busy&&!this.state.unconfirmed;}
}

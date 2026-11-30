import {ResearchRecoveryClient} from './ResearchRecoveryClient';
import {ResearchGoalsSession} from './ResearchGoalsSession';
import {researchRecoveryKey,type ResearchRecoveryApi,type ResearchRecoveryEntry,type ResearchRecoveryIdentity} from '../../shared/research-recovery-api';

export interface GoalsRecoveryState {
  ready:boolean;
  status:'loading'|'ready'|'saving'|'saved'|'error'|'read_only'|'conflict';
  message:string;
  candidates:ResearchRecoveryEntry[];
}

/** Coordinates recovery-only writes. Only the session submits canonical content. */
export class GoalsRecoveryController {
  private readonly client:ResearchRecoveryClient;
  private state:GoalsRecoveryState={ready:false,status:'loading',message:'正在读取研究输入恢复副本…',candidates:[]};
  private listeners=new Set<()=>void>();
  private active=new Map<string,{identity:ResearchRecoveryIdentity;generation:number}>();
  private attempted=new Set<string>();
  private tail:Promise<unknown>=Promise.resolve();
  private timer:ReturnType<typeof setTimeout>|null=null;
  private lastObserved='';
  private unsubscribers:(()=>void)[]=[];
  private generation=0;
  private disposed=false;
  private busy=0;

  constructor(private readonly session:ResearchGoalsSession,api:ResearchRecoveryApi,private readonly viewId:string){this.client=new ResearchRecoveryClient(api);}
  getSnapshot=()=>this.state;
  subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn);};};
  private publish(patch:Partial<GoalsRecoveryState>){this.state={...this.state,...patch};for(const fn of this.listeners)fn();}
  private candidates(){return this.client.getSnapshot().entries.filter(e=>e.record.identity.viewId===this.viewId&&['dossier','goal','membership'].includes(e.record.identity.kind));}
  private observe=()=>{
    if(this.disposed||!this.state.ready)return;
    const fingerprint=JSON.stringify(this.session.exportRecovery(this.viewId));
    if(fingerprint===this.lastObserved)return;
    this.lastObserved=fingerprint;
    if(fingerprint==='[]'&&this.active.size===0&&this.attempted.size===0){this.session.setRecoveryPending(false);return;}
    this.session.setRecoveryPending(true);
    this.publish({message:'新输入尚未写盘…'});
    if(this.timer)clearTimeout(this.timer);
    this.timer=setTimeout(()=>{this.timer=null;void this.flush();},160);
  };
  async start():Promise<boolean>{
    this.disposed=false;const generation=++this.generation;
    this.unsubscribers.forEach(fn=>fn());this.unsubscribers=[];
    this.session.setRecoveryPending(true);
    this.publish({ready:false,status:'loading',message:'正在读取研究输入恢复副本…'});
    this.unsubscribers.push(this.session.subscribe(this.observe),this.session.setRecoveryHooks(this.flush,this.flush));
    this.unsubscribers.push(this.client.subscribe(()=>{const {status,message}=this.client.getSnapshot();this.publish({status,message});}));
    const ok=await this.client.load();if(this.disposed||generation!==this.generation)return false;
    if(!ok){if(this.session.exportRecovery(this.viewId).length===0)this.session.setRecoveryPending(false);return false;}
    const candidates=this.candidates();this.publish({candidates,status:'ready',message:candidates.length?'发现未提交恢复副本，请明确选择。':'恢复日记就绪。'});
    if(!candidates.length)this.enable();return true;
  }
  private enable(){this.publish({ready:true});this.lastObserved='';this.observe();}
  /** Explicitly leaves other copies on disk. It never grants overwrite permission. */
  keepRemaining(){if(this.client.getSnapshot().status==='read_only'||this.client.getSnapshot().status==='loading'||this.client.getSnapshot().status==='error')return;this.enable();}
  restore(entry:ResearchRecoveryEntry):boolean{
    const key=researchRecoveryKey(entry.record.identity);
    const candidate=this.state.candidates.find(e=>researchRecoveryKey(e.record.identity)===key&&e.generation===entry.generation);
    if(!candidate||this.busy||!this.session.restoreRecovery(candidate.record,this.viewId)){this.publish({message:'当前输入、原件版本或研究上下文不允许恢复；两份稿均保持。'});return false;}
    this.active.set(key,{identity:candidate.record.identity,generation:candidate.generation});
    this.publish({candidates:this.state.candidates.filter(e=>researchRecoveryKey(e.record.identity)!==key),message:'已恢复所选输入；正式内容未自动提交。'});
    if(!this.state.candidates.length)this.enable();return true;
  }
  async discard(entry:ResearchRecoveryEntry):Promise<boolean>{
    const key=researchRecoveryKey(entry.record.identity);
    if(this.busy||!this.state.candidates.some(e=>researchRecoveryKey(e.record.identity)===key&&e.generation===entry.generation))return false;
    this.busy++;
    try{const result=await this.client.remove(entry.record.identity,entry.generation);if(!result.ok)return false;
      this.publish({candidates:this.state.candidates.filter(e=>researchRecoveryKey(e.record.identity)!==key)});if(!this.state.candidates.length)this.enable();return true;
    }finally{this.busy--;}
  }
  flush=():Promise<boolean>=>{
    if(this.timer){clearTimeout(this.timer);this.timer=null;}
    const job=this.tail.then(()=>this.writeCurrent(),()=>this.writeCurrent());this.tail=job.catch(()=>undefined);return job;
  };
  private async writeCurrent():Promise<boolean>{
    if(this.disposed||!this.state.ready)return false;
    this.busy++;
    try{
      if(this.attempted.size&&!(await this.client.retry()).ok){this.session.setRecoveryPending(true);return false;}
      // An earlier put may have committed while losing its reply. Once its exact
      // replay is confirmed, account for it before cleaning a reverted draft.
      for(const entry of this.client.getSnapshot().entries){const key=researchRecoveryKey(entry.record.identity);if(this.attempted.has(key)){this.active.set(key,{identity:entry.record.identity,generation:entry.generation});this.attempted.delete(key);}}
      const records=this.session.exportRecovery(this.viewId),fingerprint=JSON.stringify(records),keys=new Set(records.map(r=>researchRecoveryKey(r.identity)));
      for(const record of records){
        const key=researchRecoveryKey(record.identity);
        if(this.state.candidates.some(e=>researchRecoveryKey(e.record.identity)===key)&&!this.active.has(key)){
          this.publish({status:'conflict',message:'此编辑位置还有未处置的恢复副本。请先恢复或明确放弃，当前输入和旧副本均保持。'});this.session.setRecoveryPending(true);return false;
        }
        this.attempted.add(key);
        const confirmed=await this.client.persist(record);if(!confirmed.ok||confirmed.generation===undefined){this.session.setRecoveryPending(true);return false;}
        this.attempted.delete(key);
        this.active.set(key,{identity:record.identity,generation:confirmed.generation});
      }
      // New entity/revision copies are durable before their old keys are removed.
      for(const [key,old] of [...this.active])if(!keys.has(key)){
        const result=await this.client.remove(old.identity,old.generation);if(!result.ok){this.session.setRecoveryPending(true);return false;}
        if(this.active.get(key)===old)this.active.delete(key);
      }
      const unchanged=fingerprint===JSON.stringify(this.session.exportRecovery(this.viewId));
      this.session.setRecoveryPending(!unchanged);
      this.publish({status:'saved',message:unchanged?(records.length?'恢复稿已写盘；正式内容仍需保存。':'恢复记录已确认。'):'更新的输入尚未写盘…'});
      if(!unchanged)this.observe();return unchanged;
    }catch{
      this.session.setRecoveryPending(true);this.publish({status:'error',message:'恢复副本尚未确认，当前输入保留，请重试。'});return false;
    }finally{this.busy--;}
  }
  async retry():Promise<boolean>{
    const result=await this.client.retry();if(!result.ok)return false;
    if(!this.state.ready){const candidates=this.candidates();this.publish({candidates});if(!candidates.length)this.enable();else return true;}
    return this.flush();
  }
  dispose(){this.disposed=true;this.generation++;if(this.timer)clearTimeout(this.timer);this.timer=null;this.unsubscribers.forEach(fn=>fn());this.unsubscribers=[];}
}

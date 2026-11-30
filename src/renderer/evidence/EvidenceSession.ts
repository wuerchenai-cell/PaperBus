import {CaptureEvidenceSchema,SourceAnchorSchema,type EvidenceApi,type EvidenceRecord,type CaptureEvidenceInput} from '../../shared/evidence-api';
import {assertJson,IdSchema} from '../../shared/workspace';
import type {EvidenceAnchor} from '../../shared/domain';
export interface EvidenceSnapshot {items:EvidenceRecord[];pending:CaptureEvidenceInput[];status:'loading'|'ready'|'saving'|'error'|'conflict';message:string}
function record(raw:EvidenceRecord):EvidenceRecord {
 assertJson(raw);IdSchema.parse(raw.id);SourceAnchorSchema.parse(raw.anchor);
 if(raw.entity_type!=='evidence'||raw.source_kind!=='direct_excerpt'||!Number.isSafeInteger(raw.revision)||raw.revision<1)throw Error('Unsupported evidence record');return structuredClone(raw);
}
const same=(a:EvidenceAnchor,b:EvidenceAnchor)=>JSON.stringify(SourceAnchorSchema.parse(a))===JSON.stringify(SourceAnchorSchema.parse(b));
export class EvidenceSession {
 private state:EvidenceSnapshot={items:[],pending:[],status:'loading',message:'正在读取摘录…'};
 private listeners=new Set<()=>void>();private started:Promise<void>|null=null;private draining:Promise<void>|null=null;
 constructor(private readonly host:EvidenceApi){}
 getSnapshot=():EvidenceSnapshot=>this.state;
 subscribe=(listener:()=>void):(()=>void)=>{this.listeners.add(listener);return()=>this.listeners.delete(listener);};
 private publish(patch:Partial<EvidenceSnapshot>):void{this.state={...this.state,...patch};for(const fn of this.listeners)fn();}
 start():Promise<void>{if(!this.started)this.started=(async()=>{try{const items=(await this.host.listEvidence()).map(record);this.publish({items,status:this.state.pending.length?'saving':'ready',message:''});if(this.state.pending.length)this.kick();}catch{this.publish({status:'error',message:'摘录读取失败，原记录保留，请重试。'});}})();return this.started;}
 capture=(anchor:EvidenceAnchor):boolean=>{
  try{assertJson(anchor);const request=CaptureEvidenceSchema.parse({anchor,idempotencyKey:'capture_'+crypto.randomUUID().replaceAll('-','')});if(this.state.pending.some(x=>same(x.anchor,request.anchor)))return false;
   const loading=this.state.status==='loading',paused=this.state.status==='error'||this.state.status==='conflict';this.publish({pending:[...this.state.pending,request],status:loading?'loading':paused?this.state.status:'saving',message:paused?this.state.message:''});if(loading)void this.start();else if(!paused)this.kick();return true;
  }catch{return false;}
 };
 private kick():void{if(this.draining||!this.state.pending.length)return;this.draining=this.drain().finally(()=>{this.draining=null;if(this.state.pending.length&&this.state.status==='saving')this.kick();});}
 private async drain():Promise<void>{while(this.state.pending.length){const first=this.state.pending[0];try{
  const saved=await this.host.captureEvidence(first);if(saved.status!=='saved'){this.publish({status:saved.status==='conflict'?'conflict':'error',message:saved.message||'摘录尚未保存，原选区保留。'});return;}
  if(!saved.evidence||!same(saved.evidence.anchor,first.anchor))throw Error('Mismatched capture acknowledgement');const item=record(saved.evidence),pending=this.state.pending.slice(1),items=[item,...this.state.items.filter(x=>x.id!==item.id)];
  this.publish({items,pending,status:pending.length?'saving':'ready',message:''});
 }catch{this.publish({status:'error',message:'摘录保存未确认，原选区和请求仍保留，可以重试。'});return;}}}
 async flush():Promise<void>{await this.start();do{if(['error','conflict'].includes(this.state.status))throw Error(this.state.message);if(this.state.pending.length)this.kick();if(this.draining)await this.draining;if(['error','conflict'].includes(this.state.status))throw Error(this.state.message);}while(this.state.pending.length||this.draining);}
 async retry():Promise<void>{await this.start();if(!this.state.pending.length){this.started=null;await this.start();return;}if(this.draining)await this.draining;this.publish({status:'saving',message:''});this.kick();await this.flush();}
 async prepareClose():Promise<boolean>{if(!this.state.pending.length)return true;try{await this.flush();return true;}catch{return false;}}
}

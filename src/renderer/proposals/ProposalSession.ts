/** One view's review state. Only the canonical ProposalService may write content. */
import type {ProposalApi,ProposalCandidate,ProposalState,ProposalTask} from '../../shared/proposal-api';
import {ProposalExportSchema} from '../../shared/proposal-api';
export type ProposalStatus='loading'|'ready'|'error'|'read_only';
export interface ProposalSnapshot {status:ProposalStatus;tasks:ProposalTask[];candidates:ProposalCandidate[];applications:ProposalState['applications'];selectedId:string|null;busy:boolean;message:string;lastExported:{directory:string;taskId:string}|null;}
const INITIAL:ProposalSnapshot={status:'loading',tasks:[],candidates:[],applications:[],selectedId:null,busy:false,message:'',lastExported:null};
export class ProposalSession {
 private snapshot:ProposalSnapshot;
 private readonly listeners=new Set<()=>void>();
 constructor(private readonly api:ProposalApi,private readonly onDirtyChange?:(busy:boolean)=>void,initialSelectedId:string|null=null){this.snapshot={...INITIAL,selectedId:initialSelectedId};}
 subscribe(listener:()=>void){this.listeners.add(listener);return()=>{this.listeners.delete(listener);};}
 getSnapshot(){return this.snapshot;}
 private publish(patch:Partial<ProposalSnapshot>){const wasBusy=this.snapshot.busy;this.snapshot={...this.snapshot,...patch};if(this.snapshot.busy!==wasBusy)this.onDirtyChange?.(this.snapshot.busy);for(const fn of this.listeners)fn();}
 selected(){return this.snapshot.candidates.find(c=>c.candidate_id===this.snapshot.selectedId)??null;}
 note(message:string){this.publish({message});}
 private async exclusive(work:()=>Promise<boolean>,failure:string,readOnlyAllowed=false):Promise<boolean>{
  if(this.snapshot.busy||this.snapshot.status==='read_only'&&!readOnlyAllowed)return false;
  this.publish({busy:true});
  try{return await work();}catch{this.publish({status:'error',message:failure});return false;}finally{this.publish({busy:false});}
 }
 private async refresh():Promise<boolean>{
  this.publish({status:'loading'});const r=await this.api.readProposalState();
  if(r.status==='ready'){this.publish({status:'ready',tasks:r.state.tasks,candidates:r.state.candidates.slice().reverse(),applications:r.state.applications});return true;}
  this.publish({status:r.status==='read_only'?'read_only':'error',message:r.message});return false;
 }
 async load(){return this.exclusive(()=>this.refresh(),'读取提案状态失败，原候选与输入保留；请刷新重试。',true);}
 async exportTask(raw:{taskId:string;paperVersionIds:string[];noteIds:string[]}):Promise<boolean>{
  const parsed=ProposalExportSchema.safeParse(raw);if(!parsed.success){this.note('请核对任务号，并明确勾选至少一篇论文及本次允许的笔记。');return false;}
  const request=structuredClone(parsed.data);
  return this.exclusive(async()=>{
   this.publish({message:''});const r=await this.api.exportProposalTask(request);
   if(r.status==='exported'||r.status==='already_exported'){
    this.publish({message:r.status==='exported'?`已导出授权任务到 ${r.directory}`:`该任务此前已导出，沿用 ${r.directory}`,lastExported:{directory:r.directory,taskId:r.task.task_id}});
    return await this.refresh();
   }
   this.publish({message:r.message,status:r.status==='read_only'?'read_only':this.snapshot.status});return false;
  },'导出回执未确认，任务号和勾选范围保持；请核对后重试，软件没有自动发送。');
 }
 async importProposal():Promise<boolean>{return this.exclusive(async()=>{
  this.publish({message:''});const r=await this.api.previewProposalFile();
  if(r.status==='cancelled'){this.note('已取消导入');return false;}
  if(r.status==='preview'){
   const candidate=r.candidate;this.publish({status:'ready',candidates:[candidate,...this.snapshot.candidates.filter(c=>c.candidate_id!==candidate.candidate_id)],selectedId:candidate.candidate_id,message:candidate.warnings.length?candidate.warnings.join(' '):'已生成候选，尚未写入任何正文。'});return true;
  }
  if(r.status==='already_applied'){this.note('这份提案此前已被采用，显示当时的写入结果；本次没有重复写入。');await this.refresh();return false;}
  this.publish({message:r.message,status:r.status==='read_only'?'read_only':this.snapshot.status});return false;
 },'导入预览回执未确认，原候选与输入保留；请明确重试。');}
 select(candidateId:string){if(this.snapshot.busy)return;this.publish({selectedId:candidateId,message:''});}
 async accept(expectedRevision:number):Promise<boolean>{
  if(this.snapshot.busy)return false;const candidate=this.selected();if(!candidate){this.note('请先选择一个候选。');return false;}
  const request={candidateId:candidate.candidate_id,expectedRevision,confirmed:true as const};
  return this.exclusive(async()=>{
   this.publish({message:''});const r=await this.api.acceptProposal(request);
   if(r.status==='accepted'||r.status==='already_applied'){this.note(r.status==='accepted'?`已采用并写入 ${r.affected_entity_ids.length} 个对象。`:'此前已采用过这份提案，未重复写入。');return await this.refresh();}
   if(r.status==='conflict'){this.note(r.message);await this.refresh();return false;}
   this.publish({message:r.message,status:r.status==='read_only'?'read_only':this.snapshot.status});return false;
  },'采用回执未确认，原候选保持；请刷新核对或用同一候选明确重试，勿改为重复提案。');
 }
 async reject(reason:string):Promise<boolean>{
  if(this.snapshot.busy)return false;const candidate=this.selected();if(!candidate){this.note('请先选择一个候选。');return false;}if(!reason.trim()){this.note('拒绝需要写明理由，便于回溯。');return false;}
  const request={candidateId:candidate.candidate_id,reason:reason.trim()};return this.exclusive(async()=>{
   this.publish({message:''});const r=await this.api.rejectProposal(request);
   if(r.status==='rejected'){this.note('已拒绝该候选；记录不可改写。');return await this.refresh();}
   if(r.status==='already_decided'){this.note(`该候选此前已${r.action==='accepted'?'采用':'拒绝'}，记录不可改写。`);await this.refresh();return false;}
   this.publish({message:r.message,status:r.status==='read_only'?'read_only':this.snapshot.status});return false;
  },'拒绝回执未确认，原候选和理由保留；请刷新核对或明确重试。');
 }
}

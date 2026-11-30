import type{EvidenceQuestionApi,QuestionSource,QuestionExportRequest,QuestionCandidate,QuestionAdoptRequest,QuestionAdoptResult}from'../../shared/evidence-question-api';
import type{ManualQuestionApi}from'../../shared/manual-question-api';
import{ManualQuestionSession}from'./ManualQuestionSession';
import type{ManualAnswerApi}from'../../shared/manual-answer-api';
import{ManualAnswerSession}from'./ManualAnswerSession';
import{ManualAnswerRecoveryClient}from'./ManualAnswerRecoveryClient';import type{ManualAnswerRecoveryApi}from'../../shared/manual-answer-recovery-api';
type Saved=Extract<QuestionAdoptResult,{status:'adopted'|'already_adopted'}>;
export interface ReadingQuestionMemory{source:QuestionSource;question:string;phase:'draft'|'preview'|'pending'|'adopted';hasAnswer:boolean;requiresRestore:boolean;noteId?:string}
type Entry={question:string;request:QuestionExportRequest|null;directory:string;candidate:QuestionCandidate|null;adoption:QuestionAdoptRequest|null;saved:Saved|null;unconfirmed:boolean;notice:string};
const key=(s:QuestionSource)=>[s.evidenceId,s.expectedEvidenceRevision,s.paperVersionId,s.assetSha256].join('/'),same=(a:QuestionSource,b:QuestionSource)=>key(a)===key(b);
/** Exact excerpt-scoped buffers survive sidebar unmounts; no network/model call is made here. */
export class EvidenceQuestionSession{
 private touchedQuestions=new Set<string>();
 private placements=new Set<string>();
 setPlacementGuard(source:QuestionSource,blocked:boolean){const id=key(source);if(this.placements.has(id)===blocked)return;if(blocked)this.placements.add(id);else this.placements.delete(id);this.emit();}
 private entries=new Map<string,Entry>();private listeners=new Set<()=>void>();private epoch=0;private pending=false;private owner:string|null=null;
 readonly manual:ManualQuestionSession|null;
 readonly answer:ManualAnswerSession|null;
 readonly recovery:ManualAnswerRecoveryClient|null;
 constructor(private readonly api:EvidenceQuestionApi&Partial<ManualQuestionApi&ManualAnswerApi&ManualAnswerRecoveryApi>){
  this.recovery=typeof api.loadManualAnswerRecovery==='function'&&typeof api.writeManualAnswerDraft==='function'&&typeof api.restoreManualAnswerRecovery==='function'&&typeof api.discardManualAnswerRecovery==='function'?new ManualAnswerRecoveryClient(api as ManualAnswerRecoveryApi):null;
  this.manual=typeof api.prepareManualQuestion==='function'&&typeof api.copyManualQuestion==='function'&&typeof api.revokeManualQuestion==='function'?new ManualQuestionSession(api as EvidenceQuestionApi&ManualQuestionApi,()=>!this.pending&&!this.owner&&!this.placements.size&&![...this.entries.values()].some(e=>e.unconfirmed)&&!this.answer?.busy&&!this.answer?.hasUnconfirmed,s=>this.answer?.invalidate(s)):null;
  this.answer=this.manual&&typeof api.previewManualAnswer==='function'&&typeof api.adoptManualAnswer==='function'&&typeof api.readManualAnswer==='function'?new ManualAnswerSession(api as ManualAnswerApi,()=>!this.pending&&!this.owner&&!this.placements.size&&!this.manual?.busy&&![...this.entries.values()].some(e=>e.unconfirmed),this.recovery,s=>({question:this.entry(s).question,mode:this.manual!.entry(s).mode,contextText:this.manual!.entry(s).contextText})):null;
  this.recovery?.subscribe(()=>this.emit());if(this.recovery)void this.recovery.load();
  this.answer?.subscribe(()=>this.emit());
  this.manual?.subscribe(()=>this.emit());
 }
 subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn);};};getSnapshot=()=>this.epoch;
 private emit(){this.epoch++;for(const fn of this.listeners)fn();}
 entry(s:QuestionSource):Entry{let e=this.entries.get(key(s));if(!e){e={question:'',request:null,directory:'',candidate:null,adoption:null,saved:null,unconfirmed:false,notice:''};this.entries.set(key(s),e);}return e;}
 async restoreAnswer(s:QuestionSource){if(!this.recovery||!this.answer||!this.manual||this.busy||this.owner||!this.prepareLeave())return false;this.pending=true;this.emit();let r;try{r=await this.recovery.restore(s);}finally{this.pending=false;}if(r.status!=='restored'){this.set(s,{notice:r.message});return false;}this.manual.restoreInput(s,r.record.mode,r.record.contextText);this.set(s,{question:r.record.question,request:null,directory:'',candidate:null,adoption:null,saved:null,unconfirmed:false,notice:'已按原来源恢复人工回答草稿，没有自动发送或采用。'});return this.answer.restoreEntry(s,r);}
 private set(s:QuestionSource,p:Partial<Entry>){if(Object.hasOwn(p,'question'))this.touchedQuestions.add(key(s));this.entries.set(key(s),{...this.entry(s),...p});this.emit();}
 /** Read-only reader projection. Merely opening this list restores nothing. */
 readingQuestions():ReadingQuestionMemory[]{
  const rows=new Map<string,ReadingQuestionMemory>();
  for(const {record} of this.recovery?.getSnapshot().entries??[]){
   if(!record.question.trim())continue;
   rows.set(key(record.source),{source:structuredClone(record.source),question:record.question,phase:record.phase,hasAnswer:Boolean(record.raw.trim()),requiresRestore:!this.touchedQuestions.has(key(record.source)),...(record.adopted?{noteId:record.adopted.noteId}:{})});
  }
  for(const [sourceKey,e]of this.entries){
   if(!this.touchedQuestions.has(sourceKey))continue;
   if(!e.question.trim()){rows.delete(sourceKey);continue;}
   const [evidenceId,revision,paperVersionId,assetSha256]=sourceKey.split('/'),source={evidenceId,expectedEvidenceRevision:Number(revision),paperVersionId,assetSha256},answer=this.answer?.entry(source),saved=e.saved??answer?.saved;
   rows.set(sourceKey,{source,question:e.question,phase:e.unconfirmed||answer?.unconfirmed?'pending':saved?'adopted':e.candidate||answer?.candidate?'preview':'draft',hasAnswer:Boolean(answer?.raw.trim()||e.candidate),requiresRestore:false,...(saved?{noteId:saved.noteId}:{})});
  }
  return structuredClone([...rows.values()]);
 }
 async continueReadingQuestion(source:QuestionSource):Promise<boolean>{
  if(this.busy||this.owner||!this.canRevealReadingQuestion(source))return false;
  const row=this.readingQuestions().find(r=>same(r.source,source));if(!row)return false;
  if(row.requiresRestore&&!await this.restoreAnswer(source))return false;
  // Explicitly showing the same retained input grants no copy/adoption rights.
  this.questionFocus={source:structuredClone(source),epoch:(this.questionFocus?.epoch??0)+1,readingContinuation:true};this.emit();return true;
 }
 canRevealReadingQuestion(source:QuestionSource){return!this.busy&&!this.owner&&[...this.placements].every(id=>id===key(source))&&[...this.entries].every(([id,e])=>id===key(source)||!e.unconfirmed)&&(!this.answer||this.answer.canRevealInput(source));}
 canDismissReadingQuestion(){return!this.busy&&!this.owner&&!this.placements.size&&[...this.entries.values()].every(e=>!e.unconfirmed)&&(!this.answer||this.answer.prepareBackup());}
 get busy(){return this.pending||Boolean(this.manual?.busy)||Boolean(this.answer?.busy);}get leaving(){return this.owner!==null;}
 prepareLeave(){return!this.busy&&!this.placements.size&&(!this.answer||this.answer.prepareLeave())&&![...this.entries.values()].some(e=>e.unconfirmed);}
 beginLeave(owner:string,allowDurableDrafts=false){const ready=allowDurableDrafts?!this.busy&&!this.placements.size&&(!this.answer||this.answer.prepareBackup())&&![...this.entries.values()].some(e=>e.unconfirmed):this.prepareLeave();if(this.owner||!ready)return false;this.owner=owner;this.emit();return true;}
 cancelLeave(owner:string){if(this.owner===owner){this.owner=null;this.emit();}}
 private editable(){return!this.busy&&!this.owner&&!this.placements.size&&!this.answer?.hasUnconfirmed&&![...this.entries.values()].some(e=>e.unconfirmed);}
 private available(){return!this.owner&&this.prepareLeave();}
 private questionFocus:{source:QuestionSource;epoch:number;readingContinuation?:true}|null=null;
 get questionFocusRequest(){return this.questionFocus;}
 requestQuestionFocus(source:QuestionSource):boolean{if(!this.available())return false;this.questionFocus={source:structuredClone(source),epoch:(this.questionFocus?.epoch??0)+1};this.emit();return true;}
 canPrepareQuestion():boolean{return this.editable();}
 update(s:QuestionSource,question:string){if(!this.editable())return;this.manual?.invalidate(s);this.set(s,{question,request:null,directory:'',candidate:null,adoption:null,saved:null,notice:''});}
 async keepForReview(s:QuestionSource):Promise<boolean>{
  const {answer,recovery}=this,question=this.entry(s).question;
  if(!answer||!recovery||!question.trim()||!this.editable())return false;
  this.pending=true;this.set(s,{notice:'正在确认本篇自测问题已保存…'});
  try{
   // Editing already stages the draft through the same recovery client.
   await Promise.resolve();
   if(!recovery.hasSource(s))answer.persist(s);
   const retry=recovery.getSnapshot().status==='error';
   const confirmed=await (retry?recovery.retry():recovery.flush());
   const record=recovery.getSnapshot().entries.find(row=>same(row.record.source,s))?.record;
   if(confirmed&&record?.question===question){
    this.set(s,{notice:'已保留到本篇自测。可以从“阅读路线 → 本篇疑问”开始复习。'});
    return true;
   }
   this.set(s,{notice:'本次自测保存尚未确认，当前输入保留。'+(recovery.getSnapshot().message||'请核对来源后重试。')});
   return false;
  }catch{
   this.set(s,{notice:'本次自测保存尚未确认，当前输入保留。请核对项目状态后重试。'});
   return false;
  }finally{
   this.pending=false;this.emit();
  }
 }
 reset(s:QuestionSource){if(!this.available())return;this.manual?.invalidate(s);this.set(s,{request:null,directory:'',candidate:null,adoption:null,saved:null,notice:'已开始新的提问。原任务包和已保存笔记保留。'});}
 async export(source:QuestionSource){if(!this.available())return;const s={...source};let entry=this.entry(s);if(!entry.question.trim()){this.set(s,{notice:'先填写你想问的问题。'});return;}if(!entry.request){this.set(s,{request:{...s,question:entry.question.trim(),requestId:'eq_'+crypto.randomUUID().replaceAll('-','')}});entry=this.entry(s);}const request=structuredClone(entry.request!);this.pending=true;this.emit();try{const r=await this.api.exportEvidenceQuestion(request);if(r.status==='exported'){if(r.request.request_id!==request.requestId||r.request.evidence.id!==s.evidenceId||r.request.evidence.revision!==s.expectedEvidenceRevision||r.request.paper_version_id!==s.paperVersionId||r.request.asset_sha256!==s.assetSha256||r.request.question!==request.question||!r.directory||!/^[a-f0-9]{64}$/.test(r.taskSha256))throw Error('Wrong task receipt');this.set(s,{directory:r.directory,notice:'提问任务包已导出。将三个文件交给外部 Agent；本软件尚未发送。'});}else this.set(s,{notice:r.status==='cancelled'?'已取消目录选择，原任务保留。':r.message});}catch{this.set(s,{notice:'导出回执未确认；重试会保留同一问题和任务标识。'});}finally{this.pending=false;this.emit();}}
 async preview(source:QuestionSource){if(!this.available())return;const s={...source};this.pending=true;this.emit();try{const r=await this.api.previewEvidenceQuestion(s);if(r.status==='preview'){if(!same(r.candidate.source,s)||!r.candidate.candidateId||r.candidate.verification!=='unreviewed')throw Error('Wrong preview source');this.set(s,{candidate:structuredClone(r.candidate),adoption:null,saved:null,notice:'仅作预览，尚未写入笔记。核对来源和解释后再确认保存。'});}else this.set(s,{notice:r.status==='cancelled'?'已取消选择，上次预览保持。':r.message});}catch{this.set(s,{notice:'预览尚未确认，原文件和上次候选保持。'});}finally{this.pending=false;this.emit();}}
 async adopt(source:QuestionSource,onSaved:(r:Saved)=>Promise<void>){
  const s={...source},entry=this.entry(s);
  if(this.busy||this.owner||this.placements.size||Boolean(this.answer&&!this.answer.prepareLeave())||!entry.candidate||entry.saved&&!entry.unconfirmed||[...this.entries].some(([k,e])=>k!==key(s)&&e.unconfirmed))return;
  if(!entry.adoption)this.set(s,{adoption:{candidateId:entry.candidate.candidateId,expectedRevision:entry.candidate.storeRevision,confirmed:true}});
  const request=structuredClone(this.entry(s).adoption!);this.pending=true;this.emit();
  try{
   const r=await this.api.adoptEvidenceQuestion(request);
   if(r.status==='adopted'||r.status==='already_adopted'){
    if(r.evidenceId!==s.evidenceId||r.paperVersionId!==s.paperVersionId||!r.noteId)throw Error('Wrong adoption receipt');
    this.set(s,{saved:structuredClone(r)});
    try{await onSaved(structuredClone(r));}catch{this.set(s,{unconfirmed:true,notice:'理解笔记已保存，打开视图尚未确认。请重试原候选，不会重复创建。'});return;}
    this.set(s,{unconfirmed:false,notice:'已保存为独立理解笔记，仍标为外部 Agent 候选、未核验。原文引用可回跳。'});
   }else if('message'in r){
    const unconfirmed=r.status==='error'&&!['EQ_PREVIEW_REQUIRED','EQ_SOURCE_CHANGED','EQ_ALREADY_ADOPTED_DIFFERENT','EQ_BODY_LIMIT','EQ_RECOVERY_READ_ONLY'].includes(r.code);
    this.set(s,{unconfirmed,notice:r.message+(unconfirmed?' 请用原候选重试确认，再关闭软件。':' 可重新预览核对。')});
   }else throw Error('Unknown adoption receipt');
  }catch{this.set(s,{unconfirmed:true,notice:'保存回执未确认，保留了原候选和提交基准。请重试确认后再关闭。'});}
  finally{this.pending=false;this.emit();}
 }
}

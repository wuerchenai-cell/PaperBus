import type{QuestionSource}from'../../shared/evidence-question-api';import type{ManualQuestionPreview}from'../../shared/manual-question-api';import{ManualAnswerRecordSchema,type ManualAnswerApi,type ManualAnswerCandidate,type ManualAnswerAdoptResult}from'../../shared/manual-answer-api';
import type{ManualAnswerDraft,ManualRecoveryRestoreResult}from'../../shared/manual-answer-recovery-api';import type{ManualAnswerRecoveryClient}from'./ManualAnswerRecoveryClient';
type Saved=Extract<ManualAnswerAdoptResult,{status:'adopted'|'already_adopted'}>;
type Entry={title:string;raw:string;requestId:string|null;candidate:ManualAnswerCandidate|null;saved:Saved|null;unconfirmed:boolean;notice:string};
const key=(s:QuestionSource)=>[s.evidenceId,s.expectedEvidenceRevision,s.paperVersionId,s.assetSha256].join('/');
async function sha(text:string){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,'0')).join('');}
/** Drafts and confirmations are partitioned by the exact excerpt; no automatic clipboard access. */
export class ManualAnswerSession{
 private entries=new Map<string,Entry>();private listeners=new Set<()=>void>();private epoch=0;private pending=false;
 constructor(private readonly api:ManualAnswerApi,private readonly allowed:()=>boolean=()=>true,readonly recovery:ManualAnswerRecoveryClient|null=null,private readonly context:(s:QuestionSource)=>{question:string;mode:'excerpt'|'context';contextText:string}=()=>({question:'',mode:'excerpt',contextText:''})){}
 subscribe=(f:()=>void)=>{this.listeners.add(f);return()=>{this.listeners.delete(f);};};getSnapshot=()=>this.epoch;
 private emit(){this.epoch++;for(const f of this.listeners)f();}
 private current(s:QuestionSource){let e=this.entries.get(key(s));if(!e){e={title:'',raw:'',requestId:null,candidate:null,saved:null,unconfirmed:false,notice:''};this.entries.set(key(s),e);}return e;}
 entry(s:QuestionSource):Entry{return structuredClone(this.current(s));}
 private set(s:QuestionSource,p:Partial<Entry>){this.entries.set(key(s),{...this.current(s),...p});this.emit();}
 get busy(){return this.pending;}
 get hasUnconfirmed(){return[...this.entries.values()].some(e=>e.unconfirmed);}
 canRevealInput(source:QuestionSource){return!this.pending&&[...this.entries].every(([id,e])=>id===key(source)||!e.unconfirmed&&!(!e.saved&&Boolean(e.raw||e.title||e.candidate)));}
 prepareLeave(){return!this.pending&&!this.recovery?.hasPending&&![...this.entries.values()].some(e=>e.unconfirmed||e.raw!==''&&!e.saved);}
 /** Backup/normal close may retain an exact durable draft; navigation remains strict. */
 prepareBackup(){
  if(this.pending||this.recovery?.hasPending)return false;
  const unsaved=[...this.entries].filter(([,e])=>e.unconfirmed||!e.saved&&Boolean(e.raw||e.title));
  if(!unsaved.length)return this.prepareLeave();
  const state=this.recovery?.getSnapshot();
  if(!state||!state.persisted||!['ready','saved'].includes(state.status))return false;
  return unsaved.every(([sourceKey,e])=>{
   if(e.unconfirmed||e.candidate)return false;
   const record=state.entries.find(row=>key(row.record.source)===sourceKey)?.record;
   if(!record||record.phase!=='draft'||record.candidate||record.adopted||record.raw!==e.raw||record.title!==e.title)return false;
   const context=this.context(record.source);
   return record.question===context.question&&record.mode===context.mode&&record.contextText===context.contextText;
  });
 }
 persist(s:QuestionSource){const e=this.current(s),context=this.context(s);if(!this.recovery||e.candidate||e.saved||e.unconfirmed||!e.raw&&!e.title&&!context.question&&!context.contextText&&!this.recovery.hasSource(s))return;this.recovery.stage({source:{...s},...context,title:e.title,raw:e.raw});}
 restoreEntry(s:QuestionSource,r:Extract<ManualRecoveryRestoreResult,{status:'restored'}>){if(this.pending||!this.allowed())return false;this.set(s,{title:r.record.title,raw:r.record.raw,requestId:r.record.requestId,candidate:r.candidate,saved:r.adoption,unconfirmed:Boolean(r.candidate&&r.record.phase==='pending'),notice:r.adoption?'已找回原请求保存的笔记，原答保持，没有重复创建。':r.candidate?'已恢复待确认候选，仍需明确保存或重试原请求。':'已恢复本地回答草稿；请重新预览提问范围，没有恢复旧复制确认。'});return true;}
 private available(){return!this.pending&&this.allowed()&&![...this.entries.values()].some(e=>e.unconfirmed);}
 update(s:QuestionSource,p:Partial<Pick<Entry,'title'|'raw'>>){if(!this.available())return;this.set(s,{...p,requestId:null,candidate:null,saved:null,notice:''});this.persist(s);}
 discard(s:QuestionSource){if(!this.available())return;if(this.recovery){void this.discardDurable(s);return;}this.set(s,{raw:'',title:'',requestId:null,candidate:null,saved:null,notice:'已放弃这份未提交的回答草稿。已保存笔记与原答保留。'});}
 private async discardDurable(s:QuestionSource){if(this.recovery!.getSnapshot().status==='conflict'&&this.recovery!.cancelLocal(s)){this.set(s,{raw:'',title:'',requestId:null,candidate:null,saved:null,unconfirmed:false,notice:'已明确放弃本次新输入，旧恢复稿仍在本地列表。'});return;}this.pending=true;this.emit();try{if(!await this.recovery!.flush()||!await this.recovery!.discard(s)){this.set(s,{notice:'草稿清理尚未确认，原输入保持；请先处理恢复状态。'});return;}this.set(s,{raw:'',title:'',requestId:null,candidate:null,saved:null,unconfirmed:false,notice:'已明确放弃本地回答草稿，已保存笔记与原答保持。'});}finally{this.pending=false;this.emit();}}
 async openRecovered(s:QuestionSource,onSaved:(r:Saved)=>Promise<void>){const e=this.entry(s);if(this.pending||!this.allowed()||!e.saved||e.candidate)return;this.pending=true;this.emit();try{await onSaved(e.saved);if(this.recovery)await this.recovery.discard(s);this.set(s,{unconfirmed:false,notice:'已打开原请求保存的理解笔记，没有重复采用。'});}catch{this.set(s,{unconfirmed:true,notice:'打开已保存笔记尚未确认，请重试打开；原笔记保持。'});}finally{this.pending=false;this.emit();}}
 invalidate(s:QuestionSource){if(!this.available())return;this.set(s,{requestId:null,candidate:null,saved:null,notice:this.current(s).raw?'问题或范围已变化，原回答草稿保留，请核对后重新预览。':''});queueMicrotask(()=>this.persist(s));}
 async preview(source:QuestionSource,prompt:ManualQuestionPreview|null,question:string,origin:{webSelectionId?:string;originModel?:string}={}){
  if(!this.available())return;const s={...source},e=this.entry(s),q=prompt&&structuredClone(prompt),provenance={...origin};
  if(!q||key(q.source)!==key(s)||!e.raw.trim()||!e.title.trim()){this.set(s,{notice:'先预览提问文字，再填写回答题名并主动粘贴原始回答。'});return;}
  if(!e.requestId)this.set(s,{requestId:'ma_'+crypto.randomUUID().replaceAll('-','')});const requestId=this.entry(s).requestId!;
  this.pending=true;this.emit();try{
   if(this.recovery&&!await this.recovery.flush()){this.set(s,{notice:'回答草稿还未确认可靠保存；请先重试本地写盘。'});return;}
   const r=await this.api.previewManualAnswer({questionPreviewId:q.previewId,expectedPromptSha256:q.textSha256,requestId,title:e.title.trim(),rawAnswer:e.raw,...provenance});
   if(r.status!=='preview'){this.set(s,{notice:r.message});return;}
   const c=structuredClone(r.candidate),v=ManualAnswerRecordSchema.parse(c.record);
   if(!c.candidateId||!Number.isSafeInteger(c.storeRevision)||c.storeRevision<1||key(v.source)!==key(s)||v.request_id!==requestId||v.question!==question.trim()||v.raw_text!==e.raw||v.answer_title!==e.title.trim()||v.prompt_text!==q.text||v.prompt_sha256!==q.textSha256||v.mode!==q.scope.mode||await sha(v.raw_text)!==v.raw_sha256||await sha(v.prompt_text)!==v.prompt_sha256)throw Error('Wrong answer receipt');
   if(provenance.webSelectionId&&(v.answer_origin?.origin!=='web_selection'||v.answer_origin.selectionId!==provenance.webSelectionId||v.answer_origin.model!==(provenance.originModel??'unknown')))throw Error('Wrong selection provenance');
   this.set(s,{candidate:c,saved:null,notice:'仅作原始回答预览，尚未写入笔记。请核对后再保存。'});if(this.recovery)await this.recovery.refreshOwn(s,c);
  }catch{this.set(s,{candidate:null,notice:'回答预览未确认，原始输入保持，请明确重试。'});}finally{this.pending=false;this.emit();}
 }
 async adopt(source:QuestionSource,onSaved:(r:Saved)=>Promise<void>){
  if(this.pending||!this.allowed())return;const s={...source},e=this.entry(s);if(!e.candidate||e.saved&&!e.unconfirmed||[...this.entries].some(([k,v])=>k!==key(s)&&v.unconfirmed))return;
  const request={candidateId:e.candidate.candidateId,expectedRevision:e.candidate.storeRevision,confirmed:true as const};this.pending=true;this.emit();
  try{
   if(this.recovery?.hasPending&&!await this.recovery.flush()){this.set(s,{notice:'本地恢复副本尚未确认，请先重试写盘。'});return;}
   const r=await this.api.adoptManualAnswer(request);
   if(r.status==='adopted'||r.status==='already_adopted'){
    if(!r.noteId||r.paperVersionId!==s.paperVersionId||r.evidenceId!==s.evidenceId)throw Error('Wrong adoption receipt');this.set(s,{saved:structuredClone(r)});if(this.recovery&&!await this.recovery.refreshOwn(s,e.candidate)){this.set(s,{unconfirmed:true,notice:'笔记回执已有返回，但本地恢复副本未确认；请用原候选重试。'});return;}
    try{await onSaved(structuredClone(r));}catch{this.set(s,{unconfirmed:true,notice:'原始回答与理解笔记已保存，打开视图尚未确认。请用原候选重试。'});return;}
    this.set(s,{unconfirmed:false,notice:'已保存独立理解笔记与只读原答，仍为外部 Agent 候选、未核验。'});if(this.recovery)await this.recovery.discard(s);
   }else if('message'in r){const unconfirmed=r.status==='error'&&!['MANUAL_ANSWER_PREVIEW_REQUIRED','MANUAL_ANSWER_SOURCE_CHANGED','MANUAL_ANSWER_PROMPT_REQUIRED','MANUAL_ANSWER_REQUEST_REUSE','MANUAL_ANSWER_INVALID'].includes(r.code);this.set(s,{unconfirmed,notice:r.message+(unconfirmed?' 请用原候选重试确认后再关闭。':' 原始输入保持，可重新预览。')});}else throw Error('Unknown adoption acknowledgment');
  }catch{this.set(s,{unconfirmed:true,notice:'保存回执未确认，原候选与原始回答保留。请重试确认后再关闭。'});}finally{this.pending=false;this.emit();}
 }
}

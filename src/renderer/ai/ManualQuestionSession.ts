import type {QuestionSource} from '../../shared/evidence-question-api';
import type {ManualQuestionApi,ManualQuestionPreview} from '../../shared/manual-question-api';

type Entry={mode:'excerpt'|'context';contextText:string;preview:ManualQuestionPreview|null;notice:string};
const key=(s:QuestionSource)=>[s.evidenceId,s.expectedEvidenceRevision,s.paperVersionId,s.assetSha256].join('/');
const sha=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);

/** Ephemeral confirmations belong to one exact excerpt and the current edited scope. */
export class ManualQuestionSession {
 private readonly entries=new Map<string,Entry>();
 private readonly listeners=new Set<()=>void>();
 private pending=false;
 private epoch=0;
 constructor(private readonly api:ManualQuestionApi,private readonly allowed:()=>boolean=()=>true,private readonly onInvalidated:(source:QuestionSource)=>void=()=>{}){}
 subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn);};};
 getSnapshot=()=>this.epoch;
 private emit(){this.epoch++;for(const fn of this.listeners)fn();}
 private current(s:QuestionSource):Entry{let e=this.entries.get(key(s));if(!e){e={mode:'excerpt',contextText:'',preview:null,notice:''};this.entries.set(key(s),e);}return e;}
 entry(s:QuestionSource):Entry{return structuredClone(this.current(s));}
 restoreInput(s:QuestionSource,mode:'excerpt'|'context',contextText:string){if(!this.available())return false;const old=this.current(s).preview;if(old)this.revoke(old.previewId);this.set(s,{mode,contextText,preview:null,notice:'已恢复问题范围；原复制确认已失效，没有自动复制。'});return true;}
 get busy(){return this.pending;}
 prepareLeave(){return!this.pending;}
 private available(){return!this.pending&&this.allowed();}
 private set(s:QuestionSource,patch:Partial<Entry>){this.entries.set(key(s),{...this.current(s),...patch});this.emit();}
 private revoke(id:string){try{void this.api.revokeManualQuestion({previewId:id}).catch(()=>{});}catch{/* A retired token is never offered again locally, even if revocation is unconfirmed. */}}
 private clear(s:QuestionSource){this.onInvalidated(s);const old=this.current(s).preview;if(old)this.revoke(old.previewId);this.set(s,{preview:null,notice:''});}
 invalidate(s:QuestionSource){if(this.available())this.clear(s);}
 update(s:QuestionSource,patch:Partial<Pick<Entry,'mode'|'contextText'>>){
  if(!this.available())return;
  const previous=this.current(s),mode=patch.mode??previous.mode;
  if(mode!=='excerpt'&&mode!=='context')return;
  this.clear(s);
  this.set(s,{mode,contextText:mode==='excerpt'?'':patch.contextText??previous.contextText});
 }
 async prepare(source:QuestionSource,question:string){
  if(!this.available())return;
  const s={...source},entry=this.entry(s),q=question.trim();
  if(!q){this.set(s,{notice:'先填写你想问的问题。'});return;}
  if(entry.mode==='context'&&!entry.contextText.trim()){this.set(s,{notice:'先填写并裁剪自选上下文，再预览。'});return;}
  this.clear(s);this.pending=true;this.emit();
  try{
   const result=await this.api.prepareManualQuestion({...s,question:q,mode:entry.mode,contextText:entry.mode==='context'?entry.contextText:''});
   if(result.status!=='preview'){this.set(s,{notice:result.message});return;}
   const p=structuredClone(result.preview);
   if(!p||key(p.source)!==key(s)||!/^mq_[A-Za-z0-9_-]+$/.test(p.previewId)||typeof p.text!=='string'||!p.text||p.text.length>524288||!sha(p.textSha256)||!sha(p.anchorSha256)||!p.sourceCommitId||!p.fileName||p.scope?.mode!==entry.mode||p.scope.includesUserContext!==(entry.mode==='context')||p.scope.includesSelectedExcerpt!==true||p.scope.includesOriginalFile!==false||p.scope.includesOtherNotes!==false)throw Error('Unexpected preview receipt');
   const bytes=new TextEncoder().encode(p.text),digest=await crypto.subtle.digest('SHA-256',bytes);
   if(Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')!==p.textSha256)throw Error('Preview text hash mismatch');
   this.set(s,{preview:structuredClone(p),notice:'请核对下方完整文字。点击复制后，仍需你在网页粘贴并发送。'});
  }catch{this.set(s,{notice:'预览回执未确认，尚未复制。请明确重试。'});}
  finally{this.pending=false;this.emit();}
 }
 async copy(source:QuestionSource){
  if(!this.available())return;
  const s={...source},p=this.entry(s).preview;
  if(!p){this.set(s,{notice:'先预览并核对待复制的完整文字。'});return;}
  this.pending=true;this.emit();
  try{
   const result=await this.api.copyManualQuestion({previewId:p.previewId,expectedTextSha256:p.textSha256});
   if(result.status==='copied'){
    if(result.previewId!==p.previewId||result.textSha256!==p.textSha256)throw Error('Wrong copy receipt');
    this.set(s,{notice:'已复制预览文本，尚未发送。请到目标网页粘贴、核对并自行发送。'});
   }else{
    if(['MANUAL_SOURCE_CHANGED','MANUAL_PREVIEW_REQUIRED','MANUAL_CLOSED'].includes(result.code))this.clear(s);
    this.set(s,{notice:result.message});
   }
  }catch{this.set(s,{notice:'复制回执未确认；软件没有自动重试或发送。可用同一预览明确重试。'});}
  finally{this.pending=false;this.emit();}
 }
}

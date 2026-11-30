import {CITATION_KEY_CONFLICT} from '../../shared/citation-key';
import{BibliographyRecoveryClient}from'./BibliographyRecoveryClient';
import{BibliographyRecoveryRecordSchema,bibliographyRecoveryKey,type BibliographyForm,type BibliographyRecoveryIdentity,type BibliographyRecoveryRecord,type BibliographyRecoveryEntry}from'../../shared/bibliography-recovery-api';
import{BibliographyFormSchema}from'../../shared/bibliography-recovery-api';
import type{BibliographyExportFormat}from'../../shared/bibliography-interchange';
import type{BibliographySaveInput}from'../../shared/bibliography-api';
import type{ReferenceDetails}from'../../shared/reference-details';
import{normalizeBibliography,type BibliographyApi,type BibliographyRecord,type BibliographyExportResult}from'../../shared/bibliography-api';
import{LocalReadTimeout,withLocalReadDeadline}from'../async/local-read-deadline';
export type{BibliographyForm}from'../../shared/bibliography-recovery-api';
export type BibliographyEntry={id:string;record?:BibliographyRecord;draft:BibliographyForm;dirty:boolean;composing:boolean;busy:'loading'|'saving'|'exporting'|null;latest?:BibliographyRecord;readOnly:boolean;message:string;generation:number;pendingSave?:BibliographySaveInput;pendingDraft?:BibliographyForm;recoveryIdentity?:BibliographyRecoveryIdentity;recoveryGeneration?:number;persistedGeneration?:number};
const detailsForm=(details?:ReferenceDetails|null)=>({referenceType:details?.type??'document',volume:details?.volume??'',issue:details?.issue??'',pages:details?.pages??'',publisher:details?.publisher??'',publisherPlace:details?.publisher_place??'',url:details?.url??'',accessedDate:details?.accessed_date??'',...(details?.citation_key?{citationKey:details.citation_key}:{})});
const empty=():BibliographyForm=>({title:'',authors:'',year:'',venue:'',doi:'',...detailsForm()});
const form=(r:BibliographyRecord):BibliographyForm=>({title:r.fields.title,authors:r.fields.authors.join('\n'),year:r.fields.year===null?'':String(r.fields.year),venue:r.fields.venue??'',doi:r.fields.doi??'',...detailsForm(r.fields.details)});
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
/** Window-local edit buffers. Canonical data is owned only by the main-process paper entity. */
export class BibliographyEditor{
 private readonly initialLoads=new Set<string>();
 private entries=new Map<string,BibliographyEntry>();private listeners=new Set<()=>void>();private leaveOwner:string|null=null;private state={activeId:'',version:0,notice:'',leaving:false};
 constructor(private readonly api:BibliographyApi){if(api.loadBibliographyRecovery&&api.commitBibliographyRecovery){this.recovery=new BibliographyRecoveryClient({loadBibliographyRecovery:()=>api.loadBibliographyRecovery!(),commitBibliographyRecovery:r=>api.commitBibliographyRecovery!(r)});this.recovery.subscribe(()=>this.publish());void this.recovery.load();}}
 private recovery?:BibliographyRecoveryClient;
 private readonly writerId='bibwriter_'+crypto.randomUUID().replaceAll('-','');
 private timers=new Map<string,ReturnType<typeof setTimeout>>();
 private recoveryJobs=new Map<string,Promise<boolean>>();
 private scheduleRecovery(id:string){if(!this.recovery)return;const old=this.timers.get(id);if(old)clearTimeout(old);this.timers.set(id,setTimeout(()=>{this.timers.delete(id);void this.flushRecovery(id);},250));}
 recoveryState=()=>this.recovery?.getSnapshot();
 recoveryCandidates(id:string):BibliographyRecoveryEntry[]{const e=this.entry(id);if(!this.recovery||!e?.record)return[];return this.recovery.getSnapshot().entries.filter(x=>{const i=x.record.identity,r=e.record!;return i.paperVersionId===id&&i.paperId===r.paperId&&i.readingSha256===r.readingSha256&&(!e.recoveryIdentity||bibliographyRecoveryKey(i)!==bibliographyRecoveryKey(e.recoveryIdentity));});}
 recover(id:string,candidate:BibliographyRecoveryEntry){const e=this.entry(id);if(!this.recovery||!e?.record||e.dirty||e.busy||e.composing||this.state.leaving)return false;const valid=BibliographyRecoveryRecordSchema.safeParse(candidate.record);if(!valid.success)return false;const known=this.recovery.getSnapshot().entries.find(x=>bibliographyRecoveryKey(x.record.identity)===bibliographyRecoveryKey(candidate.record.identity)&&x.generation===candidate.generation);if(!known||!same(known,candidate))return false;const r=candidate.record,i=r.identity,latest=e.record;if(i.paperVersionId!==id||i.paperId!==latest.paperId||i.readingSha256!==latest.readingSha256)return false;this.set(id,{record:structuredClone(r.base),draft:structuredClone(r.draft),dirty:!same(r.draft,form(r.base)),pendingSave:r.pending?structuredClone(r.pending):undefined,pendingDraft:r.pending?structuredClone(r.submittedDraft??form({...r.base,fields:r.pending.fields})):undefined,latest:same(latest,r.base)?undefined:latest,recoveryIdentity:structuredClone(i),recoveryGeneration:candidate.generation,persistedGeneration:e.generation+1,generation:e.generation+1,message:r.pending?'已恢复原未确认提交与后续输入。先重试原请求，再核对新修订。':'已恢复本地稿，尚未写入正式书目；最新修订不同则需核对。'});return true;}
 async retryRecovery(id:string){if(!this.recovery)return true;const retried=await this.recovery.retry();return retried.ok?this.flushRecovery(id):false;}
 async flushRecovery(id:string):Promise<boolean>{if(!this.recovery)return true;const timer=this.timers.get(id);if(timer){clearTimeout(timer);this.timers.delete(id);}const before=this.recoveryJobs.get(id)??Promise.resolve(true);const job=before.then(()=>this.persistRecoveryNow(id),()=>this.persistRecoveryNow(id));this.recoveryJobs.set(id,job);try{return await job;}finally{if(this.recoveryJobs.get(id)===job)this.recoveryJobs.delete(id);}}
 private async persistRecoveryNow(id:string):Promise<boolean>{const e=this.entry(id),client=this.recovery;if(!client||!e?.record)return true;const previous=e.recoveryIdentity,previousGeneration=e.recoveryGeneration;
  if(!e.dirty&&!e.pendingSave&&!e.latest){if(previous&&previousGeneration){const removed=await client.remove(previous,previousGeneration);if(!removed.ok)return false;const current=this.entry(id);if(current?.recoveryIdentity&&bibliographyRecoveryKey(current.recoveryIdentity)===bibliographyRecoveryKey(previous))this.set(id,{recoveryIdentity:undefined,recoveryGeneration:undefined,persistedGeneration:current.generation});}return true;}
  const generation=e.generation,base=structuredClone(e.record),identity:BibliographyRecoveryIdentity={writerId:previous?.writerId??this.writerId,paperId:base.paperId,paperVersionId:base.paperVersionId,readingSha256:base.readingSha256,baseRevision:base.revision},record:BibliographyRecoveryRecord={identity,base,draft:structuredClone(e.draft),pending:e.pendingSave?structuredClone(e.pendingSave):null,...(e.pendingDraft?{submittedDraft:structuredClone(e.pendingDraft)}:{}),updatedAt:new Date().toISOString()};const result=await client.persist(record);if(!result.ok)return false;this.set(id,{recoveryIdentity:identity,recoveryGeneration:result.generation,persistedGeneration:generation});if(previous&&previousGeneration&&bibliographyRecoveryKey(previous)!==bibliographyRecoveryKey(identity)){if(!(await client.remove(previous,previousGeneration)).ok)return false;}return true;
 }

 subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn);};};
 getSnapshot=()=>this.state;
 entry=(id:string)=>this.entries.get(id);
 private publish(notice=this.state.notice){this.state={...this.state,version:this.state.version+1,notice};for(const fn of this.listeners)fn();}
 private set(id:string,patch:Partial<BibliographyEntry>){const old=this.entries.get(id);if(!old)return;this.entries.set(id,{...old,...patch});this.publish();}
 async activate(id:string){
  if(this.state.leaving)return;
  this.state={...this.state,activeId:id};
  if(this.entries.has(id)){this.publish();return;}
  this.initialLoads.add(id);
  this.entries.set(id,{id,draft:empty(),dirty:false,composing:false,busy:null,readOnly:false,message:'',generation:0});
  this.publish();
  try{if(this.recovery)await this.recovery.load();await this.refresh(id);}
  finally{this.initialLoads.delete(id);this.publish();}
 }
 async refresh(id:string){const old=this.entry(id);if(this.state.leaving||!old||old.busy||old.composing)return;this.set(id,{busy:'loading'});try{const r=await withLocalReadDeadline(()=>this.api.readBibliography({paperVersionId:id})),current=this.entry(id)!;if(r.status!=='ready'){this.set(id,{readOnly:r.status==='read_only',message:r.message});return;}if(r.record.paperVersionId!==id)throw Error('Wrong paper response');if(current.dirty){this.set(id,{latest:r.record,readOnly:false,message:'已读取最新记录；本地输入仍保留，核对后再继续。'});}else this.set(id,{record:r.record,draft:form(r.record),latest:undefined,readOnly:false,generation:same(current.record,r.record)?current.generation:current.generation+1,message:r.citationKeyWarning??'人工录入，尚未核实来源。'});}catch(error){this.set(id,{message:error instanceof LocalReadTimeout?'书目读取超时，原记录和本地输入保持；请明确重试读取。':'读取未确认，原记录和本地输入保持，请重试。'});}finally{this.set(id,{busy:null});}}
 edit(id:string,key:keyof BibliographyForm,value:string){const e=this.entry(id);if(this.state.leaving||!e?.record||e.readOnly||e.busy==='loading')return;const draft={...e.draft,[key]:value};this.set(id,{draft,generation:e.generation+1,dirty:!same(draft,form(e.record)),message:'本窗口有未保存输入，请保存后再退出。'});this.scheduleRecovery(id);}
 /** A preview is tied to the exact local draft generation. Merge once, then use
  * the existing recovery journal and canonical CAS; never submit from the parser. */
 applyImport(id:string,raw:Partial<BibliographyForm>,expectedGeneration:number):boolean{
  const e=this.entry(id),parsed=BibliographyFormSchema.partial().safeParse(raw);
  if(this.state.leaving||!e?.record||e.readOnly||e.busy||e.composing||e.pendingSave||e.latest||e.generation!==expectedGeneration||!parsed.success||!Object.keys(parsed.data).length)return false;
  const draft={...e.draft,...parsed.data};this.set(id,{draft,generation:e.generation+1,dirty:!same(draft,form(e.record)),message:'已填入所选字段，尚未提交；请核对当前论文与书目，再保存。'});this.scheduleRecovery(id);return true;
 }
 composition(id:string,value:boolean){if(this.state.leaving&&value)return;if(this.entry(id))this.set(id,{composing:value});}
 async save(id:string){const e=this.entry(id);if(this.state.leaving||!e?.record||e.busy||e.composing||e.readOnly)return;if(e.latest&&!e.pendingSave){this.set(id,{message:'请先核对最新记录，再选择继续编辑或采用它。'});return;}if(!e.dirty&&!e.pendingSave)return;
  let fields=e.pendingSave?.fields;if(!fields)try{const year=e.draft.year.trim();if(year&&!/^\d{4}$/.test(year))throw Error('Year');fields=normalizeBibliography({title:e.draft.title,authors:e.draft.authors.split(/\r?\n/).map(s=>s.trim()).filter(Boolean),year:year?Number(year):null,venue:e.draft.venue||null,doi:e.draft.doi||null,...(e.draft.referenceType!=='document'||[e.draft.volume,e.draft.issue,e.draft.pages,e.draft.publisher,e.draft.publisherPlace,e.draft.url,e.draft.accessedDate,e.draft.citationKey??''].some(x=>x.trim())?{details:{version:1,type:e.draft.referenceType,volume:e.draft.volume.trim()||null,issue:e.draft.issue.trim()||null,pages:e.draft.pages.trim()||null,publisher:e.draft.publisher.trim()||null,publisher_place:e.draft.publisherPlace.trim()||null,url:e.draft.url.trim()||null,accessed_date:e.draft.accessedDate.trim()||null,...(e.draft.citationKey?.trim()?{citation_key:e.draft.citationKey.trim()}:{})}}:e.record.fields.details?{details:null}:{})});}catch{this.set(id,{message:'请检查题名、作者、年份、DOI、网址和真实访问日期；输入未丢弃。'});return;}

  const generation=e.generation,hadPending=Boolean(e.pendingSave),request=e.pendingSave??{paperVersionId:id,expectedRevision:e.record.revision,fields:fields!},canReplaceDraft=!hadPending||same(e.draft,e.pendingDraft??form({...e.record,fields:request.fields}));this.set(id,{busy:'saving',pendingSave:structuredClone(request),pendingDraft:e.pendingDraft??structuredClone(e.draft)});
  try{
   if(this.recovery&&!await this.flushRecovery(id)){this.set(id,{message:'原提交请求尚未可靠写盘，未开始正式保存；输入保留，请重试恢复稿。'});return;}
   const result=await this.api.saveBibliography(structuredClone(request)),current=this.entry(id)!;
   if(result.status==='saved'||result.status==='already_applied'){
    if(result.record.paperVersionId!==id||result.record.paperId!==e.record.paperId||result.record.readingSha256!==e.record.readingSha256)throw Error('Wrong paper response');
    if(!same(form(result.record),form({...result.record,fields:request.fields}))){this.set(id,{latest:result.record,pendingSave:undefined,pendingDraft:undefined,message:'原提交已经确认，但现在已有其他修订；本地稿保持，请核对。'});return;}
    const draft=current.generation===generation&&canReplaceDraft?form(result.record):current.draft,dirty=!same(draft,form(result.record));this.set(id,{record:result.record,draft,dirty,latest:undefined,pendingSave:undefined,pendingDraft:undefined,message:dirty?'刚才的提交已保存，之后输入仍保留为恢复稿。':'书目信息已保存；人工录入内容尚未核实。'});
   }else if(result.status==='conflict')this.set(id,{latest:result.current,pendingSave:undefined,pendingDraft:undefined,message:'另一窗口已修改。您的本地稿保留，请核对最新记录。'});
   else if(result.status==='error'||result.status==='read_only')this.set(id,{readOnly:result.status==='read_only',message:result.message,...(result.status==='error'&&result.code===CITATION_KEY_CONFLICT?{pendingSave:undefined,pendingDraft:undefined}:{})});
  }catch{this.set(id,{message:'保存回执未确认，原请求与本地输入保留；重试仍使用原请求。'});}finally{if(this.recovery)await this.flushRecovery(id);this.set(id,{busy:null});}
 }
 rebase(id:string){const e=this.entry(id);if(this.state.leaving||!e?.latest||e.busy||e.composing||e.pendingSave)return false;const record=e.latest;this.set(id,{record,latest:undefined,dirty:!same(e.draft,form(record)),generation:e.generation+1,message:'已使用最新修订作为基线；表单输入保持，请完成核对后保存。'});this.scheduleRecovery(id);return true;}
 discard(id:string,expectedGeneration?:number){const e=this.entry(id),record=e?.latest??e?.record;if(this.state.leaving||!e||!record||e.busy||e.composing||e.pendingSave||expectedGeneration!==undefined&&expectedGeneration!==e.generation)return false;this.set(id,{record,draft:form(record),dirty:false,latest:undefined,pendingSave:undefined,pendingDraft:undefined,generation:e.generation+1,message:'已明确放弃本地输入，显示已提交记录。'});void this.flushRecovery(id);return true;}
 isLeaveReady=()=>!this.leaveOwner&&this.initialLoads.size===0&&![...this.entries.values()].some(e=>e.dirty||e.latest||e.pendingSave||e.composing||e.busy);
 prepareLeave(){const pending=this.initialLoads.size>0||[...this.entries.values()].some(e=>e.dirty||e.latest||e.pendingSave||e.composing||e.busy);if(pending)this.publish('还有未保存书目输入、冲突或进行中操作。请在工具与资料中保存、核对或明确放弃，再继续。');else if(this.state.notice)this.publish('');return!pending;}
 beginLeave(owner='navigation'){if(this.leaveOwner||!this.prepareLeave())return false;this.leaveOwner=owner;this.state={...this.state,leaving:true};this.publish();return true;}
 cancelLeave(owner='navigation'){if(this.leaveOwner!==owner)return;this.leaveOwner=null;this.state={...this.state,leaving:false};this.publish();}
 async export(id:string,format:BibliographyExportFormat='csl-json'):Promise<BibliographyExportResult|undefined>{const e=this.entry(id);if(this.state.leaving||!e?.record||e.busy||e.composing||e.dirty||e.latest||e.readOnly){if(e)this.set(id,{message:'只导出已提交记录，请先保存或处理本地输入。'});return;}this.set(id,{busy:'exporting'});try{const result=await this.api.exportBibliography({paperVersionId:id,...(format==='csl-json'?{}:{format})});this.set(id,{message:result.status==='saved'?'已另存已提交 '+(format==='csl-json'?'CSL JSON':format==='bibtex'?'BibTeX':'RIS')+'；这是书目数据，不是参考文献样式排版。':result.status==='cancelled'?'已取消另存，记录保持。':result.message});return result;}catch{this.set(id,{message:'另存未确认，原记录保持，请重试。'});}finally{this.set(id,{busy:null});}}
}

import type{AiReadingApi,AiCandidate,AiExportRequest,AiAdoptResult}from'../../shared/ai-reading-api';
type Source={paperVersionId:string;assetSha256:string};type Adopted=Extract<AiAdoptResult,{status:'adopted'|'already_adopted'}>;
type Entry={kind:'skim'|'deep';instruction:string;request:AiExportRequest|null;directory:string;candidate:AiCandidate|null;adopted:Adopted|null;unconfirmed:boolean;notice:string};
const key=(s:Source)=>s.paperVersionId+'/'+s.assetSha256;
/** State lives outside the sidebar lifetime and is partitioned by exact paper source. */
export class AiReadingSession{
 private entries=new Map<string,Entry>();private listeners=new Set<()=>void>();private epoch=0;private owner:string|null=null;private pending=false;
 constructor(private readonly api:AiReadingApi){}
 subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn);};};getSnapshot=()=>this.epoch;
 private emit(){this.epoch++;for(const fn of this.listeners)fn();}entry(s:Source):Entry{let value=this.entries.get(key(s));if(!value){value={kind:'skim',instruction:'',request:null,directory:'',candidate:null,adopted:null,unconfirmed:false,notice:''};this.entries.set(key(s),value);}return value;}
 private set(s:Source,p:Partial<Entry>){this.entries.set(key(s),{...this.entry(s),...p});this.emit();}
 get busy(){return this.pending;}get leaving(){return this.owner!==null;}
 prepareLeave(){return!this.pending&&![...this.entries.values()].some(e=>e.unconfirmed);}
 beginLeave(owner:string){if(this.owner||!this.prepareLeave())return false;this.owner=owner;this.emit();return true;}
 cancelLeave(owner:string){if(this.owner===owner){this.owner=null;this.emit();}}
 private available(){return!this.pending&&!this.owner&&![...this.entries.values()].some(e=>e.unconfirmed);}
 update(s:Source,patch:Partial<Pick<Entry,'kind'|'instruction'>>){if(!this.available())return;this.set(s,{...patch,request:null,directory:''});}
 reset(s:Source){if(!this.available())return;const prior=this.entry(s);this.set(s,{request:null,candidate:null,adopted:null,directory:'',notice:'已开始新的任务；已有任务包和已提交成果保留。',kind:prior.kind,instruction:prior.instruction});}
 async export(s:Source){if(!this.available())return;let entry=this.entry(s);if(!entry.request){this.set(s,{request:{...s,kind:entry.kind,instruction:entry.instruction,requestId:'air_'+crypto.randomUUID().replaceAll('-','')}});entry=this.entry(s);}this.pending=true;this.emit();try{const r=await this.api.exportAiReading(entry.request!);if(r.status==='exported')this.set(s,{directory:r.directory,notice:'任务包已导出。把其中 PDF、task.json 和 prompt.md 交给你选择的 AI；本软件尚未发送。'});else this.set(s,{notice:r.status==='cancelled'?'已取消目录选择，原文件保持。':r.message});}catch{this.set(s,{notice:'导出回执暂未确认，重试会保留同一任务标识。'});}finally{this.pending=false;this.emit();}}
 async preview(s:Source){if(!this.available())return;this.pending=true;this.emit();try{const r=await this.api.previewAiReading(s);if(r.status==='preview'){if(r.candidate.source.paperVersionId!==s.paperVersionId||r.candidate.source.assetSha256!==s.assetSha256)throw Error('Preview source mismatch');this.set(s,{candidate:r.candidate,adopted:null,notice:'仅供预览，尚未写入正文。请核对后保存为独立成果。'});}else this.set(s,{notice:r.status==='cancelled'?'已取消选择；上次预览仍保留。':r.message});}catch{this.set(s,{notice:'结果预览尚未确认，上次候选和原文件保持。'});}finally{this.pending=false;this.emit();}}
 async adopt(s:Source,onAdopted:(r:Adopted)=>Promise<void>){const entry=this.entry(s);if(this.pending||this.owner||!entry.candidate||entry.adopted&&!entry.unconfirmed)return;if([...this.entries].some(([k,e])=>k!==key(s)&&e.unconfirmed))return;const candidate=entry.candidate;this.pending=true;this.emit();try{const r=await this.api.adoptAiReading({candidateId:candidate.candidateId,expectedRevision:candidate.storeRevision,confirmed:true});
  if(r.status==='adopted'||r.status==='already_adopted'){if(r.paperVersionId!==s.paperVersionId||r.kind!==candidate.kind||!r.noteId||!r.artifactId)throw Error('Adoption receipt mismatch');this.set(s,{adopted:r});try{await onAdopted(r);}catch{this.set(s,{unconfirmed:true,notice:'独立成果已保存，目录刷新尚未确认。请保留同一候选重试。'});return;}this.set(s,{unconfirmed:false,notice:'已保存为独立'+(r.kind==='skim'?'粗读':'细读')+'成果；内容仍为 AI 候选、未核验。可从论文成果目录打开。'});}
  else if('message'in r){const unconfirmed=r.status==='error'&&!['AI_PREVIEW_REQUIRED','AI_REQUEST_SCOPE_MISMATCH','AI_SOURCE_MISMATCH','AI_EVIDENCE_MISMATCH','AI_RESULT_ALREADY_ADOPTED','AI_BODY_PARAGRAPH_LIMIT'].includes(r.code);this.set(s,{unconfirmed,notice:r.message+(unconfirmed?' 请用同一候选重试确认。':' 请重新选择结果预览核对。')});}else throw Error('Unknown adoption receipt');
 }catch{this.set(s,{unconfirmed:true,notice:'采用回执未确认，候选和原请求保留。请重试后再关闭，避免重复创建。'});}finally{this.pending=false;this.emit();}}
}

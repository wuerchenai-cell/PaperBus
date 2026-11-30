import type {AiMapUiApi,AiMapUiPreviewResult,AiMapUiAdoptResult,ExportAiMapTaskRequest,AdoptAiMapRequest} from '../../shared/ai-map-ui-api';
import {ExportAiMapTaskSchema} from '../../shared/ai-map-ui-api';
import {AiMapCandidateSchema,AiMapTaskSchema} from '../../shared/ai-map-exchange';
import {AiPaperMapSchema} from '../../shared/ai-map-canonical';
import type {EvidenceMapGenerationApi} from '../../shared/evidence-map-generation-api';
import type {EvidenceRecord} from '../../shared/evidence-api';
type Source={paperVersionId:string;assetSha256:string};
type Preview=Extract<AiMapUiPreviewResult,{status:'preview'}>;type Adopted=Extract<AiMapUiAdoptResult,{status:'adopted'|'already_adopted'}>;type Unknown='export'|'adopt'|null;
export type AiMapSaved=Adopted;
type Entry={instruction:string;evidenceIds:string[];items:EvidenceRecord[];unavailable:{id:string;reason:string}[];loaded:boolean;writable:boolean;request:ExportAiMapTaskRequest|null;directory:string;preview:Preview|null;candidate:Preview['candidate']|null;adoptRequest:AdoptAiMapRequest|null;adopted:Adopted|null;unconfirmed:Unknown;needsPreview:boolean;notice:string};
const key=(s:Source)=>s.paperVersionId+'/'+s.assetSha256,sha=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s),copy=<T,>(x:T):T=>structuredClone(x);
const definiteExport=new Set(['AI_MAP_INVALID_REQUEST']),definiteAdopt=new Set(['AI_MAP_INVALID_REQUEST','AI_MAP_PREVIEW_REQUIRED','AI_MAP_RESULT_ALREADY_ADOPTED','STALE_REVISION','AI_MAP_SOURCE_ADVANCED','AI_MAP_SCOPE_MISMATCH']);
/** Source-partitioned state outlives the sidebar. Uncertain I/O only retries its original envelope. */
export class AiMapSession {
 private entries=new Map<string,Entry>();private listeners=new Set<()=>void>();private epoch=0;private owner:string|null=null;private pending=false;
 constructor(private readonly api:AiMapUiApi&Pick<EvidenceMapGenerationApi,'previewEvidenceMap'>){}
 subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn);};};getSnapshot=()=>this.epoch;
 private emit(){this.epoch++;for(const f of this.listeners)f();}
 entry(s:Source):Entry{let e=this.entries.get(key(s));if(!e){e={instruction:'',evidenceIds:[],items:[],unavailable:[],loaded:false,writable:false,request:null,directory:'',preview:null,candidate:null,adoptRequest:null,adopted:null,unconfirmed:null,needsPreview:false,notice:''};this.entries.set(key(s),e);}return e;}
 private set(s:Source,patch:Partial<Entry>){this.entries.set(key(s),{...this.entry(s),...patch});this.emit();}
 get busy(){return this.pending;}get leaving(){return this.owner!==null;}
 prepareLeave(){return!this.pending&&![...this.entries.values()].some(e=>e.unconfirmed);}
 beginLeave(owner:string){if(this.owner||!this.prepareLeave())return false;this.owner=owner;this.emit();return true;}
 cancelLeave(owner:string){if(this.owner===owner){this.owner=null;this.emit();}}
 private available(s:Source,operation?:Unknown){return!this.pending&&!this.owner&&![...this.entries].some(([k,e])=>e.unconfirmed&&(k!==key(s)||e.unconfirmed!==operation));}
 private async prepare(s:Source,op:Unknown,prepare?:()=>Promise<boolean>){if(!this.available(s,op))return false;try{if(prepare&&!await prepare())return false;}catch{this.set(s,{notice:'保存准备尚未确认，当前任务与候选保留。'});return false;}return this.available(s,op);}
 update(s:Source,patch:Partial<Pick<Entry,'instruction'|'evidenceIds'>>){if(!this.available(s)||this.entry(s).request)return;this.set(s,copy(patch));}
 reset(s:Source){if(!this.available(s))return;this.set(s,{request:null,directory:'',preview:null,candidate:null,adoptRequest:null,adopted:null,needsPreview:false,notice:'已开始新任务，已导出的包和已保存的图保留。'});}
 async loadEvidence(s:Source){if(!this.available(s))return;this.pending=true;this.emit();try{const r=await this.api.previewEvidenceMap(copy(s));if(r.status==='error'){this.set(s,{notice:r.message});return;}if(r.paperVersionId!==s.paperVersionId||r.assetSha256!==s.assetSha256||r.items.some(e=>e.anchor.paper_version_id!==s.paperVersionId||e.anchor.asset_sha256!==s.assetSha256))throw Error('Evidence scope mismatch');this.set(s,{items:copy(r.items.filter(e=>e.lifecycle==='active')),unavailable:copy(r.unavailable),loaded:true,writable:r.status==='ready',notice:r.status==='read_only'?'当前来源只读，不能导出新任务。':''});}catch{this.set(s,{notice:'摘录读取未确认，原选择保留，请稍后刷新。'});}finally{this.pending=false;this.emit();}}
 async export(s:Source,onPrepare?:()=>Promise<boolean>){
  if(!await this.prepare(s,'export',onPrepare))return;let entry=this.entry(s);
  if(!entry.request){const ids=new Set(entry.items.map(e=>e.id)),parsed=ExportAiMapTaskSchema.safeParse({...s,evidenceIds:entry.evidenceIds,instruction:entry.instruction,requestId:'aim_'+crypto.randomUUID().replaceAll('-','')});if(!entry.loaded||!entry.writable||!parsed.success||entry.evidenceIds.some(id=>!ids.has(id))){this.set(s,{notice:'请选择 1–200 条可用摘录，并填写本次任务指令。'});return;}this.set(s,{request:copy(parsed.data)});entry=this.entry(s);}
  const original=copy(entry.request!),wasUnknown=entry.unconfirmed==='export';this.pending=true;this.emit();
  try{const r=await this.api.exportAiMapTask(copy(original));if(r.status==='exported'){const parsed=AiMapTaskSchema.safeParse(r.request);if(!parsed.success||!sha(r.taskSha256)||!sha(r.sourceCommitSha256))throw Error('Invalid export receipt');const t=parsed.data;if(t.request_id!==original.requestId||t.paper_version_id!==s.paperVersionId||t.asset_sha256!==s.assetSha256||t.instruction!==original.instruction||JSON.stringify(t.evidence.map(e=>e.id))!==JSON.stringify(original.evidenceIds)||!r.directory)throw Error('Export receipt mismatch');this.set(s,{directory:r.directory,unconfirmed:null,notice:'任务包已导出。请手动交给外部 Agent；本软件尚未发送。'});}
   else if(r.status==='cancelled')this.set(s,{notice:wasUnknown?'已取消选择，原导出回执仍未确认，请继续重试原任务。':'已取消目录选择，原任务参数保留。'});
   else this.set(s,{unconfirmed:definiteExport.has(r.code)?null:'export',notice:r.message+(definiteExport.has(r.code)?' 原任务保留。':' 导出回执未确认，请重试原任务。')});
  }catch{this.set(s,{unconfirmed:'export',notice:'导出回执未确认。原任务与证据顺序已保留，请重试原任务。'});}finally{this.pending=false;this.emit();}
 }
 async preview(s:Source,onPrepare?:()=>Promise<boolean>){
  if(!await this.prepare(s,null,onPrepare))return;this.pending=true;this.emit();try{const r=await this.api.previewAiMapResult(copy(s));if(r.status==='preview'){const parsed=AiMapCandidateSchema.safeParse(r.candidate),p=parsed.success?parsed.data.provenance:null;if(!p||p.paper_version_id!==s.paperVersionId||p.asset_sha256!==s.assetSha256||p.task_sha256!==r.taskSha256||p.result_sha256!==r.resultSha256||!/^aimp_[a-f0-9]{64}$/.test(r.previewToken)||!Number.isInteger(r.currentRevision)||r.currentRevision<1||!sha(r.sourceCommitSha256))throw Error('Preview source mismatch');const value=copy(r);this.set(s,{preview:value,candidate:value.candidate,adoptRequest:null,adopted:null,needsPreview:false,notice:'仅供预览，尚未保存为独立图。请核对来源和关系理由。'});}else this.set(s,{notice:r.status==='cancelled'?'已取消选择，上次候选预览保留。':r.message});}catch{this.set(s,{notice:'结果预览未确认，上次候选和原 JSON 保留。'});}finally{this.pending=false;this.emit();}
 }
 async adopt(s:Source,onAdopted:(saved:Adopted)=>Promise<void>,onPrepare?:()=>Promise<boolean>){
  const before=this.entry(s);if(!before.preview||before.needsPreview||before.adopted&&!before.unconfirmed)return;if(!await this.prepare(s,'adopt',onPrepare))return;const entry=this.entry(s);if(!entry.preview||entry.needsPreview||entry.adopted&&!entry.unconfirmed)return;
  if(!entry.adoptRequest){const p=entry.preview;this.set(s,{adoptRequest:{requestId:p.candidate.provenance.request_id,taskSha256:p.taskSha256,resultSha256:p.resultSha256,previewToken:p.previewToken,expectedRevision:p.currentRevision,confirmed:true}});}
  const original=copy(this.entry(s).adoptRequest!);this.pending=true;this.emit();try{const r=await this.api.adoptAiMap(copy(original));if(r.status==='adopted'||r.status==='already_adopted'){const m=AiPaperMapSchema.safeParse(r.map);if(!m.success||m.data.paper_version_id!==s.paperVersionId||m.data.asset_sha256!==s.assetSha256||m.data.creation_request_id!==original.requestId||m.data.ai_from.provenance.request_id!==original.requestId||m.data.ai_from.provenance.task_sha256!==original.taskSha256||m.data.ai_from.provenance.result_sha256!==original.resultSha256)throw Error('Adoption receipt mismatch');this.set(s,{adopted:copy(r)});try{await onAdopted(copy(r));}catch{this.set(s,{unconfirmed:'adopt',notice:'独立图已保存，目录刷新未确认。请重试确认原候选。'});return;}this.set(s,{unconfirmed:null,notice:'已保存为独立AI图。可从导图成果目录再开视图；AI 关系仍未核验。'});}
   else if('code'in r){const known=r.status==='conflict'||definiteAdopt.has(r.code);this.set(s,{unconfirmed:known?null:'adopt',needsPreview:known,notice:r.message+(known?' 原候选保留，请明确重新选择结果预览。':' 采用回执未确认，请重试确认原候选。')});}else throw Error('Unknown adoption receipt');
  }catch{this.set(s,{unconfirmed:'adopt',notice:'采用回执未确认。原候选、确认凭据和保存基准已保留，请重试确认原候选。'});}finally{this.pending=false;this.emit();}
 }
}

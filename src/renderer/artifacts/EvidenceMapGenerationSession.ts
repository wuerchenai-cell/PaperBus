import type {ArtifactSource} from '../../shared/paper-artifact-api';
import type {EvidenceMapGenerationApi,EvidenceMapPreview,GenerateEvidenceMapRequest} from '../../shared/evidence-map-generation-api';
import type {MapResult} from '../../shared/map-artifact-api';

type Preview=Extract<EvidenceMapPreview,{status:'ready'|'read_only'}>;
type Saved=Extract<MapResult,{map:unknown}>;
type Entry={preview:Preview|null;selected:string[];request:GenerateEvidenceMapRequest|null;unconfirmed:boolean;needsReview:boolean;notice:string;result:Saved|null};
const key=(s:ArtifactSource)=>s.paperVersionId+'/'+s.assetSha256;
const terminalCodes=new Set(['INVALID_MAP_GENERATION','MAP_GENERATION_SOURCE_MISMATCH','MAP_GENERATION_EVIDENCE_MISMATCH','MAP_GENERATION_REQUEST_REUSE','MAP_GENERATION_UNAVAILABLE','MAP_GENERATION_READ_ONLY','RECOVERY_REVIEW_REQUIRED']);

/** One source owns each preview/request. No automatic rebasing or guessed semantic relations. */
export class EvidenceMapGenerationSession {
 private entries=new Map<string,Entry>();
 private pending=false;
 private owner:string|null=null;
 private listeners=new Set<()=>void>();
 private epoch=0;
 constructor(private readonly api:EvidenceMapGenerationApi){}
 subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn)}};
 getSnapshot=()=>this.epoch;
 private emit(){this.epoch++;for(const fn of this.listeners)fn();}
 entry(s:ArtifactSource):Entry {
  let e=this.entries.get(key(s));
  if(!e){e={preview:null,selected:[],request:null,unconfirmed:false,needsReview:false,notice:'',result:null};this.entries.set(key(s),e);}
  return e;
 }
 private set(s:ArtifactSource,patch:Partial<Entry>){this.entries.set(key(s),{...this.entry(s),...patch});this.emit();}
 get busy(){return this.pending;}
 get leaving(){return this.owner!==null;}
 prepareLeave(){return!this.pending&&![...this.entries.values()].some(e=>e.unconfirmed);}
 beginLeave(owner:string){if(this.owner||!this.prepareLeave())return false;this.owner=owner;this.emit();return true;}
 cancelLeave(owner:string){if(this.owner!==owner)return;this.owner=null;this.emit();}

 async preview(s:ArtifactSource){
  if(this.owner||!this.prepareLeave())return;
  this.pending=true;this.emit();
  try {
   const p=await this.api.previewEvidenceMap(s);
   if(p.status==='error'){this.set(s,{preview:null,request:null,selected:[],needsReview:true,notice:p.message});return;}
   if(p.paperVersionId!==s.paperVersionId||p.assetSha256!==s.assetSha256||!Number.isSafeInteger(p.revision)||p.revision<1||new Set(p.items.map(e=>e.id)).size!==p.items.length||p.items.some(e=>e.anchor.paper_version_id!==s.paperVersionId||e.anchor.asset_sha256!==s.assetSha256))throw Error('Wrong preview source');
   this.set(s,{preview:p,selected:[],request:null,unconfirmed:false,needsReview:false,result:null,notice:p.status==='read_only'?'恢复现场只读保留，确认恢复后再生成。':'已读取规范摘录；请选择 1–200 条。生成保留此预览修订，不会自动推进基准。'});
  }catch{this.set(s,{preview:null,selected:[],request:null,needsReview:true,notice:'摘录预览尚未确认，请重新读取。原摘录和导图保持。'});}
  finally{this.pending=false;this.emit();}
 }

 select(s:ArtifactSource,ids:readonly string[]){
  const e=this.entry(s);
  if(this.owner||!this.prepareLeave()||!e.preview||e.preview.status!=='ready'||e.request||ids.length>200||new Set(ids).size!==ids.length||ids.some(id=>!e.preview!.items.some(item=>item.id===id)))return false;
  this.set(s,{selected:[...ids],notice:'',result:null});return true;
 }

 async generate(s:ArtifactSource,onPrepare:()=>Promise<boolean>,onGenerated:(result:Saved)=>Promise<void>){
  const e=this.entry(s);
  if(this.pending||this.owner||e.needsReview||[...this.entries].some(([k,v])=>k!==key(s)&&v.unconfirmed))return;
  if(!e.request&&(!e.preview||e.preview.status!=='ready'||!e.selected.length)){
   this.set(s,{notice:'先读取本篇摘录并明确选择至少一条，再生成证据图。'});return;
  }
  // Freeze before any await. Preparation can save other edits, but cannot rebase this request.
  const request=e.request??{...s,evidenceIds:[...e.selected],expectedRevision:e.preview!.revision,requestId:'mapgen_'+crypto.randomUUID().replaceAll('-',''),confirmed:true as const};
  this.pending=true;this.emit();let sent=false;
  try {
   if(!await onPrepare()){
    this.set(s,{notice:'尚未开始生成；请先确认笔记、导图和布局保存，再重新读取摘录预览。'});return;
   }
   this.set(s,{request});sent=true;
   const r=await this.api.generateEvidenceMap(request);
   if(r.status==='created'||r.status==='existing'){
    const m=r.map,f='generated_from'in m?m.generated_from:undefined;
    if(m.paper_version_id!==s.paperVersionId||m.asset_sha256!==s.assetSha256||m.creation_request_id!==request.requestId||!m.id||f?.version!==1||f.kind!=='selected_evidence_layout'||f.source_store_revision!==request.expectedRevision||JSON.stringify(f.evidence.map(x=>x.id))!==JSON.stringify(request.evidenceIds))throw Error('Generation receipt mismatch');
    this.set(s,{result:r});
    await onGenerated(r);
    this.set(s,{unconfirmed:false,needsReview:false,notice:'独立证据图已保存。卡片引用原摘录，未自动推断关系；在“导图成果”中打开，可重复放置视图。'});
   }else if('code'in r&&'message'in r){
    const terminal=r.status==='conflict'||terminalCodes.has(r.code);
    this.set(s,{unconfirmed:!terminal,needsReview:terminal,notice:r.message+(terminal?' 请重新读取预览、核对选择后再明确生成。':' 请保持窗口并重试确认原请求。')});
   }else throw Error('Unknown generation receipt');
  }catch{
   this.set(s,{unconfirmed:sent||e.unconfirmed,notice:sent?'生成回执或目录刷新未确认，保留原请求；请重试确认后再关闭。':'准备保存尚未确认，请保留当前草稿并重试。'});
  }finally{this.pending=false;this.emit();}
 }
}

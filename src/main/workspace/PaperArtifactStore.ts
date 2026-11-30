import{createHash}from'node:crypto';import{z}from'zod';import{VaultStore,type Snapshot,type Entity}from'../store/VaultStore';import{CommandService}from'../store/CommandService';
import{ArtifactSourceSchema,RegisterPaperArtifactSchema,PaperArtifactSchema,type ArtifactSource,type RegisterPaperArtifactRequest,type PaperArtifactRecord,type PaperArtifactList,type RegisterPaperArtifactResult,type PaperArtifactFailure}from'../../shared/paper-artifact-api';import{assertJson}from'../../shared/workspace';
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
function fingerprint(r:RegisterPaperArtifactRequest){return hash(JSON.stringify({paperVersionId:r.paperVersionId,assetSha256:r.assetSha256,noteId:r.noteId,kind:r.kind}));}
function fail(error:unknown):PaperArtifactFailure{const code=error instanceof z.ZodError?'INVALID_ARTIFACT_REQUEST':String((error as{code?:string})?.code||(error as Error)?.message||'ARTIFACT_FAILED');return{status:'error',code,message:code==='SOURCE_MISMATCH'?'论文版本与原件摘要不一致，成果未改。':code==='ARTIFACT_READ_ONLY'?'此论文含当前版本无法识别的成果，已保留为只读，请核查版本。':'成果登记或读取尚未确认，原笔记和原记录保留，请核查论文版本后重试。'};}
function sourceOf(state:Snapshot,r:ArtifactSource){const version=state.entities[r.paperVersionId],asset=version&&state.entities[version.asset_id];if(!version||version.entity_type!=='paper_version'||version.lifecycle!=='active'||!asset||asset.entity_type!=='asset')throw Error('PAPER_NOT_AVAILABLE');if(asset.sha256!==r.assetSha256)throw Error('SOURCE_MISMATCH');return{version,asset};}
function checkNote(state:Snapshot,source:ArtifactSource,noteId:string){const note=state.entities[noteId];if(!note||note.entity_type!=='note'||note.lifecycle!=='active')throw Error('NOTE_NOT_AVAILABLE');if(note.note_scope!=='paper'||note.paper_version_id!==source.paperVersionId)throw Error('NOTE_SCOPE_MISMATCH');return note;}
function classify(raw:Entity){const parsed=PaperArtifactSchema.safeParse(raw);return parsed.success?{record:parsed.data,reason:null}:{record:null,reason:raw.schema_version!=='1.0'?'UNSUPPORTED_ARTIFACT_VERSION':'INVALID_ARTIFACT_RECORD'};}
/** Canonical catalog entries reference existing note bodies. Layouts never own it. */
export class PaperArtifactStore{
 private constructor(private readonly vault:VaultStore,private readonly commands:CommandService){}
 static async open(root:string,schema:Record<string,unknown>){const vault=await VaultStore.open(root);return new PaperArtifactStore(vault,new CommandService(vault,schema));}
 async list(raw:unknown):Promise<PaperArtifactList>{
  try{assertJson(raw);const request=ArtifactSourceSchema.parse(raw),state=await this.vault.readSnapshot();sourceOf(state,request);const artifacts:PaperArtifactRecord[]=[],unavailable:{id:string;reason:string}[]=[];
   for(const entity of Object.values(state.entities)){if(entity.entity_type!=='paper_artifact'||entity.paper_version_id!==request.paperVersionId)continue;const parsed=classify(entity);if(!parsed.record){unavailable.push({id:entity.id,reason:parsed.reason!});continue;}if(parsed.record.lifecycle!=='active')continue;try{if(parsed.record.asset_sha256!==request.assetSha256)throw Error('SOURCE_MISMATCH');checkNote(state,request,parsed.record.note_id);artifacts.push(parsed.record);}catch{unavailable.push({id:entity.id,reason:'ARTIFACT_TARGET_MISMATCH'});}}
   artifacts.sort((a,b)=>a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id));return{status:state.recovered?'read_only':'ready',revision:state.revision,artifacts,unavailable,...(state.recovered?{message:'资料库处于恢复快照，成果仅供查看，原文件保留。'}:{})};
  }catch(error){return fail(error);}
 }
 async register(raw:unknown):Promise<RegisterPaperArtifactResult>{
  try{assertJson(raw);const request=RegisterPaperArtifactSchema.parse(raw),state=await this.vault.readSnapshot();if(state.recovered)throw Error('RECOVERY_REVIEW_REQUIRED');sourceOf(state,request);const note=checkNote(state,request,request.noteId),fp=fingerprint(request),all=Object.values(state.entities).filter(e=>e.entity_type==='paper_artifact');
   if(all.some(e=>e.paper_version_id===request.paperVersionId&&!classify(e).record))throw Error('ARTIFACT_READ_ONLY');
   const sameRequest=all.find(e=>e.creation_request_id===request.requestId);if(sameRequest){const parsed=classify(sameRequest);if(!parsed.record||parsed.record.registration_fingerprint!==fp)throw Error('ARTIFACT_REQUEST_REUSE');return{status:'existing',artifact:parsed.record,revision:state.revision};}
   const existing=all.map(e=>classify(e).record).find(e=>e?.lifecycle==='active'&&e.paper_version_id===request.paperVersionId&&e.asset_sha256===request.assetSha256&&e.artifact_kind===request.kind&&e.note_id===request.noteId);if(existing)return{status:'existing',artifact:existing,revision:state.revision};
   const now=new Date().toISOString(),id='pa_'+hash(request.requestId).slice(0,32),artifact=PaperArtifactSchema.parse({schema_version:'1.0',entity_type:'paper_artifact',id,revision:1,created_at:now,updated_at:now,lifecycle:'active',title:note.title,artifact_kind:request.kind,paper_version_id:request.paperVersionId,asset_sha256:request.assetSha256,note_id:request.noteId,creation_request_id:request.requestId,registration_fingerprint:fp});
   const receipt=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:request.expectedRevision,idempotency_key:'artifact_'+hash(request.requestId).slice(0,32),entities:[artifact]});
   if(receipt.status==='applied')return{status:'registered',artifact,revision:(await this.vault.readSnapshot()).revision};
   // A competing identical caller may have committed while this caller waited.
   // Re-read the registered identity; never change its body or CAS baseline.
   if(receipt.status==='conflict'){const latest=await this.vault.readSnapshot(),known=latest.entities[id],parsed=known&&classify(known);if(parsed?.record&&parsed.record.registration_fingerprint===fp)return{status:'existing',artifact:parsed.record,revision:latest.revision};return{status:'conflict',code:receipt.error_code||'ARTIFACT_CONFLICT',message:'资料库修订已变化，本次成果未写入；原笔记保留，请刷新后重试。'};}
   return{status:'error',code:receipt.error_code||'ARTIFACT_FAILED',message:'成果登记尚未确认，原笔记和原记录保留，请重试。'};
  }catch(error){return fail(error);}
 }
}

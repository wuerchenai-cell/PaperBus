/** A21：每篇论文（paper_version）独立的覆盖/质量记录与人工修订历史（原T11前置/A21）。
 * 状态只来自用户明确设定：默认 not_checked，未知不自动降级；“未提供附录”是显式判断，
 * 与“未检查”互不混淆；本服务不做 OCR，也不存在任何行为派生输入。
 * 写入全部经 CommandService（base_revision CAS + 幂等键 + 实体 schema 门禁）。 */
import type{PaperQualityRecord,QualityRevisionEntry,DocumentQualitySnapshot,DocumentQualityListResult,QualityWriteResult,DocumentQualityFailure,SaveQualityRequest,RollbackQualityRequest}from'../../shared/document-quality-api';
import{SaveQualitySchema,RollbackQualitySchema}from'../../shared/document-quality-api';
import{assertJson}from'../../shared/workspace';
import{VaultStore,type Entity,type Snapshot}from'../store/VaultStore';
import{CommandService}from'../store/CommandService';
import{entityValidator}from'../store/EntityValidator';
import{digest,encode,StoreError}from'../store/storage-io';

export class DocumentQualityService{
 private readonly commands:CommandService;private readonly valid:(v:unknown)=>boolean;
 private constructor(private readonly vault:VaultStore,schema:Record<string,unknown>){this.commands=new CommandService(vault,schema);this.valid=entityValidator(schema);}
 static async open(root:string,schema:Record<string,unknown>){return new DocumentQualityService(await VaultStore.open(root),schema);}
 private checked(state:Snapshot){
  if(state.recovered)throw new StoreError('QUALITY_READ_ONLY');
  for(const e of Object.values(state.entities)){
   if(e.entity_type==='paper_quality'){
    if(!this.valid(e))throw new StoreError('QUALITY_READ_ONLY');
    if(!state.entities[e.paper_version_id])throw new StoreError('QUALITY_READ_ONLY');
   }
  }
  return state;
 }
 private target(state:Snapshot,id:string,kind:string){const e=state.entities[id];if(!e||e.entity_type!==kind||e.lifecycle!=='active'||!this.valid(e))throw new StoreError('QUALITY_MISSING_TARGET');return e;}
 private dto(e:Entity):PaperQualityRecord{return{id:e.id,revision:e.revision,paperVersionId:e.paper_version_id,paperId:e.paper_id,assetSha256:e.asset_sha256,textCoverage:e.text_coverage,appendixState:e.appendix_state,notes:e.notes,revisions:e.revisions};}
 private failure(error:unknown):DocumentQualityFailure{const code=(error as{code?:string}).code??'QUALITY_INVALID_INPUT',readonly=code.endsWith('_READ_ONLY');return{status:readonly?'read_only':'error',code,message:readonly?'当前库处于恢复审阅或包含未知质量记录，只读展示，原内容保持。':'质量信息尚未确认保存，请核对状态与论文版本后保留原输入重试。'};}
 async listDocumentQuality():Promise<DocumentQualityListResult>{
  try{
   const s=this.checked(await this.vault.readSnapshot()),snapshot:DocumentQualitySnapshot={storeRevision:s.revision,records:[]};
   for(const e of Object.values(s.entities))if(e.entity_type==='paper_quality'&&e.lifecycle==='active')snapshot.records.push(this.dto(e));
   snapshot.records.sort((a,b)=>a.id.localeCompare(b.id));
   return{status:'ready',snapshot};
  }catch(e){return this.failure(e);}
 }
 private async commit(kind:'paper_quality',id:string,build:(state:Snapshot,prior:Entity|undefined)=>Entity,raw:unknown):Promise<QualityWriteResult>{
  try{
   assertJson(raw);if(Buffer.byteLength(encode(raw))>256*1024)throw new StoreError('QUALITY_SIZE_LIMIT');
   const prefix='quality_'+digest(encode((raw as{requestId:string}).requestId)).slice(0,24)+'_',operation=prefix+digest(encode({kind,raw})).slice(0,32);
   for(let attempt=0;attempt<4;attempt++){
    const state=this.checked(await this.vault.readSnapshot()),prior=state.entities[id];
    const known=state.commit.ledger[operation];
    if(known?.receipt.status==='applied'&&known.receipt.affected_entity_ids.includes(id)){
     if(!prior||prior.entity_type!==kind||prior.lifecycle!=='active')throw new StoreError('QUALITY_REPLAY_TARGET_READ_ONLY');
     return{status:'already_applied',record:this.dto(prior),storeRevision:state.revision};
    }
    if(Object.keys(state.commit.ledger).some(k=>k.startsWith(prefix)))throw new StoreError('QUALITY_REQUEST_REUSE');
    if(prior&&(prior.entity_type!==kind||prior.lifecycle!=='active'))throw new StoreError('QUALITY_TARGET_READ_ONLY');
    const expected=(raw as{expectedRevision:number}).expectedRevision;
    if(prior?.revision!==expected&&!(prior===undefined&&expected===0))return{status:'conflict',current:prior?this.dto(prior):null,message:'另一窗口已更新这篇论文的质量记录；您的输入保留，请核对后明确合并。'};
    const entity=build(state,prior);
    const receipt=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:operation,entities:[entity]});
    if(receipt.status==='applied')return{status:'saved',record:this.dto(entity),storeRevision:state.revision+1};
    if(receipt.error_code==='STALE_REVISION'||receipt.error_code==='IDEMPOTENCY_REUSE')continue;
    return{status:'error',code:receipt.error_code??'QUALITY_WRITE_FAILED',message:'质量信息写入回执未确认，请保留原输入并以原请求重试。'};
   }
   throw new StoreError('QUALITY_BUSY');
  }catch(e){return this.failure(e);}
 }
 async saveDocumentQuality(raw:unknown):Promise<QualityWriteResult>{
  try{
   const r=SaveQualitySchema.parse(raw)as SaveQualityRequest;
   const id=r.qualityId??'paper_quality_'+digest(encode([r.paperVersionId])).slice(0,32),timestamp=new Date().toISOString();
   return this.commit('paper_quality',id,(state,prior)=>{
    const version=this.target(state,r.paperVersionId,'paper_version'),paper=this.target(state,version.paper_id,'paper'),asset=this.target(state,version.asset_id,'asset');
    if(prior&&(prior.paper_version_id!==r.paperVersionId||prior.paper_id!==paper.id))throw new StoreError('QUALITY_PAPER_IMMUTABLE');
    const entry:QualityRevisionEntry={kind:prior?'user_edit':'initial',at:timestamp,author:'local_user',base_quality_revision:prior?prior.revision:1,text_coverage:r.fields.textCoverage,appendix_state:r.fields.appendixState,notes:r.fields.notes,reason:r.fields.reason};
    return{...(prior??{schema_version:'1.0',entity_type:'paper_quality',id,created_at:timestamp,lifecycle:'active'}),paper_version_id:version.id,paper_id:paper.id,asset_sha256:asset.sha256,text_coverage:r.fields.textCoverage,appendix_state:r.fields.appendixState,notes:r.fields.notes,revisions:[...(prior?.revisions??[]),entry],revision:r.expectedRevision+1,updated_at:timestamp};
   },raw);
  }catch(e){return this.failure(e);}
 }
 async rollbackDocumentQuality(raw:unknown):Promise<QualityWriteResult>{
  try{
   const r=RollbackQualitySchema.parse(raw)as RollbackQualityRequest;
   const id=r.qualityId,timestamp=new Date().toISOString();
   return this.commit('paper_quality',id,(state,prior)=>{
    const version=this.target(state,r.paperVersionId,'paper_version');
    if(!prior||prior.paper_version_id!==version.id)throw new StoreError('QUALITY_MISSING_TARGET');
    const target=prior.revisions[r.targetRevisionEntry-1];
    if(!target)throw new StoreError('QUALITY_ROLLBACK_TARGET_MISSING');
    const entry:QualityRevisionEntry={kind:'user_rollback',at:timestamp,author:'local_user',base_quality_revision:prior.revision,text_coverage:target.text_coverage,appendix_state:target.appendix_state,notes:target.notes,reason:r.reason||'回退到第 '+r.targetRevisionEntry+' 条修订'};
    return{...prior,text_coverage:target.text_coverage,appendix_state:target.appendix_state,notes:target.notes,revisions:[...prior.revisions,entry],revision:r.expectedRevision+1,updated_at:timestamp};
   },raw);
  }catch(e){return this.failure(e);}
 }
}

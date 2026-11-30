import type{DossierRecord,ResearchGoalRecord,ResearchMembershipRecord,ResearchGoalSnapshot,ResearchListResult,ResearchWriteResult,ResearchFailure}from'../../shared/research-goal-api';
import{SaveDossierSchema,SaveResearchGoalSchema,SaveMembershipSchema}from'../../shared/research-goal-input';import{assertJson}from'../../shared/workspace';
import{VaultStore,type Entity,type Snapshot}from'../store/VaultStore';import{CommandService}from'../store/CommandService';import{entityValidator}from'../store/EntityValidator';import{digest,encode,StoreError}from'../store/storage-io';import{assertResearchGoalLinks}from'./ResearchGoalLinks';
type Kind='dossier'|'goal'|'membership';type RecordDto=DossierRecord|ResearchGoalRecord|ResearchMembershipRecord;
export class ResearchGoalService{
 private readonly commands:CommandService;private readonly valid:(v:unknown)=>boolean;
 private constructor(private readonly vault:VaultStore,schema:Record<string,unknown>){this.commands=new CommandService(vault,schema);this.valid=entityValidator(schema);}
 static async open(root:string,schema:Record<string,unknown>){return new ResearchGoalService(await VaultStore.open(root),schema);}
 private checked(state:Snapshot){if(state.recovered)throw new StoreError('RESEARCH_RECOVERY_READ_ONLY');assertResearchGoalLinks(state.entities,this.valid);return state;}
 private target(state:Snapshot,id:string,kind:string){const e=state.entities[id];if(!e||e.entity_type!==kind||e.lifecycle!=='active'||!this.valid(e))throw new StoreError('RESEARCH_MISSING_TARGET');return e;}
 private dto(kind:Kind,e:Entity):RecordDto{
  if(kind==='dossier')return{id:e.id,revision:e.revision,title:e.title,description:e.description};
  if(kind==='goal')return{id:e.id,revision:e.revision,title:e.title,coreQuestion:e.core_question,goalStatus:e.goal_status,comparisonFields:e.comparison_fields??[],completionCriteria:e.completion_criteria??'',dossierIds:e.dossier_ids??[]};
  return{id:e.id,revision:e.revision,dossierId:e.dossier_id,goalId:e.goal_id,paperId:e.paper_id,paperVersionId:e.paper_version_id??null,purpose:e.purpose,relevance:e.relevance??null,exclusionReason:e.exclusion_reason??null,membershipState:e.membership_state};
 }
 private failure(error:unknown):ResearchFailure{const code=(error as{code?:string}).code??'RESEARCH_INVALID_INPUT',readonly=code.endsWith('_READ_ONLY');return{status:readonly?'read_only':'error',code,message:readonly?'当前关系、记录版本或恢复状态暂不支持修改，原内容保持。':'研究信息尚未确认保存，请核对字段、目标与论文版本，保留原输入重试。'};}
 async list():Promise<ResearchListResult>{try{const s=this.checked(await this.vault.readSnapshot()),snapshot:ResearchGoalSnapshot={storeRevision:s.revision,dossiers:[],goals:[],memberships:[]};for(const e of Object.values(s.entities)){if(e.lifecycle!=='active')continue;if(e.entity_type==='dossier')snapshot.dossiers.push(this.dto('dossier',e)as DossierRecord);if(e.entity_type==='goal')snapshot.goals.push(this.dto('goal',e)as ResearchGoalRecord);if(e.entity_type==='membership')snapshot.memberships.push(this.dto('membership',e)as ResearchMembershipRecord);}return{status:'ready',snapshot};}catch(e){return this.failure(e);}}
 private async save(kind:Kind,raw:unknown):Promise<ResearchWriteResult<any>>{
  try{
   assertJson(raw);if(Buffer.byteLength(encode(raw))>256*1024)throw new StoreError('RESEARCH_SIZE_LIMIT');
   const request=kind==='dossier'?SaveDossierSchema.parse(raw):kind==='goal'?SaveResearchGoalSchema.parse(raw):SaveMembershipSchema.parse(raw),r=request as any;
   const id=kind==='membership'?r.membershipId??'membership_'+digest(encode([r.dossierId,r.goalId,r.paperVersionId])).slice(0,32):r[kind==='dossier'?'dossierId':'goalId']??kind+'_'+digest(r.requestId).slice(0,32);
   const prefix='research_'+digest(r.requestId).slice(0,24)+'_',operation=prefix+digest(encode({kind,request})).slice(0,32),timestamp=new Date().toISOString();
   for(let attempt=0;attempt<4;attempt++){
    const state=this.checked(await this.vault.readSnapshot()),prior=state.entities[id];
    const known=state.commit.ledger[operation];
    if(known?.receipt.status==='applied'&&known.receipt.affected_entity_ids.includes(id)){
     if(!prior||prior.entity_type!==kind||prior.lifecycle!=='active')throw new StoreError('RESEARCH_REPLAY_TARGET_READ_ONLY');
     return{status:'already_applied',record:this.dto(kind,prior),storeRevision:state.revision};
    }
    if(Object.keys(state.commit.ledger).some(k=>k.startsWith(prefix)))throw new StoreError('RESEARCH_REQUEST_REUSE');
    if(prior&&(prior.entity_type!==kind||prior.lifecycle!=='active'))throw new StoreError('RESEARCH_TARGET_READ_ONLY');
    if(prior?.revision!==r.expectedRevision&&!(prior===undefined&&r.expectedRevision===0))return{status:'conflict',current:prior?this.dto(kind,prior):null,message:'其他窗口已更新这条记录；您的输入保留，请核对后明确合并。'};
    let fields:Record<string,unknown>;
    if(kind==='dossier')fields={title:r.fields.title,description:r.fields.description};
    else if(kind==='goal'){
     for(const dossierId of r.fields.dossierIds)this.target(state,dossierId,'dossier');
     if(Object.values(state.entities).some(e=>e.entity_type==='membership'&&e.lifecycle==='active'&&e.goal_id===id&&!r.fields.dossierIds.includes(e.dossier_id)))throw new StoreError('RESEARCH_REFERENCED_DOSSIER');
     fields={title:r.fields.title,core_question:r.fields.coreQuestion,goal_status:r.fields.goalStatus,comparison_fields:r.fields.comparisonFields,completion_criteria:r.fields.completionCriteria,dossier_ids:r.fields.dossierIds};
    }else{
     const goal=this.target(state,r.goalId,'goal'),dossier=this.target(state,r.dossierId,'dossier'),version=this.target(state,r.paperVersionId,'paper_version'),paper=this.target(state,version.paper_id,'paper');this.target(state,version.asset_id,'asset');
     if(!(goal.dossier_ids??[]).includes(dossier.id))throw new StoreError('RESEARCH_GOAL_DOSSIER_MISMATCH');
     if(prior&&!prior.paper_version_id)throw new StoreError('RESEARCH_LEGACY_VERSION_READ_ONLY');
     if(prior&&(prior.dossier_id!==r.dossierId||prior.goal_id!==r.goalId||prior.paper_version_id!==r.paperVersionId||prior.paper_id!==paper.id))throw new StoreError('RESEARCH_MEMBERSHIP_IDENTITY');
     if(Object.values(state.entities).some(e=>e.id!==id&&e.entity_type==='membership'&&e.lifecycle==='active'&&e.dossier_id===r.dossierId&&e.goal_id===r.goalId&&e.paper_version_id===r.paperVersionId))throw new StoreError('RESEARCH_DUPLICATE_MEMBERSHIP');
     fields={dossier_id:dossier.id,goal_id:goal.id,paper_id:paper.id,paper_version_id:version.id,purpose:r.fields.purpose,relevance:r.fields.relevance,exclusion_reason:r.fields.exclusionReason,membership_state:r.fields.membershipState};
    }
    const entity:Entity={...(prior??{schema_version:'1.0',entity_type:kind,id,created_at:timestamp,lifecycle:'active'}),...fields,revision:r.expectedRevision+1,updated_at:timestamp};
    assertResearchGoalLinks({...state.entities,[id]:entity},this.valid);
    const receipt=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:operation,entities:[entity]});
    if(receipt.status==='applied')return{status:'saved',record:this.dto(kind,entity),storeRevision:state.revision+1};
    // Re-read global HEAD only. The user's record revision and request stay fixed.
    if(receipt.error_code==='STALE_REVISION'||receipt.error_code==='IDEMPOTENCY_REUSE')continue;
    return{status:'error',code:receipt.error_code??'RESEARCH_WRITE_FAILED',message:'研究信息写入回执未确认，请保留原输入并以原请求重试。'};
   }
   throw new StoreError('RESEARCH_BUSY');
  }catch(e){return this.failure(e);}
 }
 async saveDossier(raw:unknown):Promise<ResearchWriteResult<DossierRecord>>{return this.save('dossier',raw);}
 async saveGoal(raw:unknown):Promise<ResearchWriteResult<ResearchGoalRecord>>{return this.save('goal',raw);}
 async saveMembership(raw:unknown):Promise<ResearchWriteResult<ResearchMembershipRecord>>{return this.save('membership',raw);}
}

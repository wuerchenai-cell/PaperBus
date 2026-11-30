/** 轨道 Z：符号管理与人工自评复习主进程服务（原T13/A22/A23）。
 * 全部写入走 CommandService（base_revision CAS + 幂等键 + 实体 schema 门禁），
 * 不建影子正文库；符号对照不修改原 PDF/资产，也不做任何全局替换。
 * 认知状态只由用户明确自评产生；本服务不存在任何行为派生输入。 */
import type{SymbolRecord,SymbolMappingRecord,SymbolCognitionRecord,CognitionEntry,SymbolReviewSnapshot,SymbolReviewListResult,SymbolWriteResult,SymbolReviewFailure,SaveSymbolRequest,SaveMappingRequest,SaveCognitionRequest,RecordReviewRequest}from'../../shared/symbol-review-api';
import{SaveSymbolSchema,SaveMappingSchema,SaveCognitionSchema,RecordReviewSchema}from'../../shared/symbol-review-api';
import{assertJson}from'../../shared/workspace';
import{VaultStore,type Entity,type Snapshot}from'../store/VaultStore';
import{CommandService}from'../store/CommandService';
import{entityValidator}from'../store/EntityValidator';
import{digest,encode,StoreError}from'../store/storage-io';

const STATE_TEXT:Record<string,string>={exposed:'接触过',understanding:'正在理解',can_explain:'自评能解释',can_apply:'自评能应用',needs_review:'需要复习'};
const ACTION_TEXT:Record<string,string>={forgot:'忘记了，展开前置概念',explanation_problem:'这个解释有问题',kept_new_understanding:'保留本次新理解'};
const cognitionCurrent=(entries:CognitionEntry[]):string|null=>{for(let i=entries.length-1;i>=0;i--){const e=entries[i];if(e.kind==='self_assessment')return e.state;}return null;};

export class SymbolReviewService{
 private readonly commands:CommandService;private readonly valid:(v:unknown)=>boolean;
 private constructor(private readonly vault:VaultStore,schema:Record<string,unknown>){this.commands=new CommandService(vault,schema);this.valid=entityValidator(schema);}
 static async open(root:string,schema:Record<string,unknown>){return new SymbolReviewService(await VaultStore.open(root),schema);}
 private checked(state:Snapshot){
  if(state.recovered)throw new StoreError('SYMBOL_REVIEW_READ_ONLY');
  const pairs=new Set<string>(),symbolIds=new Set<string>();
  for(const e of Object.values(state.entities)){
   if(e.entity_type==='symbol'){if(!this.valid(e))throw new StoreError('SYMBOL_REVIEW_READ_ONLY');symbolIds.add(e.id);continue;}
   if(e.entity_type==='symbol_mapping'){
    if(!this.valid(e))throw new StoreError('SYMBOL_REVIEW_READ_ONLY');
    const key=[e.left_symbol_id,e.right_symbol_id].sort().join('\u0000');
    if(e.lifecycle==='active'){if(pairs.has(key))throw new StoreError('SYMBOL_REVIEW_READ_ONLY');pairs.add(key);}
    continue;
   }
   if(e.entity_type==='symbol_cognition'&&!this.valid(e))throw new StoreError('SYMBOL_REVIEW_READ_ONLY');
  }
  // 符号必须先于认知存在；缺失或成对重复时只读展示，不猜测、不静默丢弃。
  for(const e of Object.values(state.entities))if(e.entity_type==='symbol_cognition'&&e.lifecycle==='active'&&!state.entities[e.symbol_id])throw new StoreError('SYMBOL_REVIEW_READ_ONLY');
  return state;
 }
 private target(state:Snapshot,id:string,kind:string){const e=state.entities[id];if(!e||e.entity_type!==kind||e.lifecycle!=='active'||!this.valid(e))throw new StoreError('SYMBOL_MISSING_TARGET');return e;}
 private symbolDto(e:Entity):SymbolRecord{return{id:e.id,revision:e.revision,paperVersionId:e.paper_version_id,paperId:e.paper_id,notation:e.notation,meaning:e.meaning,unit:e.unit,shape:e.shape,domain:e.domain,sectionScope:e.section_scope,personalNotation:e.personal_notation,anchor:e.source_anchor,note:e.note};}
 private mappingDto(e:Entity):SymbolMappingRecord{return{id:e.id,revision:e.revision,leftSymbolId:e.left_symbol_id,rightSymbolId:e.right_symbol_id,mappingStatus:e.mapping_status,condition:e.condition,note:e.note};}
 private cognitionDto(e:Entity):SymbolCognitionRecord{return{id:e.id,revision:e.revision,symbolId:e.symbol_id,entries:e.entries,currentState:cognitionCurrent(e.entries)as SymbolCognitionRecord['currentState']};}
 private failure(error:unknown):SymbolReviewFailure{const code=(error as{code?:string}).code??'SYMBOL_INVALID_INPUT',readonly=code.endsWith('_READ_ONLY');return{status:readonly?'read_only':'error',code,message:readonly?'当前库处于恢复审阅或包含未知符号记录，只读展示，原内容保持。':'符号信息尚未确认保存，请核对写法、范围与来源后保留原输入重试。'};}
 async list():Promise<SymbolReviewListResult>{
  try{
   const s=this.checked(await this.vault.readSnapshot()),snapshot:SymbolReviewSnapshot={storeRevision:s.revision,symbols:[],mappings:[],cognitions:[]};
   for(const e of Object.values(s.entities)){
    if(e.lifecycle!=='active')continue;
    if(e.entity_type==='symbol')snapshot.symbols.push(this.symbolDto(e));
    if(e.entity_type==='symbol_mapping')snapshot.mappings.push(this.mappingDto(e));
    if(e.entity_type==='symbol_cognition')snapshot.cognitions.push(this.cognitionDto(e));
   }
   return{status:'ready',snapshot};
  }catch(e){return this.failure(e);}
 }
 private async commit<T extends SymbolRecord|SymbolMappingRecord|SymbolCognitionRecord>(kind:'symbol'|'symbol_mapping'|'symbol_cognition',id:string,build:(state:Snapshot,prior:Entity|undefined)=>Entity,toDto:(e:Entity)=>T,raw:unknown):Promise<SymbolWriteResult<T>>{
  try{
   assertJson(raw);if(Buffer.byteLength(encode(raw))>256*1024)throw new StoreError('SYMBOL_SIZE_LIMIT');
   const prefix='symbol_'+digest(encode((raw as{requestId:string}).requestId)).slice(0,24)+'_',operation=prefix+digest(encode({kind,raw})).slice(0,32);
   for(let attempt=0;attempt<4;attempt++){
    const state=this.checked(await this.vault.readSnapshot()),prior=state.entities[id];
    const known=state.commit.ledger[operation];
    if(known?.receipt.status==='applied'&&known.receipt.affected_entity_ids.includes(id)){
     if(!prior||prior.entity_type!==kind||prior.lifecycle!=='active')throw new StoreError('SYMBOL_REPLAY_TARGET_READ_ONLY');
     return{status:'already_applied',record:toDto(prior),storeRevision:state.revision};
    }
    if(Object.keys(state.commit.ledger).some(k=>k.startsWith(prefix)))throw new StoreError('SYMBOL_REQUEST_REUSE');
    if(prior&&(prior.entity_type!==kind||prior.lifecycle!=='active'))throw new StoreError('SYMBOL_TARGET_READ_ONLY');
    const expected=(raw as{expectedRevision:number}).expectedRevision;
    if(prior?.revision!==expected&&!(prior===undefined&&expected===0))return{status:'conflict',current:prior?toDto(prior):null,message:'其他窗口已更新这条记录；您的输入保留，请核对后明确合并。'};
    const entity=build(state,prior);
    const receipt=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:operation,entities:[entity]});
    if(receipt.status==='applied')return{status:'saved',record:toDto(entity),storeRevision:state.revision+1};
    if(receipt.error_code==='STALE_REVISION'||receipt.error_code==='IDEMPOTENCY_REUSE')continue;
    return{status:'error',code:receipt.error_code??'SYMBOL_WRITE_FAILED',message:'符号信息写入回执未确认，请保留原输入并以原请求重试。'};
   }
   throw new StoreError('SYMBOL_BUSY');
  }catch(e){return this.failure(e);}
 }
 async saveSymbol(raw:unknown):Promise<SymbolWriteResult<SymbolRecord>>{
  try{
   const r=SaveSymbolSchema.parse(raw)as SaveSymbolRequest;
   const id=r.symbolId??'symbol_'+digest(encode([r.paperVersionId,r.fields.notation,r.fields.sectionScope])).slice(0,32),timestamp=new Date().toISOString();
   return this.commit('symbol',id,(state,prior)=>{
    const version=this.target(state,r.paperVersionId,'paper_version'),paper=this.target(state,version.paper_id,'paper'),asset=this.target(state,version.asset_id,'asset');
    const anchor=r.fields.anchor;
    if(anchor.paper_version_id!==r.paperVersionId)throw new StoreError('SYMBOL_ANCHOR_VERSION_MISMATCH');
    if(anchor.asset_sha256!==asset.sha256)throw new StoreError('SYMBOL_ANCHOR_ASSET_MISMATCH');
    if(!Number.isSafeInteger(version.page_count)||anchor.page_index>=version.page_count)throw new StoreError('SYMBOL_ANCHOR_PAGE_OUT_OF_RANGE');
    if(prior&&(prior.paper_version_id!==r.paperVersionId||prior.paper_id!==paper.id))throw new StoreError('SYMBOL_SCOPE_IMMUTABLE');
    return{...(prior??{schema_version:'1.0',entity_type:'symbol',id,created_at:timestamp,lifecycle:'active'}),notation:r.fields.notation,meaning:r.fields.meaning,unit:r.fields.unit,shape:r.fields.shape,domain:r.fields.domain,section_scope:r.fields.sectionScope,personal_notation:r.fields.personalNotation,paper_version_id:version.id,paper_id:paper.id,source_anchor:structuredClone(anchor),note:r.fields.note,revision:r.expectedRevision+1,updated_at:timestamp};
   },e=>this.symbolDto(e),raw);
  }catch(e){return this.failure(e);}
 }
 async saveMapping(raw:unknown):Promise<SymbolWriteResult<SymbolMappingRecord>>{
  try{
   const r=SaveMappingSchema.parse(raw)as SaveMappingRequest;
   if(r.leftSymbolId===r.rightSymbolId)throw new StoreError('SYMBOL_SELF_MAPPING');
   const pair=[r.leftSymbolId,r.rightSymbolId].sort(),id=r.mappingId??'symbol_map_'+digest(encode(pair)).slice(0,32),timestamp=new Date().toISOString();
   return this.commit('symbol_mapping',id,(state,prior)=>{
    this.target(state,r.leftSymbolId,'symbol');this.target(state,r.rightSymbolId,'symbol');
    if(Object.values(state.entities).some(e=>e.id!==id&&e.entity_type==='symbol_mapping'&&e.lifecycle==='active'&&[e.left_symbol_id,e.right_symbol_id].sort().join('\u0000')===pair.join('\u0000')))throw new StoreError('SYMBOL_DUPLICATE_MAPPING');
    if(prior&&(prior.left_symbol_id!==r.leftSymbolId||prior.right_symbol_id!==r.rightSymbolId))throw new StoreError('SYMBOL_MAPPING_IMMUTABLE');
    return{...(prior??{schema_version:'1.0',entity_type:'symbol_mapping',id,created_at:timestamp,lifecycle:'active'}),left_symbol_id:r.leftSymbolId,right_symbol_id:r.rightSymbolId,mapping_status:r.fields.mappingStatus,condition:r.fields.condition,note:r.fields.note,revision:r.expectedRevision+1,updated_at:timestamp};
   },e=>this.mappingDto(e),raw);
  }catch(e){return this.failure(e);}
 }
 async saveCognition(raw:unknown):Promise<SymbolWriteResult<SymbolCognitionRecord>>{
  try{
   const r=SaveCognitionSchema.parse(raw)as SaveCognitionRequest;
   const id=r.cognitionId??'symbol_cog_'+digest(encode([r.symbolId])).slice(0,32),timestamp=new Date().toISOString();
   return this.commit('symbol_cognition',id,(state,prior)=>{
    this.target(state,r.symbolId,'symbol');
    if(prior&&prior.symbol_id!==r.symbolId)throw new StoreError('SYMBOL_COGNITION_IMMUTABLE');
    const entry:CognitionEntry={kind:'self_assessment',state:r.entry.state,at:timestamp,question:r.entry.question,note:r.entry.note};
    return{...(prior??{schema_version:'1.0',entity_type:'symbol_cognition',id,created_at:timestamp,lifecycle:'active'}),symbol_id:r.symbolId,entries:[...(prior?.entries??[]),entry],revision:r.expectedRevision+1,updated_at:timestamp};
   },e=>this.cognitionDto(e),raw);
  }catch(e){return this.failure(e);}
 }
 async recordReview(raw:unknown):Promise<SymbolWriteResult<SymbolCognitionRecord>>{
  try{
   const r=RecordReviewSchema.parse(raw)as RecordReviewRequest;
   const id=r.cognitionId??'symbol_cog_'+digest(encode([r.symbolId])).slice(0,32),timestamp=new Date().toISOString();
   return this.commit('symbol_cognition',id,(state,prior)=>{
    this.target(state,r.symbolId,'symbol');
    if(!prior)throw new StoreError('SYMBOL_REVIEW_REQUIRES_BASELINE');
    if(prior.symbol_id!==r.symbolId)throw new StoreError('SYMBOL_COGNITION_IMMUTABLE');
    const entry:CognitionEntry={kind:'review_action',action:r.entry.action,at:timestamp,note:r.entry.note};
    return{...prior,symbol_id:r.symbolId,entries:[...(prior.entries??[]),entry],revision:r.expectedRevision+1,updated_at:timestamp};
   },e=>this.cognitionDto(e),raw);
  }catch(e){return this.failure(e);}
 }
 static cognitionStateText(state:string){return STATE_TEXT[state]??state;}
 static reviewActionText(action:string){return ACTION_TEXT[action]??action;}
}

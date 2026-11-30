/** T11/A20 阶段二核心：不可变解析版本 + 依赖待复核 + 锚点修复。
 * 原则：解析修订一经提交不可变（新解析=新实体）；切换解析器不改论文身份；
 * 首次解析是基线，不产生待复核；页文本摘要逐一对比，同页未变不得标记过时（负控）；
 * 只对真实登记的引用建依赖（evidence 锚点、笔记 AST evidence_ref、map/html/artifact 版本绑定；
 * 比较矩阵行级依赖未接，属已登记缺口）；模糊匹配只作候选，绝不称已精准回跳。 */
import type{ParseRevisionRecord,PendingReviewRecord,AnchorRepairRecord,ParseRunResult,PendingResolveResult,RepairResult,ParseBlock}from'../../shared/parse-api';
import{RunParseSchema,ResolvePendingSchema,ProposeRepairSchema,ConfirmRepairSchema,RejectRepairSchema}from'../../shared/parse-api';
import{assertJson}from'../../shared/workspace';
import{VaultStore,type Entity,type Snapshot}from'../store/VaultStore';
import{CommandService}from'../store/CommandService';
import{entityValidator}from'../store/EntityValidator';
import{digest,encode,StoreError,checkedPath}from'../store/storage-io';
import{validAssetLocation}from'../store/asset-location';
import{LocalDefaultAdapter,OfflineImportAdapter,pageTextSha256List,type ParseAdapter}from'./adapters';
import{makeParseTextSnapshot,assertParseTextSnapshot,assertParseRevisionLinks,PARSE_RESULT_MAX_BYTES,type ParseTextSnapshot}from'./ParseTextSnapshot';

type PendingRow={triggerKind:'new_parse'|'source_changed'|'evidence_changed';artifactType:PendingReviewRecord['artifactType'];artifactId:string;impact:'changed'|'unchanged'|'undetermined';changedPages:number[];reason:string;comparisonRef?:{matrixId:string;goalId:string;membershipId:string;paperVersionId:string;parseRevisionId:string|null;dimensionIds:string[];evidenceIds:string[]}};

export class ParseService{
 private readonly commands:CommandService;private readonly valid:(v:unknown)=>boolean;
 private readonly localAdapter=new LocalDefaultAdapter();private readonly offlineAdapter=new OfflineImportAdapter();
 private readonly cancelFlags=new Map<string,boolean>();
 private constructor(private readonly vault:VaultStore,schema:Record<string,unknown>){this.commands=new CommandService(vault,schema);this.valid=entityValidator(schema);}
 static async open(root:string,schema:Record<string,unknown>){return new ParseService(await VaultStore.open(root),schema);}
 cancelParse(requestId:string){this.cancelFlags.set(requestId,true);}
 private checked(state:Snapshot){
  if(state.recovered)throw new StoreError('PARSE_READ_ONLY');
  for(const e of Object.values(state.entities)){
   if(['parse_revision','parse_pending_review','anchor_repair'].includes(e.entity_type)&&!this.valid(e))throw new StoreError('PARSE_READ_ONLY');
   if(e.entity_type==='parse_revision'&&e.revision!==1)throw new StoreError('PARSE_READ_ONLY');
   if(e.entity_type==='parse_revision')try{assertParseTextSnapshot(e);}catch{throw new StoreError('PARSE_READ_ONLY');}
  }
  try{assertParseRevisionLinks(state.entities);}catch{throw new StoreError('PARSE_READ_ONLY');}
  return state;
 }
 private target(state:Snapshot,id:string,kind:string){const e=state.entities[id];if(!e||e.entity_type!==kind||e.lifecycle!=='active'||!this.valid(e))throw new StoreError('PARSE_MISSING_TARGET');return e;}
 private parseDto(e:Entity):ParseRevisionRecord{return{textAvailability:e.parse_status==='parsed'?(e.text_snapshot?'saved_snapshot':e.adapter_kind==='local_default'?'legacy_reparse':'not_retained'):'not_retained',id:e.id,revision:e.revision,paperVersionId:e.paper_version_id,paperId:e.paper_id,assetSha256:e.asset_sha256,adapterKind:e.adapter_kind,adapterId:e.adapter_id,adapterVersion:e.adapter_version,adapterConfigDigest:e.adapter_config_digest,adapterSourceNote:e.adapter_source_note,parentParseId:e.parent_parse_id,parseStatus:e.parse_status,pageCount:e.page_count,coveredPages:e.covered_pages,blocks:e.blocks,pageTextSha256:e.page_text_sha256,failureReason:e.failure_reason,creationRequestId:e.creation_request_id,createdAt:e.created_at};}
 private reviewDto(e:Entity):PendingReviewRecord{const c=e.comparison_ref;return{id:e.id,revision:e.revision,paperVersionId:e.paper_version_id,triggerParseId:e.trigger_parse_id,triggerKind:e.trigger_kind,artifactType:e.artifact_type,artifactId:e.artifact_id,impact:e.impact,changedPages:e.changed_pages,reason:e.reason,reviewStatus:e.review_status,history:e.history,comparisonRef:c?{matrixId:c.matrix_id,goalId:c.goal_id,membershipId:c.membership_id,paperVersionId:c.paper_version_id,parseRevisionId:c.parse_revision_id,dimensionIds:c.dimension_ids,evidenceIds:c.evidence_ids}:undefined};}
 private repairDto(e:Entity):AnchorRepairRecord{return{id:e.id,revision:e.revision,evidenceId:e.evidence_id,paperVersionId:e.paper_version_id,triggerParseId:e.trigger_parse_id,oldAnchor:e.old_anchor,candidates:e.candidates,chosenIndex:e.chosen_index,newAnchor:e.new_anchor,repairStatus:e.repair_status,history:e.history};}
 private failure(error:unknown){const code=(error as{code?:string}).code??'PARSE_INVALID_INPUT';return{status:code.endsWith('_READ_ONLY')?'read_only' as const:'error' as const,code,message:code==='PARSE_SIZE_LIMIT'?'离线解析输入过大（最多 16 MiB），本次没有提交解析修订。请缩小输入后重新导入；可以继续编辑或放弃，旧解析保持。':code==='PARSE_PAGE_TEXTS_UNAVAILABLE'?'此旧离线解析版本没有保存完整正文，无法生成修复候选。请重新导入完整离线结果；本机文字不会替代外部解析正文，旧解析与摘录保持。':code==='PARSE_TEXT_REVISION_MISMATCH'?'可用正文与此解析版本的逐页摘要不匹配，已拒绝生成候选；旧锚点保持。':code.endsWith('_READ_ONLY')?'当前库处于恢复审阅或包含未知解析记录，只读展示。':'解析操作未确认，请核对论文版本与输入后重试；旧解析结果保持可读。'};}
 private async writeOnce<T extends ParseRevisionRecord|PendingReviewRecord|AnchorRepairRecord>(entity:Entity):Promise<{status:'saved'|'already_applied'|'conflict'|'error'|'read_only';record?:T;storeRevision?:number;message?:string;code?:string}>{
  for(let attempt=0;attempt<4;attempt++){
   const state=this.checked(await this.vault.readSnapshot());
   const known=state.entities[entity.id];
   if(known){
    const ledger=state.commit.ledger['parseop_'+entity.id];
    if(ledger?.receipt.status==='applied')return{status:'already_applied',storeRevision:state.revision};
    throw new StoreError('PARSE_REQUEST_REUSE');
   }
   const receipt=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:'parseop_'+entity.id,entities:[entity]});
   if(receipt.status==='applied')return{status:'saved',storeRevision:state.revision+1};
   if(receipt.error_code==='STALE_REVISION'||receipt.error_code==='IDEMPOTENCY_REUSE')continue;
   return{status:'error',code:receipt.error_code??'PARSE_WRITE_FAILED',message:'解析写入回执未确认，请以原请求重试。'};
  }
  throw new StoreError('PARSE_BUSY');
 }
 /** Commit a revision together with every affected reference. A refused write cannot publish a
  * revision without its review queue. Replay returns the original committed outcome. */
 private async commitParse(entity:Entity){
  for(let attempt=0;attempt<4;attempt++){
   const state=this.checked(await this.vault.readSnapshot()),known=state.entities[entity.id];
   const other=Object.values(state.entities).find(e=>e.entity_type==='parse_revision'&&e.creation_request_id===entity.creation_request_id&&e.id!==entity.id);
   if(other)throw new StoreError('PARSE_REQUEST_REUSE');
   const canonical=known??entity;
   if(known)return{status:'already_applied' as const,pendingCreated:0,record:this.parseDto(known),storeRevision:state.revision};
   const rows=canonical.parse_status==='parsed'?this.scanDependencies(state,canonical.id,canonical):[];
   const timestamp=new Date().toISOString();
   const pending=rows.map(row=>({schema_version:'1.0',entity_type:'parse_pending_review',id:'preview_'+digest(encode(['new_parse',row.artifactType,row.artifactId,row.comparisonRef?row.comparisonRef.membershipId:'',canonical.id])).slice(0,32),revision:1,created_at:timestamp,updated_at:timestamp,lifecycle:'active',paper_version_id:canonical.paper_version_id,trigger_parse_id:canonical.id,trigger_kind:row.triggerKind,artifact_type:row.artifactType,artifact_id:row.artifactId,impact:row.impact,changed_pages:row.changedPages,reason:row.reason,review_status:'pending',history:[{review_status:'pending',at:timestamp,note:'自动扫描：仅基于真实登记的引用'}],...(row.comparisonRef?{comparison_ref:{matrix_id:row.comparisonRef.matrixId,goal_id:row.comparisonRef.goalId,membership_id:row.comparisonRef.membershipId,paper_version_id:row.comparisonRef.paperVersionId,parse_revision_id:row.comparisonRef.parseRevisionId,dimension_ids:row.comparisonRef.dimensionIds,evidence_ids:row.comparisonRef.evidenceIds}}:{})})).filter(p=>!state.entities[p.id]);
   const entities:Entity[]=[...(known?[]:[entity]),...pending];
   if(!entities.length)return{status:'already_applied' as const,pendingCreated:0,record:this.parseDto(canonical),storeRevision:state.revision};
   const key=known?'parsereview_'+digest(encode([entity.id,pending.map(p=>p.id).sort()])).slice(0,40):'parseop_'+entity.id;
   const receipt=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:key,entities});
   if(receipt.status==='applied')return{status:known?'already_applied' as const:'saved' as const,pendingCreated:pending.length,record:this.parseDto(canonical),storeRevision:state.revision+1};
   if(receipt.error_code==='STALE_REVISION'||receipt.error_code==='IDEMPOTENCY_REUSE')continue;
   throw new StoreError(receipt.error_code??'PARSE_WRITE_FAILED');
  }
  throw new StoreError('PARSE_BUSY');
 }
 /** 扫描真实引用并生成待复核（幂等：同一解析对同一成果只建一条，已解决的不会被重置）。 */
 private scanDependencies(state:Snapshot,parseId:string,parseEntity:Entity):PendingRow[]{
  const parent=parseEntity.parent_parse_id?state.entities[String(parseEntity.parent_parse_id)]:undefined;
  if(!parent||parent.parse_status!=='parsed')return[];// 首次解析=基线，无变化信号，不产生待复核
  const newDigests:string[]=parseEntity.page_text_sha256,oldDigests:string[]=parent.page_text_sha256;
  const changedPages:number[]=[];
  const n=Math.max(newDigests.length,oldDigests.length);
  for(let i=0;i<n;i++)if(newDigests[i]!==oldDigests[i])changedPages.push(i);
  if(!changedPages.length)return[];// 来源未变负控：不产生任何待复核
  const version=parseEntity.paper_version_id,rows:PendingRow[]=[];
  const pageChanged=(p:number)=>changedPages.includes(p);
  const evidencesOfVersion:Entity[]=[];
  for(const e of Object.values(state.entities))if(e.entity_type==='evidence'&&e.lifecycle==='active'&&e.anchor?.paper_version_id===version)evidencesOfVersion.push(e);
  for(const ev of evidencesOfVersion)rows.push({triggerKind:'new_parse',artifactType:'evidence',artifactId:ev.id,impact:pageChanged(ev.anchor.page_index)?'changed':'unchanged',changedPages:pageChanged(ev.anchor.page_index)?[ev.anchor.page_index]:[],reason:pageChanged(ev.anchor.page_index)?'引用页文字已变化':'引用页文字未变化'});
  const evidencePage=new Map(evidencesOfVersion.map(ev=>[ev.id,ev.anchor.page_index]));
  const walkAst=(node:unknown,out:string[])=>{if(!node||typeof node!=='object')return;const n=node as{node_type?:string;evidence_id?:string;children?:unknown};if(n.node_type==='evidence_ref'&&typeof n.evidence_id==='string')out.push(n.evidence_id);if(Array.isArray(n.children))for(const c of n.children)walkAst(c,out);};
  for(const e of Object.values(state.entities)){
   if(e.lifecycle!=='active')continue;
   if(e.entity_type==='note'){
    const refs:string[]=[];walkAst(e.body?.root,refs);
    const cited=refs.map(id=>evidencePage.get(id)).filter(p=>p!==undefined)as number[];
    let impact:'changed'|'unchanged'|'undetermined',pages:number[]=[],reason;
    if(cited.length){
     if(cited.some(p=>pageChanged(p))){impact='changed';pages=cited.filter(pageChanged);reason='笔记引用的来源页已变化';}
     else{impact='unchanged';reason='笔记引用的来源页均未变化';}
    }else if(e.paper_version_id===version){impact=changedPages.length?'undetermined':'unchanged';reason=changedPages.length?'笔记整篇绑定该版本且无页级引用，页级影响无法判定':'版本所有页文字未变化';}
    else continue;// 与该版本无真实引用关系，不建依赖
    rows.push({triggerKind:'new_parse',artifactType:'note',artifactId:e.id,impact,changedPages:pages,reason});
   }else if(['paper_map','paper_html','paper_artifact'].includes(e.entity_type)&&e.paper_version_id===version){
    rows.push({triggerKind:'new_parse',artifactType:e.entity_type as PendingRow['artifactType'],artifactId:e.id,impact:changedPages.length?'undetermined':'unchanged',changedPages:[],reason:changedPages.length?'成果绑定整篇版本，页级影响无法判定':'版本所有页文字未变化'});
   }else if(e.entity_type==='comparison_matrix'){
    // 比较矩阵行/格依赖：只用行上真实登记的 evidence_ids（格与成对评估），不做整行论文级推断；结构化引用随待复核落库。
    const targetRow=Array.isArray(e.rows)?e.rows.find((r:Record<string,unknown>)=>r&&r.paper_version_id===version):undefined;
    if(targetRow){
     const rowMembership=String(targetRow.membership_id);
     const cellRefs:{dimensionId:string;evidenceIds:string[]}[]=[];
     if(Array.isArray(targetRow.cells))for(const c of targetRow.cells){if(c&&typeof c==='object'&&typeof c.dimension_id==='string'&&Array.isArray(c.evidence_ids))cellRefs.push({dimensionId:c.dimension_id,evidenceIds:c.evidence_ids.filter((x:unknown):x is string=>typeof x==='string')});}
     const assessmentIds:string[]=[];
     if(Array.isArray(e.assessments))for(const a of e.assessments){if(a&&typeof a==='object'&&(a.left_membership_id===rowMembership||a.right_membership_id===rowMembership)&&Array.isArray(a.evidence_ids))for(const id of a.evidence_ids)if(typeof id==='string')assessmentIds.push(id);}
     const allIds=[...new Set([...cellRefs.flatMap(c=>c.evidenceIds),...assessmentIds])];
     const resolvable=allIds.filter(id=>evidencePage.has(id));
     if(resolvable.length){
      // 页信息三态：changed/unchanged/unknown（引用页超出本解析快照覆盖时无法判定，不伪造页码）
      // 覆盖判定必须看"两版各自覆盖到哪一页"：只取两者较长的跨度，会把"新解析少覆盖的页"
      // 误判成 changed（父版本有摘要、新版本没有 → 摘要不等），从而伪造出"第 N 页已变化"。
      const newSpan=parseEntity.page_text_sha256.length,oldSpan=parent.page_text_sha256.length;
      const stateOf=(p:number)=>(p>=newSpan||p>=oldSpan)?'unknown':pageChanged(p)?'changed':'unchanged';
      const states=resolvable.map(id=>stateOf(evidencePage.get(id) as number));
      const ref=(impact:'changed'|'unchanged'|'undetermined')=>({matrixId:e.id,goalId:String(e.goal_id),membershipId:rowMembership,paperVersionId:version,parseRevisionId:parseId,dimensionIds:[...new Set(cellRefs.filter(c=>c.evidenceIds.some(id=>{const p=evidencePage.get(id);return p!==undefined&&stateOf(p)==='changed';})).map(c=>c.dimensionId))],evidenceIds:impact==='undetermined'?resolvable:resolvable.filter(id=>stateOf(evidencePage.get(id) as number)==='changed')});
      if(states.includes('unknown'))rows.push({triggerKind:'new_parse',artifactType:'comparison_matrix',artifactId:e.id,impact:'undetermined',changedPages:[],reason:`比较矩阵行（成员 ${rowMembership}）引用的来源页超出本次解析覆盖范围，影响无法判定`,comparisonRef:ref('undetermined')});
      else{
       const affected=[...new Set(resolvable.map(id=>evidencePage.get(id) as number).filter(p=>stateOf(p)==='changed'))].sort((a,b)=>a-b);
       if(affected.length)rows.push({triggerKind:'new_parse',artifactType:'comparison_matrix',artifactId:e.id,impact:'changed',changedPages:affected,reason:`比较矩阵行（成员 ${rowMembership}）引用的来源页 [${affected.map(p=>p+1).join(',')}] 已变化`,comparisonRef:ref('changed')});
       else rows.push({triggerKind:'new_parse',artifactType:'comparison_matrix',artifactId:e.id,impact:'unchanged',changedPages:[],reason:`比较矩阵行（成员 ${rowMembership}）引用的来源页均未变化`,comparisonRef:ref('unchanged')});
      }
     }
    }
   }
  }
  // 同页未变/引用页未变/整版本未变的成果不产生待复核行：负控不误报，未变化判断不进队列。
  return rows.filter(row=>row.impact!=='unchanged');
 }
 async runParse(raw:unknown):Promise<ParseRunResult>{
  try{
   assertJson(raw);if(Buffer.byteLength(encode(raw))>16*1024*1024)throw new StoreError('PARSE_SIZE_LIMIT');
   const request=RunParseSchema.parse(raw);
   const adapter:ParseAdapter=request.adapterKind==='local_default'?this.localAdapter:this.offlineAdapter;
   const state0=this.checked(await this.vault.readSnapshot());
   const version=this.target(state0,request.paperVersionId,'paper_version'),paper=this.target(state0,version.paper_id,'paper'),asset=this.target(state0,version.asset_id,'asset');
   const id='parse_'+digest(encode([request.paperVersionId,request.adapterKind,adapter.id,adapter.version,adapter.configDigest(request.offlinePayload??null),request.requestId])).slice(0,32);
   const priorRequest=Object.values(state0.entities).find(e=>e.entity_type==='parse_revision'&&e.creation_request_id===request.requestId);
   if(priorRequest&&(priorRequest.id!==id||(request.parentParseId!==undefined&&priorRequest.parent_parse_id!==request.parentParseId)))throw new StoreError('PARSE_REQUEST_REUSE');
   if(state0.entities[id])return await this.commitParse(state0.entities[id]);
   const parentCandidate=request.parentParseId??Object.values(state0.entities).filter(e=>e.entity_type==='parse_revision'&&e.parse_status==='parsed'&&e.paper_version_id===request.paperVersionId).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)))[0]?.id??null;
   if(parentCandidate){const parent=this.target(state0,String(parentCandidate),'parse_revision');if(parent.paper_version_id!==version.id||parent.parse_status!=='parsed')throw new StoreError('PARSE_VERSION_MISMATCH');}
   let blocks:ParseBlock[],coveredPages:number[],pageCount:number,pageTexts:string[],failureReason:string|null=null,textSnapshot:ParseTextSnapshot|undefined;
   try{
    const assetBytes=await this.readAsset(asset);
    const result=await adapter.run(assetBytes,request.offlinePayload??null,()=>this.cancelFlags.get(request.requestId)===true);
    blocks=result.blocks;coveredPages=result.coveredPages;pageCount=result.pageCount;pageTexts=result.pageTexts;
    textSnapshot=makeParseTextSnapshot(pageCount,pageTexts);
    if(Buffer.byteLength(encode({blocks,text_snapshot:textSnapshot,page_text_sha256:pageTextSha256List(pageTexts),covered_pages:coveredPages}))+8192>PARSE_RESULT_MAX_BYTES)throw new StoreError('PARSE_TEXT_SNAPSHOT_LIMIT');
   }catch(error){
    textSnapshot=undefined;
    const code=(error as{code?:string}).code;
    if(code==='PARSE_CANCELLED'){blocks=[];coveredPages=[];pageCount=0;pageTexts=[];failureReason='用户取消：本条修订记录取消状态，不含解析结果；旧解析保持可读。';}
    else{blocks=[];coveredPages=[];pageCount=0;pageTexts=[];failureReason='解析失败：'+String((error as Error).message).slice(0,500)+'；旧解析保持可读，原文阅读与记笔记不受影响。';}
   }
   const timestamp=new Date().toISOString();
   const status=failureReason===null?'parsed':failureReason.startsWith('用户取消')?'cancelled':'failed';
   const entity:Entity={schema_version:'1.0',entity_type:'parse_revision',id,revision:1,created_at:timestamp,updated_at:timestamp,lifecycle:'active',paper_version_id:version.id,paper_id:paper.id,asset_sha256:asset.sha256,adapter_kind:adapter.kind,adapter_id:adapter.id,adapter_version:adapter.version,adapter_config_digest:adapter.configDigest(request.offlinePayload??null),adapter_source_note:adapter.kind==='offline_import'?(request.offlinePayload?.parser.source_note??null):null,parent_parse_id:parentCandidate,parse_status:status,page_count:pageCount,covered_pages:coveredPages,blocks,page_text_sha256:pageTextSha256List(pageTexts),failure_reason:failureReason,creation_request_id:request.requestId,...(textSnapshot?{text_snapshot:textSnapshot}:{})};
   // Validate the final complete object as well as the bounded adapter output.
   // A too-large result is a failed attempt, never half a published parsed revision.
   try{assertParseTextSnapshot(entity);}catch(error){if((error as{code?:string}).code!=='PARSE_TEXT_SNAPSHOT_LIMIT')throw error;Object.assign(entity,{parse_status:'failed',page_count:0,covered_pages:[],blocks:[],page_text_sha256:[],failure_reason:'解析失败：PARSE_TEXT_SNAPSHOT_LIMIT；完整正文或元数据超出可恢复容量，未截断，旧解析保持可读。'});delete entity.text_snapshot;}
   if(entity.parse_status==='parsed')this.cachePageTexts(id,pageTexts);
   return await this.commitParse(entity);
  }catch(e){return this.failure(e);}finally{if(raw&&typeof raw==='object'&&typeof(raw as{requestId?:unknown}).requestId==='string')this.cancelFlags.delete((raw as{requestId:string}).requestId);}
 }
 private async readAsset(asset:Entity){
  const stored=asset.stored_path??('assets/'+asset.sha256+'.pdf');
  if(!validAssetLocation(asset.sha256,stored))throw new StoreError('PARSE_ASSET_PATH_INVALID');
  const{readFile}=await import('node:fs/promises'),bytes=await readFile(await checkedPath(this.vault.root,stored));
  if(digest(bytes)!==asset.sha256||bytes.length!==asset.byte_size)throw new StoreError('PARSE_ASSET_CHANGED');
  return new Uint8Array(bytes);
 }
 async listParses(paperVersionId:unknown):Promise<{status:'ready';parses:ParseRevisionRecord[]}|{status:'error'|'read_only';code:string;message:string}>{
  try{
   if(typeof paperVersionId!=='string'||!/^[a-zA-Z][a-zA-Z0-9_-]{0,95}$/.test(paperVersionId))throw new StoreError('PARSE_INVALID_INPUT');
   const s=this.checked(await this.vault.readSnapshot());
   return{status:'ready',parses:Object.values(s.entities).filter(e=>e.entity_type==='parse_revision'&&e.paper_version_id===paperVersionId).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))).map(e=>this.parseDto(e))};
  }catch(e){return this.failure(e);}
 }
 async listPendingReviews(paperVersionId:unknown):Promise<{status:'ready';reviews:PendingReviewRecord[]}|{status:'error'|'read_only';code:string;message:string}>{
  try{
   if(typeof paperVersionId!=='string'||!/^[a-zA-Z][a-zA-Z0-9_-]{0,95}$/.test(paperVersionId))throw new StoreError('PARSE_INVALID_INPUT');
   const s=this.checked(await this.vault.readSnapshot());
   return{status:'ready',reviews:Object.values(s.entities).filter(e=>e.entity_type==='parse_pending_review'&&e.paper_version_id===paperVersionId&&e.review_status==='pending').map(e=>this.reviewDto(e))};
  }catch(e){return this.failure(e);}
 }
 async listAnchorRepairs(paperVersionId:unknown):Promise<{status:'ready';repairs:AnchorRepairRecord[]}|{status:'error'|'read_only';code:string;message:string}>{
  try{
   if(typeof paperVersionId!=='string'||!/^[a-zA-Z][a-zA-Z0-9_-]{0,95}$/.test(paperVersionId))throw new StoreError('PARSE_INVALID_INPUT');
   const s=this.checked(await this.vault.readSnapshot());
   return{status:'ready',repairs:Object.values(s.entities).filter(e=>e.entity_type==='anchor_repair'&&e.paper_version_id===paperVersionId).map(e=>this.repairDto(e))};
  }catch(e){return this.failure(e);}
 }
 private async updateReview(id:string,expectedRevision:number,toStatus:'resolved_unchanged'|'resolved_reviewed'|'dismissed',note:string,raw:unknown):Promise<PendingResolveResult>{
  try{
   assertJson(raw);
   const prefix='presolve_'+digest(encode((raw as{requestId:string}).requestId)).slice(0,24)+'_';
   const operation=prefix+digest(encode({id,toStatus,note})).slice(0,32);
   for(let attempt=0;attempt<4;attempt++){
    const state=this.checked(await this.vault.readSnapshot()),prior=state.entities[id];
    const known=state.commit.ledger[operation];
    if(known?.receipt.status==='applied'&&known.receipt.affected_entity_ids.includes(id))return{status:'already_applied',record:this.reviewDto(prior),storeRevision:state.revision};
    if(Object.keys(state.commit.ledger).some(k=>k.startsWith(prefix)))throw new StoreError('PARSE_REQUEST_REUSE');
    if(!prior||prior.entity_type!=='parse_pending_review'||prior.lifecycle!=='active')throw new StoreError('PARSE_MISSING_TARGET');
    if(prior.revision!==expectedRevision)return{status:'error',code:'STALE_REVISION',message:'另一窗口已更新这条待复核；请刷新后重试。'};
    const timestamp=new Date().toISOString();
    const entity={...prior,review_status:toStatus,history:[...prior.history,{review_status:toStatus,at:timestamp,note}],revision:expectedRevision+1,updated_at:timestamp};
    const receipt=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:operation,entities:[entity]});
    if(receipt.status==='applied')return{status:'saved',record:this.reviewDto(entity),storeRevision:state.revision+1};
    if(receipt.error_code==='STALE_REVISION'||receipt.error_code==='IDEMPOTENCY_REUSE')continue;
    return{status:'error',code:receipt.error_code??'PARSE_WRITE_FAILED',message:'待复核状态写入未确认，请重试。'};
   }
   throw new StoreError('PARSE_BUSY');
  }catch(e){return this.failure(e);}
 }
 async resolvePendingReview(raw:unknown){const r=ResolvePendingSchema.parse(raw);return this.updateReview(r.reviewId,r.expectedRevision,r.toStatus,r.note,raw);}
 private latestParsed(state:Snapshot,version:string){return Object.values(state.entities).filter(e=>e.entity_type==='parse_revision'&&e.parse_status==='parsed'&&e.paper_version_id===version).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)))[0];}
 async proposeAnchorRepair(raw:unknown):Promise<RepairResult>{
  try{
   assertJson(raw);const r=ProposeRepairSchema.parse(raw);
   const state=this.checked(await this.vault.readSnapshot());
   const evidence=this.target(state,r.evidenceId,'evidence');
   const version=evidence.anchor.paper_version_id;
   const parse=r.parseId?this.target(state,r.parseId,'parse_revision'):this.latestParsed(state,version);
   if(!parse||parse.parse_status!=='parsed')throw new StoreError('PARSE_NO_PARSED_REVISION');
   if(parse.paper_version_id!==version)throw new StoreError('PARSE_VERSION_MISMATCH');
   if(parse.asset_sha256!==evidence.anchor.asset_sha256)throw new StoreError('PARSE_VERSION_MISMATCH');
   const quote=String(evidence.anchor.quote??'').trim();
   if(parse.text_snapshot!==undefined)this.cachePageTexts(parse.id,parse.text_snapshot.page_texts);
   if(this.pageTextCache.has(parse.id)&&encode(pageTextSha256List(this.pageTextCache.get(parse.id)!))!==encode(parse.page_text_sha256))throw new StoreError('PARSE_TEXT_REVISION_MISMATCH');
   if(!this.pageTextCache.has(parse.id)){
    if(parse.adapter_kind!=='local_default')throw new StoreError('PARSE_PAGE_TEXTS_UNAVAILABLE');
    const asset=Object.values(state.entities).find(e=>e.entity_type==='asset'&&e.sha256===parse.asset_sha256);
    if(!asset)throw new StoreError('PARSE_ASSET_MISSING');
    const rerun=await this.localAdapter.run(await this.readAsset(asset),null,()=>false);
    if(encode(pageTextSha256List(rerun.pageTexts))!==encode(parse.page_text_sha256))throw new StoreError('PARSE_TEXT_REVISION_MISMATCH');
    this.cachePageTexts(parse.id,rerun.pageTexts);
   }
   const candidates:{match_kind:'exact'|'fuzzy';page_index:number;page_label:string|null;quote:string;note:string}[]=[];
   if(quote){
    for(let p=0;p<parse.page_text_sha256.length&&candidates.length<20;p++){
     const pageText=this.pageTextOf(parse,p);
     if(!pageText)continue;
     if(pageText.includes(quote))candidates.push({match_kind:'exact',page_index:p,page_label:p===evidence.anchor.page_index?evidence.anchor.page_label:null,quote,note:'该页包含完整摘录；仅页级文字匹配，不含准确矩形，重复命中须人工选择'});
    }
    const tokens=quote.split(/\s+/).filter(t=>t.length>1);
    if(tokens.length){
     for(let p=0;p<parse.page_text_sha256.length&&candidates.length<20;p++){
      const pageText=this.pageTextOf(parse,p);
      if(!pageText)continue;
      const pageTokens=new Set(pageText.split(/\s+/));
      const hit=tokens.filter(t=>pageTokens.has(t)).length;
      if(hit/Math.max(tokens.length,1)>=0.6&&!candidates.some(c=>c.page_index===p))candidates.push({match_kind:'fuzzy',page_index:p,page_label:p===evidence.anchor.page_index?evidence.anchor.page_label:null,quote,note:`词元重合 ${hit}/${tokens.length}：仅候选，不算已精准回跳`});
     }
    }
   }
   const timestamp=new Date().toISOString();
   const id='anchor_repair_'+digest(encode([r.evidenceId,parse.id,evidence.anchor.page_index,digest(encode(quote))])).slice(0,32);
   const entity:Entity={schema_version:'1.0',entity_type:'anchor_repair',id,revision:1,created_at:timestamp,updated_at:timestamp,lifecycle:'active',evidence_id:evidence.id,paper_version_id:version,trigger_parse_id:parse.id,old_anchor:structuredClone(evidence.anchor),candidates,chosen_index:null,new_anchor:null,repair_status:'proposed',history:[{repair_status:'proposed',at:timestamp,note:'自动生成候选；精确=同页完整匹配，模糊=词元重合仅供人工核对'}]};
   const w=await this.writeOnce<AnchorRepairRecord>(entity);
   if(w.status==='error'||w.status==='read_only')return{status:w.status,code:String((w as{code?:string}).code??'PARSE_WRITE_FAILED'),message:w.message??''};
   const finalState=this.checked(await this.vault.readSnapshot());
   return{status:w.status==='saved'?'saved':'already_applied',record:this.repairDto(finalState.entities[id]),storeRevision:finalState.revision};
  }catch(e){return this.failure(e);}
 }
  /** Only a process-local accelerator; successful new revisions persist the complete validated snapshot. */
 private pageTextCache=new Map<string,string[]>();
 private pageTextOf(parse:Entity,pageIndex:number):string|null{
  const cached=this.pageTextCache.get(parse.id);
  if(cached)return cached[pageIndex]??null;
  return null;
 }
 /** 为 propose 提供真实页文本（由调用方 runParse 后通过再解析写入缓存；离线导入也走这里）。 */
 cachePageTexts(parseId:string,pageTexts:string[]){this.pageTextCache.set(parseId,[...pageTexts]);}
 async confirmAnchorRepair(raw:unknown):Promise<RepairResult>{
  try{
   assertJson(raw);const r=ConfirmRepairSchema.parse(raw);
   const prefix='repairconf_'+digest(encode([r.repairId,r.requestId])).slice(0,32)+'_',operation=prefix+digest(encode(r)).slice(0,24);
   const state=this.checked(await this.vault.readSnapshot()),prior=state.entities[r.repairId];
   if(!prior||prior.entity_type!=='anchor_repair'||prior.lifecycle!=='active')throw new StoreError('PARSE_MISSING_TARGET');
   if(state.commit.ledger[operation]?.receipt.status==='applied')return{status:'already_applied',record:this.repairDto(prior),storeRevision:state.revision};
   if(Object.keys(state.commit.ledger).some(k=>k.startsWith(prefix)))throw new StoreError('PARSE_REQUEST_REUSE');
   if(prior.repair_status!=='proposed')throw new StoreError('PARSE_REPAIR_ALREADY_CLOSED');
   if(prior.revision!==r.expectedRevision)return{status:'error',code:'STALE_REVISION',message:'另一窗口已更新修复记录；请刷新后重试。'};
   const candidate=prior.candidates[r.chosenIndex];
   if(!candidate)throw new StoreError('PARSE_CANDIDATE_MISSING');
   if(candidate.match_kind==='fuzzy'&&!String(r.note||'').trim())throw new StoreError('PARSE_FUZZY_NEEDS_NOTE');
   const timestamp=new Date().toISOString();
   const old=prior.old_anchor;
   const newAnchor={...structuredClone(old),page_index:candidate.page_index,page_label:r.pageLabel,quote:candidate.quote,rectangles:[[0,0,1,1]]};
   const entity={...prior,chosen_index:r.chosenIndex,new_anchor:newAnchor,repair_status:'confirmed',history:[...prior.history,{repair_status:'confirmed',at:timestamp,note:(r.note||'用户确认候选')+'；旧锚点与几何保留于 old_anchor；新锚点仅确认页级文字，整页框不代表精确选区'}],revision:r.expectedRevision+1,updated_at:timestamp};
   const receipt=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:operation,entities:[entity]});
   if(receipt.status==='applied')return{status:'saved',record:this.repairDto(entity),storeRevision:state.revision+1};
   return{status:'error',code:receipt.error_code??'PARSE_WRITE_FAILED',message:'修复确认写入未确认，请以原请求重试。'};
  }catch(e){return this.failure(e);}
 }
 async rejectAnchorRepair(raw:unknown):Promise<RepairResult>{
  try{
   assertJson(raw);const r=RejectRepairSchema.parse(raw);
   const prefix='repairrej_'+digest(encode([r.repairId,r.requestId])).slice(0,32)+'_',operation=prefix+digest(encode(r)).slice(0,24);
   const state=this.checked(await this.vault.readSnapshot()),prior=state.entities[r.repairId];
   if(!prior||prior.entity_type!=='anchor_repair'||prior.lifecycle!=='active')throw new StoreError('PARSE_MISSING_TARGET');
   if(state.commit.ledger[operation]?.receipt.status==='applied')return{status:'already_applied',record:this.repairDto(prior),storeRevision:state.revision};
   if(Object.keys(state.commit.ledger).some(k=>k.startsWith(prefix)))throw new StoreError('PARSE_REQUEST_REUSE');
   if(prior.repair_status!=='proposed')throw new StoreError('PARSE_REPAIR_ALREADY_CLOSED');
   if(prior.revision!==r.expectedRevision)return{status:'error',code:'STALE_REVISION',message:'另一窗口已更新修复记录；请刷新后重试。'};
   const timestamp=new Date().toISOString();
   const entity={...prior,repair_status:'rejected',history:[...prior.history,{repair_status:'rejected',at:timestamp,note:r.note||'用户拒绝候选；旧锚点原样保留'}],revision:r.expectedRevision+1,updated_at:timestamp};
   const receipt=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:operation,entities:[entity]});
   if(receipt.status==='applied')return{status:'saved',record:this.repairDto(entity),storeRevision:state.revision+1};
   return{status:'error',code:receipt.error_code??'PARSE_WRITE_FAILED',message:'拒绝写入未确认，请以原请求重试。'};
  }catch(e){return this.failure(e);}
 }
}

import{packageLifecyclePlan}from'./ResourceLifecyclePlan';
import {randomUUID} from 'node:crypto';
import {assertJson} from '../../shared/workspace';
import {ResourceLifecyclePreviewSchema,ResourceLifecycleConfirmSchema,type ResourceLifecyclePreview,type ResourceLifecycleResult,type ResourceLifecycleBlocker,type ResourceLifecycleConfirmation} from '../../shared/resource-lifecycle-api';
import type {ResourceUse,ReferenceResource} from '../../shared/resource-reference-api';
import {VaultStore,type Snapshot,type Entity} from '../store/VaultStore';
import {CommandService,type PutEntities} from '../store/CommandService';
import {digest,StoreError} from '../store/storage-io';
import {requirePlainParent} from '../exchange/ResearchPackageStore';
import {captureReferenceState} from './ResourceReferenceCapture';
import {readLifecycleReceipt,readPackageDeletionMembers} from './ResourceLifecycleHistory';
import type {ReferenceGraph} from './ResourceReferenceGraph';
const fail=(code:string,status:'error'|'conflict'='error')=>({status,code,message:status==='conflict'?'资料或使用位置已变化，请保留当前内容并重新检查；不会自动级联处理其他资料。':'无法确认操作结果，请保留原请求和当前内容后重试；不要自动生成新的请求。'}as const);
function failure(error:unknown){const code=(error as{code?:unknown})?.code;return fail(typeof code==='string'&&/^[A-Z0-9_]{1,80}$/.test(code)?code:'RESOURCE_LIFECYCLE_UNAVAILABLE');}
const supported=(resource:ReferenceResource)=>!['workspace','view','canvas_node_view'].includes(resource.type);
function inspect(graph:ReferenceGraph,snapshot:Snapshot,resource:ReferenceResource,target:string){
 const blockers:ResourceLifecycleBlocker[]=[],retainedUses:ResourceUse[]=[];
 if(!supported(resource))blockers.push({code:'RESOURCE_LIFECYCLE_UNSUPPORTED',resourceId:resource.id});
 const transition=target==='deleted'?['active','archived'].includes(resource.lifecycle):resource.lifecycle==='deleted';
 if(!transition)blockers.push({code:'RESOURCE_TRANSITION_INVALID',resourceId:resource.id});
 if(!Number.isSafeInteger(snapshot.revision+1)||!Number.isSafeInteger(resource.revision+1))blockers.push({code:'RESOURCE_REVISION_LIMIT',resourceId:resource.id});
 for(const use of graph.uses.get(resource.id)??[]){
  if(use.category==='canonical'&&use.ownerId===resource.id)continue;
  if(use.category==='canonical'&&snapshot.entities[use.ownerId]?.entity_type==='reading_package'){retainedUses.push(use);continue;}
  if(use.frozen||use.category==='external_task'||(use.category==='canonical'&&use.ownerState==='deleted'))retainedUses.push(use);
  else if(target==='deleted')blockers.push({code:'RESOURCE_REFERENCED',resourceId:resource.id,use});
 }
 if(target!=='deleted'&&resource.type!=='reading_package')for(const [id,uses]of graph.uses){
  if(id===resource.id)continue;
  const dependency=uses.find(u=>u.category==='canonical'&&u.ownerId===resource.id&&!u.frozen);
  const allowed=target==='active'?['active']:['active','archived'];
  if(dependency&&(!Object.hasOwn(snapshot.entities,id)||!allowed.includes(snapshot.entities[id].lifecycle)))blockers.push({code:'RESOURCE_DEPENDENCY_UNAVAILABLE',resourceId:id,use:dependency});
 }
 return{blockers,retainedUses};
}
function inspectBatch(graph:ReferenceGraph,snapshot:Snapshot,resource:ReferenceResource,target:string,related:ReferenceResource[]=[]){
 const members=[resource,...related],ids=new Set(members.map(r=>r.id));const analyses=members.map(r=>inspect(graph,snapshot,r,target));
 return{blockers:analyses.flatMap(a=>a.blockers).filter(b=>!(b.code==='RESOURCE_REFERENCED'&&b.use?.category==='canonical'&&ids.has(b.use.ownerId))&&!(target!=='deleted'&&b.code==='RESOURCE_DEPENDENCY_UNAVAILABLE'&&ids.has(b.resourceId))),retainedUses:analyses.flatMap(a=>a.retainedUses)};
}
/** Main-only lifecycle service. All writes go through CommandService. Original files,
 * canonical content and immutable history are retained; no physical deletion route exists. */
export class ResourceLifecycleService{
 constructor(private readonly root:string,private readonly schema:Record<string,unknown>){}
 private async open(){await requirePlainParent(this.root);return VaultStore.openExisting(this.root,{readLimits:{commitBytes:32*1024*1024,objectBytes:32*1024*1024}});}
 async preview(raw:unknown):Promise<ResourceLifecyclePreview>{
  try{
   assertJson(raw);const p=ResourceLifecyclePreviewSchema.safeParse(raw);if(!p.success)return fail('RESOURCE_LIFECYCLE_INVALID_REQUEST');
   const vault=await this.open();return await vault.withWriter(async()=>{
    const snapshot=await vault.readSnapshot(),{graph,observation}=await captureReferenceState(vault,snapshot),resource=graph.resources.find(r=>r.id===p.data.resourceId);
    if(!resource)return fail('REFERENCE_RESOURCE_UNAVAILABLE');
    const deletedMembers=p.data.targetLifecycle!=='deleted'&&resource.type==='reading_package'?await readPackageDeletionMembers(vault,snapshot,snapshot.entities[resource.id]):new Set<string>();const plan=packageLifecyclePlan(snapshot,graph,resource,p.data.targetLifecycle,deletedMembers),analysis=inspectBatch(graph,snapshot,resource,p.data.targetLifecycle,plan?.related);if(plan&&p.data.targetLifecycle!=='deleted')analysis.blockers=analysis.blockers.filter(b=>!plan.related.some(r=>r.id===b.resourceId));
    if(plan&&plan.related.length>=500)analysis.blockers.push({code:'RESOURCE_BATCH_LIMIT',resourceId:resource.id});
    if(!observation.complete)analysis.blockers.unshift({code:'RESOURCE_COVERAGE_INCOMPLETE',resourceId:resource.id});
    return{status:'preview',resource,targetLifecycle:p.data.targetLifecycle,canApply:analysis.blockers.length===0,...(plan?{relatedResources:plan.related,retainedResources:plan.retained}:{}),...analysis,...observation,proposal:{...p.data,...(plan?{relatedResources:plan.related.map(r=>({id:r.id,revision:r.revision}))}:{}),expectedResourceRevision:resource.revision,expectedStoreRevision:snapshot.revision,observationSha256:observation.observationSha256,requestId:'rlq_'+randomUUID().replaceAll('-','')}};
   });
  }catch(e){return failure(e);}
 }
 async apply(raw:unknown):Promise<ResourceLifecycleResult>{
  let request:ResourceLifecycleConfirmation;
  try{assertJson(raw);const p=ResourceLifecycleConfirmSchema.safeParse(raw);if(!p.success)return fail('RESOURCE_LIFECYCLE_INVALID_REQUEST');request=p.data;}catch{return fail('RESOURCE_LIFECYCLE_INVALID_REQUEST');}
  try{
   const vault=await this.open(),key='rlc_'+digest('resource-lifecycle@1:'+request.requestId);
   const known=async(snapshot:Snapshot)=>{
    const r=await readLifecycleReceipt(vault,snapshot,key,request);
    return r.status==='known'?{status:'already_applied' as const,receipt:r.receipt,resource:r.resource}:r.status==='conflict'?fail(r.code,'conflict'):null;
   };
   const prepared=await vault.withWriter(async()=>{
    const snapshot=await vault.readSnapshot(),replay=await known(snapshot);if(replay)return{result:replay};
    if(snapshot.recovered)throw new StoreError('REFERENCE_HEAD_RECOVERY_REQUIRED');
    if(snapshot.revision!==request.expectedStoreRevision)return{result:fail('STALE_REVISION','conflict')};
    const current=Object.hasOwn(snapshot.entities,request.resourceId)?snapshot.entities[request.resourceId]:undefined;
    if(!current||current.revision!==request.expectedResourceRevision)return{result:fail('RESOURCE_REVISION_CHANGED','conflict')};
    if((request.relatedResources?.length??0)>=500)return{result:fail('RESOURCE_BATCH_LIMIT')};
    const entity:Entity={...structuredClone(current),lifecycle:request.targetLifecycle,revision:current.revision+1,updated_at:new Date().toISOString()};
    const command:PutEntities={type:'put_entities',origin:'local_user',base_revision:request.expectedStoreRevision,idempotency_key:key,entities:[entity,...(request.relatedResources??[]).map(ref=>{const old=snapshot.entities[ref.id];if(!old||old.revision!==ref.revision||ref.id===entity.id)throw Error('related changed');return{...structuredClone(old),revision:old.revision+1,lifecycle:request.targetLifecycle,updated_at:entity.updated_at};})]};return{command};
   });
   if(prepared.result)return prepared.result;
   let guardRan=false;
   const receipt=await new CommandService(vault,this.schema).executeGuarded(prepared.command!,async snapshot=>{
    guardRan=true;
    const{graph,observation}=await captureReferenceState(vault,snapshot);
    if(observation.observationSha256!==request.observationSha256)return{status:'conflict',code:'RESOURCE_OBSERVATION_CHANGED'};
    if(!observation.complete)return{status:'conflict',code:'RESOURCE_COVERAGE_INCOMPLETE'};
    const resource=graph.resources.find(r=>r.id===request.resourceId);if(!resource)return{status:'conflict',code:'REFERENCE_RESOURCE_UNAVAILABLE'};
    const deletedMembers=request.targetLifecycle!=='deleted'&&resource.type==='reading_package'?await readPackageDeletionMembers(vault,snapshot,snapshot.entities[resource.id]):new Set<string>();const plan=packageLifecyclePlan(snapshot,graph,resource,request.targetLifecycle,deletedMembers);if(JSON.stringify(request.relatedResources??[])!==JSON.stringify(plan?.related.map(r=>({id:r.id,revision:r.revision}))??[]))return{status:'conflict',code:'RESOURCE_PLAN_CHANGED'};if(!plan&&request.relatedResources?.length)return{status:'conflict',code:'RESOURCE_PLAN_CHANGED'};const blockers=inspectBatch(graph,snapshot,resource,request.targetLifecycle,plan?.related).blockers.filter(b=>request.targetLifecycle==='deleted'||!plan?.related.some(r=>r.id===b.resourceId));const first=blockers[0];return first?{status:'conflict',code:first.code}:null;
   });
   if(receipt.status==='applied'&&guardRan)return{status:'applied',receipt,resource:structuredClone(prepared.command!.entities[0])};
   // A concurrent submission may have committed the same request with its own timestamp.
   // Authenticate its original tuple/history instead of presenting a spurious key collision.
   const replay=await vault.withWriter(async()=>known(await vault.readSnapshot()));if(replay)return replay;
   return fail(receipt.error_code??'RESOURCE_LIFECYCLE_UNAVAILABLE',receipt.status==='conflict'?'conflict':'error');
  }catch(e){return failure(e);}
 }
}

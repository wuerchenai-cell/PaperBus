import {ResourceReferenceRequestSchema,type ResourceCatalogResult,type ResourceUsesResult} from '../../shared/resource-reference-api';
import {VaultStore} from '../store/VaultStore';
import {requirePlainParent} from '../exchange/ResearchPackageStore';
import {captureReferenceState} from './ResourceReferenceCapture';
function failure(error:unknown){const code=(error as{code?:unknown})?.code;return{status:'error' as const,code:typeof code==='string'&&/^[A-Z0-9_]{1,80}$/.test(code)?code:'REFERENCE_INSPECTION_FAILED',message:'暂时无法检查这份资料库，请保留当前内容后重试；原资料未改动。'};}
/** Lazy, bounded inspection of an existing project. It never opens a create/repair route. */
export class ResourceReferenceService{
 constructor(private readonly root:string){}
 private async capture(){
  await requirePlainParent(this.root);const vault=await VaultStore.openExisting(this.root,{readLimits:{commitBytes:32*1024*1024,objectBytes:32*1024*1024}});
  return vault.withWriter(async()=>captureReferenceState(vault,await vault.readSnapshot()));
 }
 async listReferenceResources():Promise<ResourceCatalogResult>{try{const{graph,observation}=await this.capture();return{status:'ready',resources:graph.resources,...observation};}catch(e){return failure(e);}}
 async inspectResourceUses(raw:unknown):Promise<ResourceUsesResult>{
  const parsed=ResourceReferenceRequestSchema.safeParse(raw);if(!parsed.success)return{status:'error',code:'REFERENCE_INVALID_REQUEST',message:'请选择当前资料库中的一份资料。'};
  try{const{graph,observation}=await this.capture(),resource=graph.resources.find(r=>r.id===parsed.data.resourceId);if(!resource)return{status:'error',code:'REFERENCE_RESOURCE_UNAVAILABLE',message:'这份资料已变化或当前版本无法识别，请刷新目录。'};return{status:'ready',resource,uses:graph.uses.get(resource.id)??[],...observation};}catch(e){return failure(e);}
 }
}

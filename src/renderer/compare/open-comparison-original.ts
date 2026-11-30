import type {PaperAsset} from '../../shared/workspace-api';
import type {ProjectContext} from '../../shared/project-context';
import {isProjectContext} from '../../shared/project-context';
import type {ResourceLibraryApi,ResourceOpenRequest,ResolvedLibraryResource} from '../../shared/resource-library-api';
import {isValidEntityId} from '../../shared/domain';

export interface ComparisonOriginalBinding {
 projectKey:string;
 paperVersionId:string;
 assetSha256:string;
}

/** A source request is bound to its exact version and project, never to a file
 * name or the workbench's currently selected paper. This is not an evidence. */
export function assertComparisonOriginalBinding(
 binding:ComparisonOriginalBinding|undefined,
 context:ProjectContext,
 resolved?:ResolvedLibraryResource,
):void {
 if(!binding)return;
 if(!isProjectContext(context)||context.path_key!==binding.projectKey)throw Error('COMPARISON_PROJECT_CHANGED');
 if(resolved&&(resolved.status!=='ready'||resolved.resource.entity_type!=='paper_version'||
  resolved.resource.entity_id!==binding.paperVersionId||resolved.paper?.paperVersionId!==binding.paperVersionId||
  resolved.paper.sha256!==binding.assetSha256))throw Error('COMPARISON_SOURCE_CHANGED');
}

export async function openComparisonOriginal(options:{
 source:PaperAsset;
 api:Pick<ResourceLibraryApi,'listResourceLibrary'>&{getProjectContext():Promise<ProjectContext>};
 open:(request:ResourceOpenRequest,binding:ComparisonOriginalBinding)=>Promise<void>;
 active?:()=>boolean;
}):Promise<void> {
 const id=options.source.paperVersionId,sha=options.source.sha256;
 if(!isValidEntityId(id)||!/^[a-f0-9]{64}$/.test(sha)||options.active?.()===false)throw Error('COMPARISON_SOURCE_UNAVAILABLE');
 const context=await options.api.getProjectContext();
 if(!isProjectContext(context))throw Error('COMPARISON_PROJECT_UNCONFIRMED');
 const binding={projectKey:context.path_key,paperVersionId:id,assetSha256:sha};
 const catalog=await options.api.listResourceLibrary();
 if(!('resources'in catalog))throw Error('COMPARISON_CATALOG_UNAVAILABLE');
 const resource=catalog.resources.find(r=>r.entity_type==='paper_version'&&r.entity_id===id&&r.asset_sha256===sha&&r.paper_version_ids.includes(id));
 if(!resource||!Number.isInteger(resource.revision)||resource.revision<1)throw Error('COMPARISON_SOURCE_UNAVAILABLE');
 assertComparisonOriginalBinding(binding,await options.api.getProjectContext());
 if(options.active?.()===false)throw Error('COMPARISON_PROJECT_CHANGED');
 await options.open({resource:{entity_id:id,entity_type:'paper_version',revision:resource.revision},paperVersionId:id,intent:'open'},binding);
}

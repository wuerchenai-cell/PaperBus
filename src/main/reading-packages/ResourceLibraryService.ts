import type {ResourceLibrarySnapshot,LibraryResource,ResolvedLibraryResource,LibraryBibliography} from '../../shared/resource-library-api';
import {normalizeBibliography} from '../../shared/bibliography-api';
import {CitationKeySchema} from '../../shared/reference-details';
import {z} from 'zod';
import {CatalogResourceRefSchema} from '../../shared/reading-package-api';
import {assertJson,IdSchema} from '../../shared/workspace';
import {WorkspaceService} from '../workspace/WorkspaceService';
import {PaperArtifactSchema} from '../../shared/paper-artifact-api';
import {PaperMapStore} from '../workspace/PaperMapStore';
import {PaperHtmlStore,htmlMetadata} from '../workspace/PaperHtmlStore';
import schema from '../../shared/schemas/entities.schema.json';
import {VaultStore} from '../store/VaultStore';
import {projectReadingCatalog,ReadingPackageCatalog} from './ReadingPackageCatalog';
import {digest} from '../store/storage-io';
import {ReadingPackageImportRecordSchema} from '../../shared/package-import-api';
import {parseReadingManifest} from '../../shared/reading-package-api';
import type {ReadingCatalogItem} from '../../shared/reading-package-api';
/** Project only interpretable metadata. Unknown future fields stay in their
 * canonical record; they cannot make an otherwise usable directory disappear. */
export function projectLibraryBibliography(paper:Record<string,any>|undefined):LibraryBibliography|undefined{
 if(!paper||paper.entity_type!=='paper'||paper.lifecycle!=='active')return;
 try{
  const fields=normalizeBibliography({title:paper.title,authors:paper.authors,year:paper.year??null,venue:paper.venue??null,doi:paper.doi??null});
  const key=CitationKeySchema.safeParse(paper.bibliography_details?.citation_key);
  const citationKey=key.success?key.data??null:null;
  if(!fields.authors.length&&fields.year===null&&!fields.venue&&!fields.doi&&!citationKey)return;
  return{authors:[...fields.authors],year:fields.year,venue:fields.venue,doi:fields.doi,citation_key:citationKey};
 }catch{return;}
}
/** Read-only metadata projection, no copied notes/HTML, no second search database. */
export class ResourceLibraryService{
 constructor(private vault:VaultStore){}
 async createComparison(raw:unknown){
  try{assertJson(raw);const r=z.object({title:z.string().trim().min(1).max(300),paperVersionIds:z.tuple([IdSchema,IdSchema]).refine(v=>v[0]!==v[1]),expectedRevision:z.number().int().positive(),requestId:IdSchema}).strict().parse(raw),state=await this.vault.readSnapshot(),known=state.entities['rp_'+digest(r.requestId).slice(0,32)];
   if(known){if(known.origin!=='existing_selection'||known.title!==r.title||JSON.stringify(known.paper_version_ids)!==JSON.stringify(r.paperVersionIds))return{status:'conflict' as const,code:'PACKAGE_REQUEST_REUSE',message:'这个请求标识已用于另一份比较组，现有组未改。',nextAction:'核对已登记比较组，新的目标请明确重新发起。'};if(known.lifecycle!=='active')return{status:'read_only' as const,code:'PACKAGE_EXISTING_ARCHIVED',message:'比较组已归档或回收，尚未重复创建。',nextAction:'从资料管理中明确还原后再打开。'};return{status:'existing' as const,packageId:known.id,paperVersionIds:r.paperVersionIds};}
   const view=await this.list();
   const items:ReadingCatalogItem[]=[];
   for(const id of r.paperVersionIds){const paper=view.resources.find(v=>v.entity_id===id&&v.entity_type==='paper_version');if(!paper)throw Error('source unavailable');items.push({key:'original_'+digest(id).slice(0,24),role:'original',title:paper.title,paper_version_ids:[id],state:'available',resource_ref:{entity_id:id,entity_type:'paper_version',revision:paper.revision}});}
   items.push({key:'comparison_pending',role:'comparison',title:'比较成果',paper_version_ids:r.paperVersionIds,state:'not_provided',reason:'尚未提供比较成果；两篇原文已关联，可先核对来源与条件。'});
   const result=await(await ReadingPackageCatalog.open(this.vault.root,schema)).registerExisting({title:r.title,paperVersionIds:r.paperVersionIds,items,expectedRevision:r.expectedRevision,requestId:r.requestId});
   if(result.status==='registered'||result.status==='existing')return{status:result.status,packageId:result.package.id,paperVersionIds:r.paperVersionIds};return result;
  }catch{return{status:'error' as const,code:'LIBRARY_COMPARISON_UNAVAILABLE',message:'比较组尚未登记，两篇原文保持。',nextAction:'刷新后选择两篇可读取的原文再试。'};}
 }
 async resolve(raw:unknown):Promise<ResolvedLibraryResource>{
  try{assertJson(raw);const request=z.object({packageId:IdSchema.optional(),resource:CatalogResourceRefSchema,paperVersionId:IdSchema.optional(),intent:z.enum(['open','new_view']),includePackageSources:z.boolean().optional(),canvasPoint:z.object({x:z.number().finite().min(-1e7).max(1e7),y:z.number().finite().min(-1e7).max(1e7)}).strict().optional()}).strict().parse(raw),view=await this.list(),resource=view.resources.find(r=>r.entity_id===request.resource.entity_id&&r.entity_type===request.resource.entity_type);
   if(!resource||resource.revision<request.resource.revision)throw Error('resource unavailable');if(request.packageId&&!view.packages.some(p=>p.id===request.packageId&&p.items.some(i=>i.resource_ref?.entity_id===resource.entity_id)))throw Error('wrong package');
   if(request.paperVersionId&&!resource.paper_version_ids.includes(request.paperVersionId))throw Error('wrong paper');
   const state=await this.vault.readSnapshot(),entity=state.entities[resource.entity_id];if(!entity||entity.revision!==resource.revision||entity.lifecycle!=='active')throw Error('resource changed');
   const ws=await WorkspaceService.open(this.vault.root,schema),snapshot=await ws.snapshot();if(snapshot.revision!==state.revision)throw Error('library changed during resolution');
   const primary=entity.entity_type==='paper_version'?entity.id:entity.paper_version_id,paper=snapshot.papers.find(p=>p.paperVersionId===primary),base={status:'ready' as const,resource,...(paper?{paper}:{})};
   if(entity.entity_type==='paper_version'){if(!paper)throw Error('paper unavailable');return base;}
   if(entity.entity_type==='note'){const note=snapshot.notes.find(n=>n.id===entity.id);if(!note)throw Error('note unavailable');return{...base,note};}
   if(entity.entity_type==='paper_artifact'){const artifact=PaperArtifactSchema.parse(entity),note=snapshot.notes.find(n=>n.id===artifact.note_id);if(!note||!paper||note.paper_version_id!==paper.paperVersionId)throw Error('artifact source');
    if(!artifact.package_import||!request.includePackageSources)return{...base,artifact,note};
    try{
     const record=ReadingPackageImportRecordSchema.parse(state.entities[artifact.package_import.import_id]);
     if(record.lifecycle!=='active'||!record.outputs.some(o=>o.entity_id===artifact.id&&o.entity_type==='paper_artifact'&&o.artifact_key===artifact.package_import!.artifact_key))throw Error('source record');
     const manifestFile=record.files.find(f=>f.file==='manifest.json'&&f.sha256===record.manifest_sha256);if(!manifestFile)throw Error('source manifest');
     const bytes=await ws.readAsset(manifestFile.asset_id);if(bytes.length!==manifestFile.bytes||digest(Buffer.from(bytes))!==record.manifest_sha256)throw Error('source manifest digest');
     const manifest=parseReadingManifest(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
     if(manifest.bundleId!==record.source_bundle_id||manifest.bundleRevision!==record.source_bundle_revision)throw Error('source identity');
     const input=manifest.artifacts.find(a=>a.key===artifact.package_import!.artifact_key&&a.status==='provided'&&a.role===artifact.artifact_kind);if(!input)throw Error('source artifact');
     const items=input.sources.map(source=>{const binding=record.papers.find(p=>p.key===source.paperKey),original=manifest.papers.find(p=>p.key===source.paperKey);
      if(!binding||!original||binding.paper_version_id!==paper.paperVersionId||artifact.asset_sha256!==paper.sha256)throw Error('source paper');
      if(source.locator.kind==='page'&&source.locator.pageIndex>=paper.pageCount)throw Error('source page');
      return{paperTitle:original.title,paperVersionId:paper.paperVersionId,assetSha256:paper.sha256,locator:source.locator};
     });
     if((await this.vault.readSnapshot()).revision!==state.revision)throw Error('source changed');
     return{...base,artifact,note,packageSources:{status:'ready',verification:'unreviewed',scope:'artifact',items}};
    }catch{return{...base,artifact,note,packageSources:{status:'unavailable'}};}
   }
   if(entity.entity_type==='paper_map'){if(!paper)throw Error('map source');const result=await(await PaperMapStore.open(this.vault.root,schema)).read({mapId:entity.id,paperVersionId:paper.paperVersionId,assetSha256:paper.sha256});if(result.status!=='ready')throw Error('map unavailable');return{...base,map:result.map};}
   if(entity.entity_type==='paper_html'){if(!paper)throw Error('HTML source');const r=await(await PaperHtmlStore.open(this.vault.root,schema)).readContent({htmlId:entity.id,paperVersionId:paper.paperVersionId,assetSha256:paper.sha256});if(!('entity_type'in r))throw Error('HTML unavailable');return{...base,html:htmlMetadata(r)};}
   throw Error('unsupported open type');
  }catch{return{status:'error',code:'LIBRARY_RESOURCE_UNAVAILABLE',message:'资料或所属包已变化，尚未打开；原成果保留。',nextAction:'刷新资料库后重新选择，勿改动原文件。'};}
 }
 async list():Promise<ResourceLibrarySnapshot>{
  const state=await this.vault.readSnapshot(),projection=projectReadingCatalog(state.entities),resources:LibraryResource[]=[];
  const listed=new Set([...projection.packages.flatMap(p=>p.items.flatMap(i=>i.resource_ref?[i.resource_ref.entity_id]:[])),...projection.legacy.flatMap(i=>i.resource_ref?[i.resource_ref.entity_id]:[])]);
  for(const id of listed){const e=state.entities[id];if(!e||e.lifecycle!=='active')continue;const version=e.entity_type==='paper_version'?e:state.entities[e.paper_version_id],asset=version&&state.entities[version.asset_id];
   const bibliography=e.entity_type==='paper_version'?projectLibraryBibliography(state.entities[e.paper_id]):undefined;
   resources.push({entity_id:id,entity_type:e.entity_type,revision:e.revision,title:e.title||state.entities[e.paper_id]?.title||e.version_label||e.original_filename||'未命名资料',paper_version_ids:e.entity_type==='paper_map'&&e.graph?.version===3?e.paper_bindings.map((p:any)=>p.paper_version_id):version?[version.id]:[],...(asset?.sha256?{asset_sha256:asset.sha256}:{}),...(e.entity_type==='paper_artifact'?{note_id:e.note_id}:{}),...(e.package_import?{external_unreviewed:true}:{}),...(bibliography?{bibliography}:{})});
  }
  return{status:state.recovered?'read_only':projection.status,revision:state.revision,packages:projection.packages,legacy:projection.legacy,resources,unavailable:projection.unavailable};
 }
}

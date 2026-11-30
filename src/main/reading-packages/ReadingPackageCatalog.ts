import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {assertJson,IdSchema,RevisionSchema} from '../../shared/workspace';
import {CatalogItemSchema,type ReadingPackageCatalogRecord,type ReadingCatalogItem,type PackageFailure} from '../../shared/reading-package-api';
import canonicalSchema from '../../shared/schemas/entities.schema.json';
import {entityValidator} from '../store/EntityValidator';
import {VaultStore,type Entity} from '../store/VaultStore';
import {CommandService} from '../store/CommandService';

import {assertReadingPackageLinks,assertCatalogLinks,parseCatalogRecord} from './ReadingPackageLinks';
export {assertReadingPackageLinks,parseCatalogRecord} from './ReadingPackageLinks';
const valid=()=>entityValidator(canonicalSchema);
const failure=(code:string,message='资料包未改动；原资料和编辑保持。'):PackageFailure=>({status:code==='STALE_REVISION'||code==='PACKAGE_REQUEST_REUSE'?'conflict':code==='PACKAGE_READ_ONLY'?'read_only':'error',code,message,nextAction:'刷新资料目录并核对所选来源后重试；不要直接修改资料库文件。'});
export interface CatalogProjection{status:'ready'|'read_only';packages:ReadingPackageCatalogRecord[];legacy:ReadingCatalogItem[];unavailable:{id:string;reason:string}[]}
/** Non-writing compatibility projection: old libraries get a virtual group only. */
export function projectReadingCatalog(entities:Record<string,Entity>):CatalogProjection{
 const packages:ReadingPackageCatalogRecord[]=[],unavailable:CatalogProjection['unavailable']=[],covered=new Set<string>(),validate=valid();
 for(const [id,entity] of Object.entries(entities)){
  if(entity.entity_type!=='reading_package')continue;
  try{const p=parseCatalogRecord(entity);if(p.id!==id)throw Error('identity');assertCatalogLinks(p,entities);if(p.lifecycle==='active')packages.push(p);if(p.lifecycle!=='deleted')for(const item of p.items)if(item.resource_ref)covered.add(item.resource_ref.entity_id);}
  catch{unavailable.push({id,reason:entity.schema_version!=='1.0'?'UNSUPPORTED_PACKAGE_FORMAT':'INVALID_PACKAGE_RECORD'});}
 }
 packages.sort((a,b)=>a.sort_order-b.sort_order||a.imported_at.localeCompare(b.imported_at)||a.id.localeCompare(b.id));
 const legacy:ReadingCatalogItem[]=[];
 for(const e of Object.values(entities).sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))||String(a.id).localeCompare(String(b.id)))){
  if(e.entity_type!=='reading_package'&&!validate(e)){unavailable.push({id:String(e.id),reason:'UNSUPPORTED_RESOURCE_FORMAT'});continue;}
  if(e.lifecycle!=='active'||covered.has(e.id)||!['paper_version','paper_artifact','paper_map','paper_html','note','asset'].includes(e.entity_type))continue;
  if(!validate(e)){unavailable.push({id:String(e.id),reason:'UNSUPPORTED_RESOURCE_FORMAT'});continue;}
  // Assets are represented through their paper version; don't list internal reading copies.
  if(e.entity_type==='asset'&&Object.values(entities).some(v=>(v.entity_type==='paper_version'&&(v.asset_id===e.id||v.source_provenance?.source_asset_id===e.id))||(v.entity_type==='reading_package_import'&&Array.isArray(v.files)&&v.files.some((f:any)=>f?.asset_id===e.id))))continue;
  const role:ReadingCatalogItem['role']=e.entity_type==='paper_version'?'original':e.entity_type==='paper_artifact'?e.artifact_kind:e.entity_type==='paper_html'?'interactive_html':e.entity_type==='paper_map'?'map':'attachment';
  const source=e.entity_type==='paper_version'?e.id:e.paper_version_id;
  const entry=CatalogItemSchema.safeParse({key:'legacy_'+createHash('sha256').update(e.id).digest('hex').slice(0,32),role,title:e.title||entities[e.paper_id]?.title||e.version_label||'未命名资料',paper_version_ids:source?[source]:[],state:'available',resource_ref:{entity_id:e.id,entity_type:e.entity_type,revision:e.revision}});
  if(entry.success)legacy.push(entry.data);else unavailable.push({id:e.id,reason:'INVALID_RESOURCE_BINDING'});
 }
 return{status:unavailable.length?'read_only':'ready',packages,legacy,unavailable};
}
const ExistingSelectionSchema=z.object({title:z.string().min(1).max(300),paperVersionIds:z.array(IdSchema).max(2048),items:z.array(CatalogItemSchema).min(1).max(2048),expectedRevision:RevisionSchema,requestId:IdSchema}).strict();
type Registration={status:'registered'|'existing';revision:number;package:ReadingPackageCatalogRecord}|PackageFailure;
export class ReadingPackageCatalog{
 private constructor(private vault:VaultStore,private commands:CommandService){}
 static async open(root:string,schema:Record<string,unknown>){const vault=await VaultStore.openExisting(root);return new ReadingPackageCatalog(vault,new CommandService(vault,schema));}
 async list():Promise<CatalogProjection&{revision:number}>{const state=await this.vault.readSnapshot(),view=projectReadingCatalog(state.entities);return{...view,status:state.recovered?'read_only':view.status,revision:state.revision};}
 /** Explicitly groups existing resources. External AI import uses W02 provenance, never this route. */
 async registerExisting(raw:unknown):Promise<Registration>{
  try{
   assertJson(raw);const r=ExistingSelectionSchema.parse(raw),state=await this.vault.readSnapshot();
   if(state.recovered)return failure('PACKAGE_READ_ONLY','资料库正在恢复，只读保留现有目录。');
   const view=projectReadingCatalog(state.entities);if(view.status==='read_only')return failure('PACKAGE_READ_ONLY');
   const id='rp_'+createHash('sha256').update(r.requestId).digest('hex').slice(0,32),known=state.entities[id];
   if(known){const p=parseCatalogRecord(known);if(p.origin!=='existing_selection'||p.title!==r.title||!isDeepStrictEqual(p.paper_version_ids,r.paperVersionIds)||!isDeepStrictEqual(p.items,r.items))return failure('PACKAGE_REQUEST_REUSE');return{status:'existing',revision:state.revision,package:p};}
   const now=new Date().toISOString(),orders=Object.values(state.entities).filter(e=>e.entity_type==='reading_package').map(e=>e.sort_order);
   const p=parseCatalogRecord({schema_version:'1.0',entity_type:'reading_package',id,revision:1,created_at:now,updated_at:now,lifecycle:'active',title:r.title,imported_at:now,sort_order:orders.length?Math.max(...orders)+1:0,origin:'existing_selection',paper_version_ids:r.paperVersionIds,items:r.items});
   assertReadingPackageLinks({...state.entities,[id]:p});
   const receipt=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:r.expectedRevision,idempotency_key:'pkg_'+createHash('sha256').update(r.requestId).digest('hex').slice(0,32),entities:[p]});
   if(receipt.status==='applied')return{status:'registered',revision:(await this.vault.readSnapshot()).revision,package:p};
   if(receipt.status==='conflict'){
    const latest=await this.vault.readSnapshot(),found=latest.entities[id];
    if(found){const known=parseCatalogRecord(found);if(known.origin==='existing_selection'&&known.title===r.title&&isDeepStrictEqual(known.paper_version_ids,r.paperVersionIds)&&isDeepStrictEqual(known.items,r.items))return{status:'existing',revision:latest.revision,package:known};return failure('PACKAGE_REQUEST_REUSE');}
   }
   return failure(receipt.error_code||'PACKAGE_WRITE_FAILED');
  }catch(error){return failure((error as {code?:string}).code||(error instanceof z.ZodError?'INVALID_PACKAGE_REQUEST':'PACKAGE_READ_FAILED'));}
 }
}

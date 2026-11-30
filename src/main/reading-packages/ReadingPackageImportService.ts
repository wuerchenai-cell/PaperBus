import {packageGraphFromExchange} from '../../shared/package-map-api';
import{markdownImageResolvers}from'./ReadingMarkdownImages';
import{readingMarkdownToBody}from'./ReadingMarkdownBody';
import path from 'node:path';
import {z} from 'zod';
import {assertJson,IdSchema,RevisionSchema} from '../../shared/workspace';
import {ReadingCatalogSchema,type PackageCommitResult,type PackageFailure,type ReadingCatalogItem} from '../../shared/reading-package-api';
import {ReadingPackageImportRecordSchema,type PackageImportOrigin,type ReadingPackageImportRecord} from '../../shared/package-import-api';
import {VaultStore,type Entity,type Snapshot} from '../store/VaultStore';
import {CommandService} from '../store/CommandService';
import {AssetStore,type AssetDescriptor} from '../store/AssetStore';
import {digest,encode,StoreError} from '../store/storage-io';
import schema from '../../shared/schemas/entities.schema.json';
import {entityValidator} from '../store/EntityValidator';
import {ReadingPackagePreviewService,type PreparedPackagePreview} from './ReadingPackagePreviewService';
import type {PackageSourceOwner} from './ReadingPackageSourceRegistry';
import {importRecordId,packageContentFingerprint,assertPackageImportLinks} from './ReadingPackageImportJournal';

const requestSchema=z.object({previewId:z.string().regex(/^rpp_[a-f0-9]{48}$/),requestId:IdSchema,expectedProjectRevision:RevisionSchema}).strict();
type Request=z.infer<typeof requestSchema>;
type ImportResult=PackageCommitResult|PackageFailure;
function failed(error:unknown):PackageFailure{
 const raw=(error as {code?:string}).code,code=raw&&/^[A-Z0-9_]{1,96}$/.test(raw)?raw:error instanceof z.ZodError?'PACKAGE_INVALID_REQUEST':'PACKAGE_IMPORT_FAILED';
 return{status:['PACKAGE_REQUEST_REUSE','STALE_REVISION','PACKAGE_SOURCE_CHANGED','PACKAGE_BUNDLE_REVISION_CONFLICT'].includes(code)?'conflict':code==='CANONICAL_FORMAT_READ_ONLY'||code==='RECOVERY_REVIEW_REQUIRED'?'read_only':'error',code,message:code==='PACKAGE_COMMIT_UNCONFIRMED'?'提交结果尚未确认，请保留本请求标识重试，勿再次生成新请求。':code==='PACKAGE_MAP_ADAPTER_PENDING'?'此包包含结构化图，当前导入适配尚未完成，整包未写入。':'资料包尚未确认入库，既有资料和用户编辑保持。',nextAction:'保留输入文件和请求标识，按原因核对；输入变化或版本冲突需重新预览。'};
}
const valid=entityValidator(schema);
function readable(state:Snapshot){if(state.recovered)throw new StoreError('RECOVERY_REVIEW_REQUIRED');if(Object.values(state.entities).some(e=>!valid(e)))throw new StoreError('CANONICAL_FORMAT_READ_ONLY');}
function stableRecord(raw:Entity):ReadingPackageImportRecord{return ReadingPackageImportRecordSchema.parse(raw);}
function receipt(r:ReadingPackageImportRecord,revision:number,status:'imported'|'existing'):PackageCommitResult{return{status,packageId:r.package_id,revision,counts:r.counts};}
interface Plan{entities:Entity[];assets:Map<string,{bytes:Buffer;kind:'pdf'|'bin';descriptor:AssetDescriptor}>;record:ReadingPackageImportRecord}
/** All domain objects are planned before any asset write. One CommandService
 * command makes originals, independent notes, resources, catalog and receipt visible.
 */
export class ReadingPackageImportService{
 private pending:Promise<void>=Promise.resolve();
 constructor(private vault:VaultStore,private preview:ReadingPackagePreviewService){preview.setCommitPreflight((prepared,state)=>{
  const fingerprint=packageContentFingerprint(prepared.bundle.manifestSha256,[...prepared.bundle.files].map(([file,f])=>({file,sha256:f.sha256})));
  if(Object.values(state.entities).some(e=>e.entity_type==='reading_package_import'&&e.content_fingerprint===fingerprint))return;
  const request={previewId:prepared.preview.previewId,requestId:'preflight_'+'x'.repeat(86),expectedProjectRevision:state.revision},plan=this.plan(prepared,state,request,fingerprint,'rp_'+fingerprint.slice(0,32));
  if(plan.entities.length>500||Buffer.byteLength(encode({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:'rpic_'+digest(request.requestId),entities:plan.entities}))>8*1024*1024)throw new StoreError('PACKAGE_COMMIT_LIMIT');
 });}
 async ready():Promise<void>{await this.pending;}
 private replay(state:Snapshot,request:Request):PackageCommitResult|null{
  const raw=state.entities[importRecordId(request.requestId)];if(!raw)return null;const r=stableRecord(raw);
  if(r.preview_id!==request.previewId||r.expected_project_revision!==request.expectedProjectRevision)throw new StoreError('PACKAGE_REQUEST_REUSE');
  assertPackageImportLinks(state.entities);return receipt(r,state.revision,'existing');
 }
 async commitReadingPackage(raw:unknown,owner:PackageSourceOwner):Promise<ImportResult>{
  let request:Request;try{assertJson(raw);request=requestSchema.parse(raw);}catch(e){return failed(e);}
  // Queue in this host. Cross-host exclusion and CAS remain the canonical writer's job.
  const prior=this.pending;let release!:()=>void;this.pending=new Promise<void>(resolve=>{release=resolve;});
  await prior;try{return await this.commit(request,owner);}finally{release();}
 }
 private async commit(request:Request,owner:PackageSourceOwner):Promise<ImportResult>{
  let reserved=false,commandStarted=false;
  try{
   const before=await this.vault.readSnapshot();readable(before);const replay=this.replay(before,request);if(replay)return replay;
   const prepared=await this.preview.revalidatePrepared(request.previewId,owner,request.expectedProjectRevision),state=await this.vault.readSnapshot();readable(state);
   if(state.revision!==request.expectedProjectRevision)throw new StoreError('STALE_REVISION');
   const fingerprint=packageContentFingerprint(prepared.bundle.manifestSha256,[...prepared.bundle.files].map(([file,f])=>({file,sha256:f.sha256}))),catalogId='rp_'+fingerprint.slice(0,32);
   const known=Object.values(state.entities).find(e=>e.entity_type==='reading_package_import'&&e.content_fingerprint===fingerprint);
   if(known){const record=stableRecord(known),catalog=state.entities[record.package_id];if(catalog?.lifecycle!=='active')throw new StoreError('PACKAGE_EXISTING_ARCHIVED');this.preview.beginCommit(request.previewId,owner);reserved=true;const result=receipt(record,state.revision,'existing');this.preview.finishCommit(request.previewId,owner,result);return result;}
   if(state.entities[catalogId])throw new StoreError('PACKAGE_ID_COLLISION');
   const m=prepared.bundle.manifest;
   if(Object.values(state.entities).some(e=>e.entity_type==='reading_package_import'&&e.source_bundle_id===m.bundleId&&e.source_bundle_revision===m.bundleRevision))throw new StoreError('PACKAGE_BUNDLE_REVISION_CONFLICT');
   const plan=this.plan(prepared,state,request,fingerprint,catalogId);
   // The exact command ceiling is checked before writing content-addressed assets.
   const command={type:'put_entities' as const,origin:'local_user' as const,base_revision:state.revision,idempotency_key:'rpic_'+digest(request.requestId),entities:plan.entities};
   if(plan.entities.length>500||Buffer.byteLength(encode(command))>8*1024*1024)throw new StoreError('PACKAGE_COMMIT_LIMIT');
   this.preview.beginCommit(request.previewId,owner);reserved=true;
   const assets=new AssetStore(this.vault.root);for(const {bytes,kind,descriptor} of plan.assets.values()){const stored=await assets.importBytes(bytes,kind);if(stored.sha256!==descriptor.sha256||stored.stored_path!==descriptor.stored_path)throw new StoreError('PACKAGE_ASSET_CHANGED');}
   // Source has already been reread; prepared bytes are immutable copies. A later
   // external edit cannot change the bytes that this command commits.
   commandStarted=true;const result=await new CommandService(this.vault,schema).execute(command);
   if(result.status!=='applied')throw new StoreError(result.error_code||'PACKAGE_COMMIT_UNCONFIRMED');
   const final=receipt(plan.record,(await this.vault.readSnapshot()).revision,'imported');this.preview.finishCommit(request.previewId,owner,final);return final;
  }catch(e){
   // ACK loss after durable HEAD is resolved from the canonical receipt, never by
   // generating a fresh request or telling the user cancellation undid a commit.
   if(commandStarted){try{const state=await this.vault.readSnapshot(),known=this.replay(state,request);if(known){if(reserved)this.preview.finishCommit(request.previewId,owner,known);return known;}}catch{/* preserve original result below */}}
   const result=failed(e);if(reserved)this.preview.finishCommit(request.previewId,owner,result);return result;
  }
 }
 private plan(p:PreparedPackagePreview,state:Snapshot,request:Request,fingerprint:string,packageId:string):Plan{
  const entities:Entity[]=[],assets:Plan['assets']=new Map(),byId=new Map<string,Entity>(Object.entries(state.entities)),now=new Date().toISOString(),recordId=importRecordId(request.requestId),m=p.bundle.manifest;
  const header=(type:string,id:string)=>({schema_version:'1.0',entity_type:type,id,revision:1,created_at:now,updated_at:now,lifecycle:'active'});
  const add=(entity:Entity)=>{if(byId.has(entity.id))throw new StoreError('PACKAGE_ID_COLLISION');if(!valid(entity))throw new StoreError('PACKAGE_ENTITY_INVALID');entities.push(entity);byId.set(entity.id,entity);return entity;};
  const asset=(bytes:Buffer,kind:'pdf'|'bin',filename:string,mediaType:string):Entity=>{
   if(bytes.length<1||bytes.length>50*1024*1024)throw new StoreError('PACKAGE_ASSET_LIMIT');
   const sha=digest(bytes),stored_path=`assets/${sha}.${kind}`,known=[...byId.values()].find(e=>e.entity_type==='asset'&&e.sha256===sha&&e.stored_path===stored_path&&e.media_type===mediaType);
   const descriptor={sha256:sha,byte_size:bytes.length,stored_path};assets.set(stored_path,{bytes:Buffer.from(bytes),kind,descriptor});
   return known??add({...header('asset','asset_'+digest(kind+':'+mediaType+':'+sha).slice(0,32)),...descriptor,media_type:mediaType,original_filename:filename});
  };
  const paperBindings:ReadingPackageImportRecord['papers']=[],items:ReadingCatalogItem[]=[],versionByKey=new Map<string,string>(),readingShaByKey=new Map<string,string>();
  for(const original of m.papers){
   const ready=p.contents.papers.get(original.key)!;const existing=p.reusedPaperVersionIds.get(original.key);let version:Entity;
   if(existing){version=byId.get(existing)!;if(!version||version.lifecycle!=='active')throw new StoreError('PACKAGE_RESOURCE_MISMATCH');}
   else{
    const sha=digest(ready.source),suffix=digest(ready.format+':'+sha).slice(0,32),reading=asset(ready.pdf,'pdf',path.posix.basename(original.original)+'.pdf','application/pdf');
    const paper=add({...header('paper','paper_'+suffix),title:original.title,authors:[]});
    let provenance:Record<string,unknown>|undefined;
    if(ready.format!=='pdf'){const source=asset(ready.source,'bin',path.posix.basename(original.original),ready.mediaType);provenance={version:1,format:ready.format,source_asset_id:source.id,source_sha256:sha,original_filename:path.posix.basename(original.original),adapter:ready.adapter,reading_sha256:reading.sha256};}
    version=add({...header('paper_version','pv_'+suffix),paper_id:paper.id,asset_id:reading.id,version_label:ready.format==='pdf'?'原文':'原件 · PDF 阅读副本',original_filename:path.posix.basename(original.original),page_count:ready.pageCount,parse_state:'not_parsed',...(provenance?{source_provenance:provenance}:{})});
   }
   versionByKey.set(original.key,version.id);readingShaByKey.set(original.key,byId.get(version.asset_id)!.sha256);paperBindings.push({key:original.key,paper_version_id:version.id,source_sha256:digest(ready.source)});
   items.push({key:'original_'+digest(original.key).slice(0,24),role:'original',title:original.title,paper_version_ids:[version.id],state:'available',resource_ref:{entity_id:version.id,entity_type:'paper_version',revision:version.revision}});
  }
  if(new Set(paperBindings.map(p=>p.paper_version_id)).size!==paperBindings.length)throw new StoreError('PACKAGE_DUPLICATE_ORIGINAL');
  const outputs:ReadingPackageImportRecord['outputs']=[];
  const output=(e:Entity,key:string)=>{const entity=add(e);outputs.push({artifact_key:key,entity_id:entity.id,entity_type:entity.entity_type as any,initial_entity_sha256:digest(encode(entity))});return entity;};
  const resolveImages=markdownImageResolvers(m,p.bundle.files,key=>'att_pkg_'+digest(recordId+':'+key).slice(0,32));
  for(const a of m.artifacts){
   const ids=a.paperKeys.map(key=>versionByKey.get(key)!),itemKey='artifact_'+digest(a.key).slice(0,24);
   if(a.status==='not_provided'){items.push({key:itemKey,role:a.role,title:a.title,paper_version_ids:ids,state:'not_provided',reason:a.reason!});continue;}
   const ready=p.contents.artifacts.get(a.key)!,seed=digest(recordId+':'+a.key).slice(0,32),origin:PackageImportOrigin={version:1,import_id:recordId,artifact_key:a.key,source_kind:'external_package',verification:'unreviewed'};let resource:Entity;
   if(ready.format==='markdown'){
    const note=output({...header('note','n_pkg_'+seed),title:a.title,note_scope:a.role==='comparison'?'standalone':'paper',...(a.role==='comparison'?{}:{paper_version_id:ids[0]}),body:readingMarkdownToBody(p.bundle.files.get(a.file!)!.bytes,resolveImages(a)).body,package_import:origin},a.key);
    resource=a.role==='comparison'?note:output({...header('paper_artifact','pa_pkg_'+seed),title:a.title,artifact_kind:a.role,paper_version_id:ids[0],asset_sha256:readingShaByKey.get(a.paperKeys[0]),note_id:note.id,creation_request_id:recordId,registration_fingerprint:digest(encode([fingerprint,a.key])),package_import:origin},a.key);
   }else if(ready.format==='graph_json'){resource=output({...header('paper_map','pm_pkg_'+seed),title:a.title,paper_version_id:ids[0],asset_sha256:readingShaByKey.get(a.paperKeys[0]),paper_bindings:a.paperKeys.map(key=>({key,paper_version_id:versionByKey.get(key),asset_sha256:readingShaByKey.get(key)})),graph:packageGraphFromExchange(ready.graph),package_import:origin,creation_request_id:recordId,registration_fingerprint:digest(encode([fingerprint,a.key])),last_request_id:recordId},a.key);
   }else if(ready.format==='html_single')resource=output({...header('paper_html','ph_pkg_'+seed),title:a.title,paper_version_id:ids[0],asset_sha256:readingShaByKey.get(a.paperKeys[0]),original_filename:path.posix.basename(a.file!),content_sha256:ready.sourceSha256,content_bytes:Buffer.byteLength(ready.html),content_utf8:ready.html,creation_request_id:recordId,registration_fingerprint:digest(encode([fingerprint,a.key])),package_import:origin},a.key);
   else if(ready.format==='binary'){
    const raw=asset(ready.bytes,'bin',path.posix.basename(a.file!).slice(0,255),'application/octet-stream');resource=output({...raw,id:'att_pkg_'+seed,package_import:origin},a.key);
   }else throw new StoreError('PACKAGE_MAP_ADAPTER_PENDING');
   items.push({key:itemKey,role:a.role,title:a.title,paper_version_ids:ids,state:'available',resource_ref:{entity_id:resource.id,entity_type:resource.entity_type as any,revision:1}});
  }
  const rawFiles:ReadingPackageImportRecord['files']=[];
  const raw=(file:string,bytes:Buffer)=>{
   // A PDF/source asset already retained by the plan also retains the raw input;
   // don't store a second identical .bin copy solely for provenance.
   const sha=digest(bytes),known=[...byId.values()].find(e=>e.entity_type==='asset'&&e.sha256===sha&&e.byte_size===bytes.length&&!e.package_import),entity=known??asset(bytes,'bin',path.posix.basename(file).slice(0,255),'application/octet-stream');
   rawFiles.push({file,asset_id:entity.id,sha256:sha,bytes:bytes.length});
  };
  raw('manifest.json',p.bundle.manifestBytes);for(const[file,data]of p.bundle.files){if(file==='manifest.json')throw new StoreError('PACKAGE_MANIFEST_RESOURCE_COLLISION');raw(file,data.bytes);}
  const orders=Object.values(state.entities).filter(e=>e.entity_type==='reading_package').map(e=>e.sort_order),catalog=ReadingCatalogSchema.parse({...header('reading_package',packageId),title:m.title,imported_at:now,sort_order:orders.length?Math.max(...orders)+1:0,origin:'agent_package',source_bundle_id:m.bundleId,source_bundle_revision:m.bundleRevision,manifest_sha256:p.bundle.manifestSha256,paper_version_ids:paperBindings.map(p=>p.paper_version_id),items});add(catalog);
  const counts={created:entities.length+1,reused:p.reusedPaperVersionIds.size,notProvided:m.artifacts.filter(a=>a.status==='not_provided').length};
  const record=ReadingPackageImportRecordSchema.parse({...header('reading_package_import',recordId),package_id:packageId,request_id:request.requestId,preview_id:request.previewId,expected_project_revision:request.expectedProjectRevision,content_fingerprint:fingerprint,manifest_sha256:p.bundle.manifestSha256,source_bundle_id:m.bundleId,source_bundle_revision:m.bundleRevision,source_kind:'external_package',verification:'unreviewed',markdown_adapter:'local-images-v1',files:rawFiles,papers:paperBindings,outputs,counts});add(record);
  return{entities,assets,record};
 }
}

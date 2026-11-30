import{markdownImageResolvers}from'./ReadingMarkdownImages';
import {packageGraphFromExchange} from '../../shared/package-map-api';
import {parseReadingGraph} from '../../shared/reading-package-api';
import {isDeepStrictEqual} from 'node:util';
import {ReadingPackageImportRecordSchema,PackageImportOriginSchema,type ReadingPackageImportRecord} from '../../shared/package-import-api';
import {parseReadingManifest} from '../../shared/reading-package-api';
import type {Entity} from '../store/VaultStore';
import {digest,encode,StoreError} from '../store/storage-io';
import {readingMarkdownToBody} from './ReadingMarkdownBody';

export const importRecordId=(requestId:string)=>'rpi_'+digest(requestId).slice(0,32);
export function packageContentFingerprint(manifestSha:string,files:{file:string;sha256:string}[]):string{return digest(encode([manifestSha,files.map(f=>[f.file,f.sha256]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0)]));}
function bad():never{throw new StoreError('PACKAGE_IMPORT_PROVENANCE_INVALID');}
/** Canonical records serve as the durable import journal/receipt and travel with
 * research backups. No second mutable sidecar can disagree with a HEAD commit.
 */
export function assertPackageImportLinks(entities:Record<string,Entity>):void{
 for(const raw of Object.values(entities)){
  if(raw.entity_type==='reading_package_import'){
   const r=ReadingPackageImportRecordSchema.parse(raw),catalog=entities[r.package_id];
   if(r.id!==importRecordId(r.request_id)||!catalog||catalog.entity_type!=='reading_package'||catalog.origin!=='agent_package'||catalog.manifest_sha256!==r.manifest_sha256||catalog.source_bundle_id!==r.source_bundle_id||catalog.source_bundle_revision!==r.source_bundle_revision)bad();
   if(packageContentFingerprint(r.manifest_sha256,r.files.filter(f=>f.file!=='manifest.json'))!==r.content_fingerprint)bad();
   for(const f of r.files){const asset=entities[f.asset_id];if(!asset||asset.entity_type!=='asset'||asset.sha256!==f.sha256||asset.byte_size!==f.bytes)bad();}
   if(!r.files.some(f=>f.file==='manifest.json'&&f.sha256===r.manifest_sha256))bad();
   for(const p of r.papers){const version=entities[p.paper_version_id],asset=version&&entities[version.asset_id];if(!version||version.entity_type!=='paper_version'||!asset||asset.entity_type!=='asset'||(version.source_provenance?.source_sha256??asset.sha256)!==p.source_sha256)bad();}
   for(const o of r.outputs){const e=entities[o.entity_id];if(!e||e.entity_type!==o.entity_type)bad();const from=PackageImportOriginSchema.parse(e.package_import);if(from.import_id!==r.id||from.artifact_key!==o.artifact_key)bad();if(e.revision===1&&digest(encode(e))!==o.initial_entity_sha256)bad();}
  }
  if(raw.package_import!==undefined){
   const p=PackageImportOriginSchema.parse(raw.package_import),r=ReadingPackageImportRecordSchema.parse(entities[p.import_id]);
   if(!r.outputs.some(o=>o.entity_id===raw.id&&o.entity_type===raw.entity_type&&o.artifact_key===p.artifact_key))bad();
  }
 }
}
/** Raw source and initial rich-text transformation are rechecked at birth and in
 * backup history. Later user edits retain their origin but are not reset to AI text.
 */
export async function assertPackageImportSources(record:ReadingPackageImportRecord,entities:Record<string,Entity>,read:(name:string)=>Promise<Buffer|undefined>):Promise<void>{
 const bytes=new Map<string,Buffer>();for(const file of record.files){const a=entities[file.asset_id];if(!a)bad();const data=await read(a.stored_path);if(!data||data.length!==file.bytes||digest(data)!==file.sha256)bad();bytes.set(file.file,data);}
 const manifest=parseReadingManifest(bytes.get('manifest.json')!.toString('utf8'));
 if(manifest.bundleId!==record.source_bundle_id||manifest.bundleRevision!==record.source_bundle_revision)bad();
 const expected=new Set(['manifest.json',...manifest.papers.map(p=>p.original),...manifest.artifacts.flatMap(a=>a.status==='provided'?[a.file!]:[])]);
 if(bytes.size!==expected.size||[...bytes.keys()].some(name=>!expected.has(name)))bad();
 const provided=manifest.artifacts.filter(a=>a.status==='provided');
 for(const a of provided){const matches=record.outputs.filter(o=>o.artifact_key===a.key),types=matches.map(o=>o.entity_type).sort();const expectedTypes=a.role==='skim'||a.role==='deep'?['note','paper_artifact']:a.role==='comparison'?['note']:a.role==='interactive_html'?['paper_html']:a.role==='map'?['paper_map']:['asset'];if(!isDeepStrictEqual(types,expectedTypes.sort()))bad();}
 if(record.outputs.some(o=>!provided.some(a=>a.key===o.artifact_key)))bad();
 for(const p of manifest.papers){const mapped=record.papers.find(v=>v.key===p.key),b=bytes.get(p.original);if(!mapped||!b||digest(b)!==mapped.source_sha256||p.sha256&&p.sha256!==mapped.source_sha256)bad();}
 if(record.papers.length!==manifest.papers.length)bad();
 const resolveImages=record.markdown_adapter==='local-images-v1'?markdownImageResolvers(manifest,new Map(record.files.map(f=>[f.file,{bytes:bytes.get(f.file)!,sha256:f.sha256}])),key=>record.outputs.find(o=>o.artifact_key===key&&o.entity_type==='asset')?.entity_id??'missing_attachment'):null;
 for(const output of record.outputs){const artifact=manifest.artifacts.find(a=>a.key===output.artifact_key&&a.status==='provided'),entity=entities[output.entity_id];if(!artifact||!entity)bad();const raw=bytes.get(artifact.file!)!;if(artifact.sha256&&artifact.sha256!==digest(raw))bad();
  if(entity.revision!==1)continue;
  if(output.entity_type==='note'){if(artifact.format!=='markdown'||!isDeepStrictEqual(entity.body,readingMarkdownToBody(raw,resolveImages?.(artifact)).body))bad();const ids=artifact.paperKeys.map(key=>record.papers.find(p=>p.key===key)!.paper_version_id);if(artifact.role==='comparison'?entity.note_scope!=='standalone':entity.note_scope!=='paper'||entity.paper_version_id!==ids[0])bad();}
  if(output.entity_type==='paper_html'&&(artifact.format!=='html_single'||entity.content_sha256!==digest(raw)||entity.content_utf8!==raw.toString('utf8')))bad();
  if(output.entity_type==='paper_artifact'&&(entity.artifact_kind!==artifact.role||!record.outputs.some(o=>o.artifact_key===artifact.key&&o.entity_type==='note'&&o.entity_id===entity.note_id)))bad();
  if(output.entity_type==='paper_map'&&(artifact.format!=='graph_json'||!isDeepStrictEqual(entity.graph,packageGraphFromExchange(parseReadingGraph(raw.toString('utf8'),artifact.paperKeys)))))bad();
  if(output.entity_type==='asset'&&(artifact.format!=='binary'||entity.sha256!==digest(raw)))bad();
 }
}

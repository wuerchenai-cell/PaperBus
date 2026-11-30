/** PaperBus reading-package v1 exchange contract, 2026-10-30.
 * External keys identify package-local entries, never canonical entity IDs.
 * Parsing validates declarations; it does not verify files or academic claims.
 */
import {z} from 'zod';
import {assertJson,IdSchema,RevisionSchema} from './workspace';
import type {EntityHeader} from './domain';

export const READING_PACKAGE_LIMITS=Object.freeze({manifestBytes:1024*1024,graphBytes:1024*1024,archiveBytes:128*1024*1024,expandedBytes:256*1024*1024,files:2048,artifacts:64});
export const InputKeySchema=z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);
export const PackageShaSchema=z.string().regex(/^[a-f0-9]{64}$/);
const integer=z.number().finite().int().min(0).max(Number.MAX_SAFE_INTEGER);
const cleanText=(max:number)=>z.string().min(1).max(max).refine(v=>v.trim().length>0&&!/[\u0000-\u001f\u007f]/.test(v),'empty text or control character');
const title=cleanText(300);
export const RelativeFileSchema=z.string().min(1).max(512).superRefine((v,ctx)=>{
 const parts=v.split('/');
 if(/[\\:\u0000-\u001f\u007f<>"|?*]/.test(v)||parts.some(p=>!p||p==='.'||p==='..'||/[. ]$/.test(p)||/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(p)))
  ctx.addIssue({code:'custom',message:'unsafe or Windows-ambiguous package path'});
});
const region=z.object({x:z.number().finite().min(0).max(1),y:z.number().finite().min(0).max(1),width:z.number().finite().gt(0).max(1),height:z.number().finite().gt(0).max(1)}).strict().refine(r=>r.x+r.width<=1&&r.y+r.height<=1,'region exceeds page');
export const SourceLocationSchema=z.object({
 paperKey:InputKeySchema,
 locator:z.union([
  z.object({kind:z.literal('page'),pageIndex:integer,printedPage:cleanText(100).optional(),region:region.optional()}).strict(),
  z.object({kind:z.literal('section'),section:cleanText(1000)}).strict(),
  z.object({kind:z.literal('line'),from:integer.min(1),to:integer.min(1)}).strict().refine(v=>v.to>=v.from,'line range is reversed')
 ]),
 excerpt:z.string().max(4000).refine(v=>!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v),'invalid excerpt control character').optional()
}).strict();
export type SourceLocation=z.infer<typeof SourceLocationSchema>;
export const ArtifactRoleSchema=z.enum(['skim','deep','map','interactive_html','comparison','attachment']);
export type ArtifactRole=z.infer<typeof ArtifactRoleSchema>;
const sources=z.array(SourceLocationSchema).max(1000);
const paperKeys=z.array(InputKeySchema).min(1).max(2).refine(v=>new Set(v).size===v.length,'duplicate paper key');
const artifact=z.object({key:InputKeySchema,role:ArtifactRoleSchema,title,paperKeys,status:z.enum(['provided','not_provided']),format:z.enum(['markdown','graph_json','html_single','binary']).optional(),file:RelativeFileSchema.optional(),sha256:PackageShaSchema.optional(),reason:cleanText(2000).optional(),sources}).strict().superRefine((v,ctx)=>{
 const error=(message:string)=>ctx.addIssue({code:'custom',message});
 if(v.status==='not_provided'){
  if(!v.reason||v.file!==undefined||v.format!==undefined||v.sha256!==undefined)error('missing artifact requires reason and cannot declare a file');
 }else{
  if(!v.format||!v.file||v.reason!==undefined)error('provided artifact requires format/file and cannot declare reason');
  const formats:Record<ArtifactRole,string>={skim:'markdown',deep:'markdown',map:'graph_json',interactive_html:'html_single',comparison:'markdown',attachment:'binary'};
  if(v.format!==formats[v.role])error('artifact role and format do not agree');
  if(v.role!=='attachment'&&!v.sources.length)error('provided artifact requires source locations');
 }
 if(['skim','deep','interactive_html'].includes(v.role)&&v.paperKeys.length!==1)error('artifact requires exactly one paper');
 if(v.role==='comparison'&&v.paperKeys.length!==2)error('comparison requires both papers');
 if(v.sources.some(s=>!v.paperKeys.includes(s.paperKey)))error('source is outside artifact paper scope');
 if(v.role==='comparison'&&v.status==='provided'&&v.paperKeys.some(k=>!v.sources.some(s=>s.paperKey===k)))error('comparison must cite both papers');
});
export const ReadingManifestSchema=z.object({
 format:z.literal('paperbus-reading'),version:z.literal(1),bundleId:InputKeySchema,bundleRevision:integer.min(1),title,mode:z.enum(['single','comparison']),
 papers:z.array(z.object({key:InputKeySchema,title,original:RelativeFileSchema,sha256:PackageShaSchema.optional()}).strict()).min(1).max(2),
 artifacts:z.array(artifact).max(READING_PACKAGE_LIMITS.artifacts),
 producer:z.object({name:cleanText(100),generatedAt:z.string().datetime({offset:true}).optional()}).strict()
}).strict().superRefine((v,ctx)=>{
 const error=(message:string)=>ctx.addIssue({code:'custom',message});
 if(v.papers.length!==(v.mode==='single'?1:2))error('paper count does not match package mode');
 const keys=v.papers.map(p=>p.key);
 if(new Set(keys).size!==keys.length||new Set(v.artifacts.map(a=>a.key)).size!==v.artifacts.length)error('duplicate paper or artifact key');
 for(const a of v.artifacts){
  if(a.paperKeys.some(k=>!keys.includes(k)))error('unknown paper key');
  if(a.role==='comparison'&&(v.mode!=='comparison'||keys.some(k=>!a.paperKeys.includes(k))))error('comparison must cover this package');
 }
 if(!v.artifacts.some(a=>a.status==='provided'&&a.role===(v.mode==='single'?'skim':'comparison')))error('required reading artifact not provided');
 const paths=[...v.papers.map(p=>p.original),...v.artifacts.flatMap(a=>a.file?[a.file]:[])];
 const seen=new Map<string,string>();
 for(const file of paths){const folded=file.normalize('NFC').toLowerCase();if(seen.has(folded)&&seen.get(folded)!==file)error('case or Unicode-colliding package paths');seen.set(folded,file);}
 // A file cannot simultaneously be a directory ancestor of another declared file.
 for(const file of seen.keys())for(const other of seen.keys())if(other.startsWith(file+'/'))error('package file/directory collision');
});
export type ReadingPackageManifestV1=z.infer<typeof ReadingManifestSchema>;
function boundedJson(input:unknown,bytes:number):unknown{
 let value=input;
 if(typeof input==='string'){
  if(new TextEncoder().encode(input).byteLength>bytes)throw Error('package JSON exceeds byte limit');
  if(input.charCodeAt(0)===0xfeff)throw Error('package JSON must be UTF-8 without BOM');
  value=JSON.parse(input);
 }
 assertJson(value);
 if(new TextEncoder().encode(JSON.stringify(value)).byteLength>bytes)throw Error('package JSON exceeds byte limit');
 return value;
}
export function parseReadingManifest(input:unknown):ReadingPackageManifestV1{return ReadingManifestSchema.parse(boundedJson(input,READING_PACKAGE_LIMITS.manifestBytes));}

export const ReadingGraphSchema=z.object({version:z.literal(1),nodes:z.array(z.object({key:InputKeySchema,label:cleanText(1000),kind:z.enum(['concept','question','finding']),sources}).strict()).min(1).max(256),edges:z.array(z.object({key:InputKeySchema,source:InputKeySchema,target:InputKeySchema,kind:z.enum(['related','supports','contradicts']),reason:cleanText(2000),sources}).strict()).max(512)}).strict().superRefine((g,ctx)=>{
 const keys=new Set(g.nodes.map(n=>n.key));
 if(keys.size!==g.nodes.length||new Set(g.edges.map(e=>e.key)).size!==g.edges.length)ctx.addIssue({code:'custom',message:'duplicate graph key'});
 if(g.edges.some(e=>!keys.has(e.source)||!keys.has(e.target)||e.source===e.target))ctx.addIssue({code:'custom',message:'invalid graph endpoint'});
});
export type ReadingGraphExchangeV1=z.infer<typeof ReadingGraphSchema>;
export function parseReadingGraph(input:unknown,allowedPaperKeys:readonly string[]):ReadingGraphExchangeV1{
 const scope=z.array(InputKeySchema).min(1).max(2).parse(allowedPaperKeys),graph=ReadingGraphSchema.parse(boundedJson(input,READING_PACKAGE_LIMITS.graphBytes));
 if([...graph.nodes,...graph.edges].some(n=>n.sources.some(s=>!scope.includes(s.paperKey))))throw Error('graph source outside artifact paper scope');
 return graph;
}

export const CatalogResourceRefSchema=z.object({entity_id:IdSchema,entity_type:z.enum(['paper_version','paper_artifact','paper_map','paper_html','note','asset']),revision:RevisionSchema}).strict();
const versionIds=z.array(IdSchema).max(2048).refine(v=>new Set(v).size===v.length,'duplicate paper version');
export const CatalogItemSchema=z.object({key:InputKeySchema,role:z.enum(['original','skim','deep','map','interactive_html','comparison','attachment']),title,paper_version_ids:versionIds,state:z.enum(['available','not_provided']),resource_ref:CatalogResourceRefSchema.optional(),reason:cleanText(2000).optional()}).strict().superRefine((v,ctx)=>{
 const error=(message:string)=>ctx.addIssue({code:'custom',message});
 if(v.state==='available'?(!v.resource_ref||v.reason!==undefined):(!v.reason||v.resource_ref!==undefined))error('catalog item state and target disagree');
 if(['original','skim','deep','interactive_html'].includes(v.role)&&v.paper_version_ids.length!==1)error('single-paper item requires one version');
 if(v.role==='comparison'&&v.paper_version_ids.length!==2)error('comparison requires two versions');
 if(v.role==='map'&&(v.paper_version_ids.length<1||v.paper_version_ids.length>2))error('map requires one or two versions');
 const expected={original:'paper_version',skim:'paper_artifact',deep:'paper_artifact',map:'paper_map',interactive_html:'paper_html',comparison:'note'} as const;
 if(v.role!=='attachment'&&v.resource_ref&&v.resource_ref.entity_type!==expected[v.role])error('catalog role has wrong resource type');
});
export type ReadingCatalogItem=z.infer<typeof CatalogItemSchema>;
// Header constraints reuse the existing shared ID/revision and EntityHeader types.
// The canonical JSON schema below additionally uses the common $defs references.
export const ReadingCatalogSchema=z.object({schema_version:z.literal('1.0'),entity_type:z.literal('reading_package'),id:IdSchema,revision:RevisionSchema,created_at:z.string().datetime({offset:true}).max(40),updated_at:z.string().datetime({offset:true}).max(40),lifecycle:z.enum(['active','archived','deleted']),title,imported_at:z.string().datetime({offset:true}).max(40),sort_order:integer,origin:z.enum(['agent_package','loose_import','existing_selection']),source_bundle_id:InputKeySchema.optional(),source_bundle_revision:integer.min(1).optional(),manifest_sha256:PackageShaSchema.optional(),paper_version_ids:versionIds,items:z.array(CatalogItemSchema).min(1).max(2048)}).strict().superRefine((v,ctx)=>{
 if(new Set(v.items.map(i=>i.key)).size!==v.items.length)ctx.addIssue({code:'custom',message:'duplicate catalog item'});
 if(v.items.some(i=>i.paper_version_ids.some(id=>!v.paper_version_ids.includes(id))))ctx.addIssue({code:'custom',message:'item version outside package'});
 if(v.origin==='agent_package'&&(!v.source_bundle_id||!v.source_bundle_revision||!v.manifest_sha256))ctx.addIssue({code:'custom',message:'agent package requires source manifest identity'});
 if(v.origin!=='agent_package'&&(v.source_bundle_id!==undefined||v.source_bundle_revision!==undefined||v.manifest_sha256!==undefined))ctx.addIssue({code:'custom',message:'local grouping cannot claim an agent manifest'});
});
export interface ReadingPackageCatalogRecord extends EntityHeader{entity_type:'reading_package';title:string;imported_at:string;sort_order:number;origin:'agent_package'|'loose_import'|'existing_selection';source_bundle_id?:string;source_bundle_revision?:number;manifest_sha256?:string;paper_version_ids:string[];items:ReadingCatalogItem[]}
export type ResourceOpenRequest={packageId?:string;resource:z.infer<typeof CatalogResourceRefSchema>;paperVersionId?:string;intent:'open'|'new_view';includePackageSources?:boolean;canvasPoint?:{x:number;y:number}};
export const ResourceOpenRequestSchema=z.object({packageId:IdSchema.optional(),resource:CatalogResourceRefSchema,paperVersionId:IdSchema.optional(),intent:z.enum(['open','new_view']),includePackageSources:z.boolean().optional(),canvasPoint:z.object({x:z.number().finite().min(-1e7).max(1e7),y:z.number().finite().min(-1e7).max(1e7)}).strict().optional()}).strict();
export type PackageFailure={status:'error'|'conflict'|'read_only';code:string;message:string;nextAction:string};
export interface PackageContentSample {artifactKey:string;title:string;role:'skim'|'deep'|'comparison';text:string;truncated:boolean;locations:string[]}
export type PackagePreview={status:'ready';previewId:string;projectRevision:number;fingerprint:string;mode:'single'|'comparison';title:string;counts:{papers:number;provided:number;notProvided:number;reusedOriginals:number};warnings:{code:string;message:string;artifactKey?:string}[];changes:{artifactKey:string;action:'create'|'reuse'|'new_version'|'not_provided';message:string}[];contentSamples?:PackageContentSample[]};
export type PackageCommitRequest={previewId:string;requestId:string;expectedProjectRevision:number};
export type PackageCommitResult={status:'imported'|'existing';packageId:string;revision:number;counts:{created:number;reused:number;notProvided:number}};
export type PackageJob={jobId:string;status:'preparing'|'ready'|'committing'|'completed'|'cancelled'|'failed';completedFiles:number;totalFiles:number|null;message:string;result?:PackagePreview|PackageCommitResult|PackageFailure};
/** Interface declaration only: W02/W05 must implement and expose these operations. */
export interface ReadingPackageApi{
 chooseReadingPackage(request?:{kind:'file'|'directory'}):Promise<{status:'selected';sourceToken:string}|{status:'cancelled'}|PackageFailure>;
 importDroppedReadingPackage(files:File[]):Promise<{status:'selected';sourceToken:string}|PackageFailure>;
 beginReadingPackagePreview(request:{sourceToken:string}):Promise<{status:'started';jobId:string}|PackageFailure>;
 previewReadingPackage(request:{sourceToken:string}):Promise<PackagePreview|PackageFailure>;
 commitReadingPackage(request:PackageCommitRequest):Promise<PackageCommitResult|PackageFailure>;
 cancelReadingPackage(request:{jobId:string}):Promise<PackageJob|PackageFailure>;
 getReadingPackageJob(request:{jobId:string}):Promise<PackageJob|PackageFailure>;
 listReadingPackages():Promise<{status:'ready'|'read_only';revision:number;items:ReadingPackageCatalogRecord[]}|PackageFailure>;
}

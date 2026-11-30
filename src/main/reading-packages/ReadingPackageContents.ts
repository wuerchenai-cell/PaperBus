import{markdownImageResolvers}from'./ReadingMarkdownImages';
import path from 'node:path';
import {createHash} from 'node:crypto';
import sanitizeHtml from 'sanitize-html';
import {parseReadingManifest,parseReadingGraph,type SourceLocation,type ReadingGraphExchangeV1} from '../../shared/reading-package-api';
import type {VersionedBody} from '../../shared/domain';
import {StoreError} from '../store/storage-io';
import type {ReadReadingPackage,PackageReadOptions} from './ReadingPackageArchive';
import {prepareReadingOriginal,type PreparedReadingOriginal,type ReadingOriginalRenderers} from './ReadingOriginalPreparation';
import {readingMarkdownToBody} from './ReadingMarkdownBody';

export type PreparedReadingArtifact=
 |{key:string;format:'markdown';body:VersionedBody;sources:SourceLocation[];sourceSha256:string}
 |{key:string;format:'graph_json';graph:ReadingGraphExchangeV1;sources:SourceLocation[];sourceSha256:string}
 |{key:string;format:'html_single';html:string;sources:SourceLocation[];sourceSha256:string}
 |{key:string;format:'binary';bytes:Buffer;sources:SourceLocation[];sourceSha256:string};
export interface PreparedReadingContents{papers:Map<string,PreparedReadingOriginal>;artifacts:Map<string,PreparedReadingArtifact>;warnings:{code:string;message:string;artifactKey?:string}[]}
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
function stop(options:PackageReadOptions){if(options.signal?.aborted)throw new StoreError('PACKAGE_CANCELLED');}
function utf8(bytes:Buffer):string{try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{throw new StoreError('PACKAGE_CONTENT_UTF8_REQUIRED');}}
const teachingLabels=new Map([
 ['object','对象'],['action','操作'],['change','变化'],['reason','原因'],['condition','适用条件'],
 ['source','与清单对应的原文页按钮'],
]);
function htmlContent(bytes:Buffer,sourcePages:ReadonlySet<number>){
 const html=utf8(bytes);if(!html.trim()||html.includes('\0'))throw new StoreError('PACKAGE_HTML_INVALID');
 type Unit=Set<string>;
 const units:Unit[]=[],textRoles=new Map<Unit,Set<string>>(),stack:{unit?:Unit;excluded:boolean;roles:string[]}[]=[];
 // Parse attributes with the existing HTML parser, not a src="..." regexp.
 // This is a static dependency check; runtime sandbox/CSP remains essential.
 sanitizeHtml(html,{allowedTags:[],allowedAttributes:{},onOpenTag:(name,attrs)=>{
  if(['iframe','object','embed','base'].includes(name))throw new StoreError('PACKAGE_HTML_EXTERNAL_DEPENDENCY');
  if(attrs.srcset)throw new StoreError('PACKAGE_HTML_SRCSET_UNSUPPORTED');
  const urls:string[]=[];
  for(const key of ['src','poster'])if(attrs[key])urls.push(attrs[key]);
  if(['link','image','use'].includes(name))for(const key of ['href','xlink:href'])if(attrs[key])urls.push(attrs[key]);
  if(urls.some(url=>!url.trim().startsWith('#')&&!/^data:/i.test(url.trim())))throw new StoreError('PACKAGE_HTML_EXTERNAL_DEPENDENCY');
  const parent=stack.at(-1);
  const excluded=Boolean(parent?.excluded||Object.hasOwn(attrs,'hidden')||['head','template','script','style'].includes(name));
  let unit=parent?.unit,roles=parent?.roles??[];
  if(!excluded&&name==='section'&&Object.hasOwn(attrs,'data-paperbus-teaching-unit')){
   unit=new Set();units.push(unit);textRoles.set(unit,new Set());roles=[];
  }
  const role=attrs['data-paperbus-teaching'];
  if(!excluded&&unit&&role!=='source'&&teachingLabels.has(role)){unit.add(role);roles=[...roles,role];}
  stack.push({unit,excluded,roles});
  if(excluded||!unit)return;
  const page=attrs['data-paperbus-page'];
  if(name==='button'&&!Object.hasOwn(attrs,'disabled')&&/^[1-9][0-9]{0,6}$/.test(page)&&sourcePages.has(Number(page)))unit.add('source');
 },textFilter:text=>{const frame=stack.at(-1);if(frame?.unit&&!frame.excluded&&text.replace(/&(?:nbsp|#0*160|#x0*a0);/gi,'').replace(/[\s\u200b-\u200d\ufeff]/g,'')){for(const role of frame.roles)textRoles.get(frame.unit)?.add(role);}return text;},onCloseTag:()=>{stack.pop();}});
 return {html,units,textRoles};
}
/** Whole-package preparation in memory. No VaultStore, AssetStore, HEAD or body write. */
export async function prepareReadingContents(bundle:ReadReadingPackage,renderers:ReadingOriginalRenderers,options:PackageReadOptions={}):Promise<PreparedReadingContents>{
 stop(options);const manifest=parseReadingManifest(bundle.manifestBytes.toString('utf8'));
 if(sha(bundle.manifestBytes)!==bundle.manifestSha256||JSON.stringify(manifest)!==JSON.stringify(bundle.manifest))throw new StoreError('PACKAGE_SOURCE_CHANGED');
 const papers=new Map<string,PreparedReadingOriginal>(),artifacts=new Map<string,PreparedReadingArtifact>(),warnings:PreparedReadingContents['warnings']=[];
 const file=(name:string)=>{const f=bundle.files.get(name);if(!f||sha(f.bytes)!==f.sha256)throw new StoreError('PACKAGE_SOURCE_CHANGED');return f;};
 const count=manifest.papers.length+manifest.artifacts.filter(a=>a.status==='provided').length;let completed=0;options.onProgress?.(0,count);
 for(const p of manifest.papers){stop(options);const f=file(p.original),prepared=await prepareReadingOriginal(f.bytes,path.posix.basename(p.original),renderers);stop(options);papers.set(p.key,prepared);options.onProgress?.(++completed,count);}
 const checkSources=(sources:SourceLocation[],artifactKey:string)=>{
  for(const s of sources){const paper=papers.get(s.paperKey);if(!paper)throw new StoreError('PACKAGE_SOURCE_SCOPE');if(s.locator.kind==='page'){
   if(s.locator.pageIndex>=paper.pageCount)throw new StoreError('PACKAGE_SOURCE_PAGE_OUT_OF_RANGE');
   if(paper.format!=='pdf'&&!warnings.some(w=>w.code==='ADAPTED_SOURCE_PAGE_UNVERIFIED'&&w.artifactKey===artifactKey))warnings.push({code:'ADAPTED_SOURCE_PAGE_UNVERIFIED',artifactKey,message:'此原件经阅读副本适配；外部页码与副本的对应关系尚未核验。'});
  }}
 };
 const resolveImages=markdownImageResolvers(manifest,bundle.files,key=>'preview_attachment_'+key);
 for(const a of manifest.artifacts){
  stop(options);if(a.status==='not_provided'){warnings.push({code:'ARTIFACT_NOT_PROVIDED',artifactKey:a.key,message:a.reason!});continue;}
  const f=file(a.file!),base={key:a.key,sources:structuredClone(a.sources),sourceSha256:f.sha256};checkSources(a.sources,a.key);
  if(a.format==='markdown'){const parsed=readingMarkdownToBody(f.bytes,resolveImages(a));for(const w of parsed.warnings)warnings.push({...w,artifactKey:a.key});artifacts.set(a.key,{...base,format:'markdown',body:parsed.body});}
  else if(a.format==='graph_json'){const graph=parseReadingGraph(utf8(f.bytes),a.paperKeys);for(const item of [...graph.nodes,...graph.edges])checkSources(item.sources,a.key);artifacts.set(a.key,{...base,format:'graph_json',graph});}
  else if(a.format==='html_single'){
   const sourcePages=new Set(a.sources.flatMap(s=>s.locator.kind==='page'?[s.locator.pageIndex+1]:[]));
   const {html,units,textRoles}=htmlContent(f.bytes,sourcePages);
   artifacts.set(a.key,{...base,format:'html_single',html});
   warnings.push({code:'HTML_DYNAMIC_CONTENT_UNREVIEWED',artifactKey:a.key,message:'交互讲解在离线受限容器中打开。导入预览只检查作者标记和清单页码，动态讲解与论文结论待核验。'});
   if(!units.length)warnings.push({code:'HTML_TEACHING_STRUCTURE_UNDECLARED',artifactKey:a.key,message:'《'+a.title+'》未标记讲解单元，预览无法列出结构缺项。仍可导入并阅读。'});
   const incomplete=units.flatMap((unit,i)=>{
    const missing=[...teachingLabels].filter(([role])=>!unit.has(role)).map(([,label])=>label);
    return missing.length?[{position:i+1,missing}]:[];
   });
   for(const {position,missing} of incomplete.slice(0,5)){
    warnings.push({code:'HTML_TEACHING_UNIT_GAPS',artifactKey:a.key,message:'《'+a.title+'》的第 '+position+' 个讲解单元缺少结构标记：'+missing.join('、')+'。仍可导入。'});
   }
   if(incomplete.length>5)warnings.push({code:'HTML_TEACHING_MORE_GAPS',artifactKey:a.key,message:'《'+a.title+'》另有 '+(incomplete.length-5)+' 个讲解单元缺少结构标记。'});
   const unconfirmed=units.flatMap((unit,i)=>{const empty=[...teachingLabels].filter(([role])=>role!=='source'&&unit.has(role)&&!textRoles.get(unit)?.has(role)).map(([,label])=>label);return empty.length?[{position:i+1,empty}]:[];});
   for(const {position,empty} of unconfirmed.slice(0,5))warnings.push({code:'HTML_TEACHING_TEXT_UNCONFIRMED',artifactKey:a.key,message:'《'+a.title+'》第 '+position+' 个讲解单元的'+empty.join('、')+'标记下未发现静态文字；可能由动态内容或图形提供，请打开核对。仍可导入。'});
   if(unconfirmed.length>5)warnings.push({code:'HTML_TEACHING_MORE_TEXT_UNCONFIRMED',artifactKey:a.key,message:'《'+a.title+'》另有 '+(unconfirmed.length-5)+' 个讲解单元的部分标记未发现静态文字，请打开核对。'});
  }
  else artifacts.set(a.key,{...base,format:'binary',bytes:Buffer.from(f.bytes)});
  stop(options);options.onProgress?.(++completed,count);
 }
 return{papers,artifacts,warnings};
}

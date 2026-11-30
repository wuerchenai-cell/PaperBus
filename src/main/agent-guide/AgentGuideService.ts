import path from'node:path';import{createHash}from'node:crypto';import{lstat,mkdir,readdir,rename,statfs,writeFile}from'node:fs/promises';
import guide from'../../shared/agent-guide-content.json';
import{READING_PACKAGE_LIMITS,RelativeFileSchema,parseReadingManifest}from'../../shared/reading-package-api';
import{parseAgentTaskRequest,type AgentCapabilities,type AgentTaskExportResult}from'../../shared/agent-guide-api';
import type{PaperAsset}from'../../shared/workspace-api';
import type{ReadingOriginalRenderers}from'../reading-packages/ReadingOriginalPreparation';
import{IMAGE_LIMITS}from'../import/ImageDocumentAdapter';import{TEXT_LIMITS}from'../import/TextDocumentAdapter';import{DOCX_LIMITS}from'../import/DocxTypes';
import{requirePlainParent}from'../exchange/ResearchPackageStore';import{readBoundedFile}from'../store/bounded-file';
const sha=(b:Buffer|string)=>createHash('sha256').update(b).digest('hex');
interface Options{vaultRoot:string;projectKey:string;softwareVersion:string;renderers:ReadingOriginalRenderers;workspace:{snapshot():Promise<{papers:PaperAsset[];compatibility?:{readOnly:boolean}}> ;originalSource(raw:unknown):Promise<{bytes:Buffer;fileName:string;sha256:string}>};chooseParent():Promise<string|null>}
export function agentCapabilities(o:Pick<Options,'softwareVersion'|'renderers'>):AgentCapabilities{const names=['single-complete','single-partial','comparison'],manifests=names.map(n=>parseReadingManifest(JSON.parse((guide.files as Record<string,string>)[`templates/${n}/manifest.json`])));return{format:manifests[0].format,version:manifests[0].version,softwareVersion:o.softwareVersion,containers:['directory','zip'],originals:[{format:'pdf',available:true},{format:'png',available:!!o.renderers.decodeImage},{format:'jpeg',available:!!o.renderers.decodeImage},{format:'txt',available:!!o.renderers.renderTextPdf},{format:'md',available:!!o.renderers.renderMarkdownPdf},{format:'docx',available:!!o.renderers.renderDocxPdf}],limits:{...READING_PACKAGE_LIMITS,imageBytes:IMAGE_LIMITS.bytes,textBytes:TEXT_LIMITS.bytes,docxBytes:DOCX_LIMITS.bytes},roles:[...new Set(manifests.flatMap(m=>m.artifacts.map(a=>a.role)))],workflow:'preview_then_confirm',verification:'unreviewed',guideEntry:'agent-guide/SKILL.md',guideText:guide.files['SKILL.md'],cliAvailable:false,readingFeatures:{localMarkdownImages:'local-images-v1',imageNoteEditing:true,htmlSourcePageLink:1},templateNames:names};}
function within(parent:string,child:string){const a=path.resolve(parent).toLowerCase(),b=path.resolve(child).toLowerCase();return b===a||b.startsWith(a+path.sep);}
/** One deterministic staging directory per request. Resume exact partial bytes;
 * never overwrite changed files, follow links or accumulate retry copies.
 */
async function stageFiles(stage:string,files:Map<string,Buffer>){
 try{await mkdir(stage);}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}await requirePlainParent(stage);let entries=0;
 async function inspect(dir:string){for(const e of await readdir(dir,{withFileTypes:true})){if(++entries>256||e.isSymbolicLink())throw Error('AGENT_STAGING_CHANGED');const f=path.join(dir,e.name),relative=path.relative(stage,f).replaceAll('\\','/');if(e.isDirectory())await inspect(f);else if(!e.isFile()||!files.has(relative))throw Error('AGENT_STAGING_CHANGED');}}await inspect(stage);
 for(const[file,b]of files){const dest=path.join(stage,file);await mkdir(path.dirname(dest),{recursive:true});await requirePlainParent(path.dirname(dest));let exists=false;try{exists=!!await lstat(dest);}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  if(exists){if(sha(await readBoundedFile(dest,Math.max(1,b.length),b.length))!==sha(b))throw Error('AGENT_STAGING_CHANGED');}else await writeFile(dest,b,{flag:'wx'});
 }
}
/** Read-only export. Renderer never supplies a filesystem destination, grants
 * execution, signs a proposal, or changes canonical paper/AI verification state.
 */
export class AgentGuideService{
 private busy=false;
 constructor(private readonly o:Options){}
 getCapabilities(){return agentCapabilities(this.o);}
 async exportGuide():Promise<AgentTaskExportResult>{
  if(this.busy)return{status:'error',code:'AGENT_EXPORT_BUSY',message:'另一份工作包正在导出，请等待回执。'};this.busy=true;let stage:string|undefined;
  try{const selected=await this.o.chooseParent();if(selected===null)return{status:'cancelled'};const parent=await requirePlainParent(selected);if(within(this.o.vaultRoot,parent))throw Error('AGENT_EXPORT_INSIDE_VAULT');const files=new Map<string,Buffer>();for(const[k,v]of Object.entries(guide.files)){RelativeFileSchema.parse(k);if(sha(v)!==(guide.fingerprints as Record<string,string>)[k])throw Error('AGENT_GUIDE_CHANGED');files.set('agent-guide/'+k,Buffer.from(v));}files.set('capabilities.json',Buffer.from(JSON.stringify(this.getCapabilities(),null,2)+'\n'));files.set('START.md',Buffer.from('# PaperBus Agent制作说明\n\n先读agent-guide/SKILL.md，再按用户实际原件和问题开始。这里的templates都是合成格式样例，不是用户论文成果，也没有自动派发任务或调用模型。\n'));
   const taskId='guide_'+sha(Buffer.concat([...files.values()])).slice(0,24),target=path.join(parent,'PaperBus-'+taskId),total=[...files.values()].reduce((n,b)=>n+b.length,0);let existing=false;try{existing=!!await lstat(target);}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
   if(existing){await requirePlainParent(target);for(const[file,b]of files){await requirePlainParent(path.dirname(path.join(target,file)));if(sha(await readBoundedFile(path.join(target,file),Math.max(b.length,1),b.length))!==sha(b))throw Error('AGENT_EXISTING_OUTPUT_CHANGED');}return{status:'existing',taskId,directory:target,files:files.size,bytes:total,includeOriginals:false};}
   const volume=await statfs(parent);if(volume.bavail*volume.bsize<total+32*1024*1024)throw Error('AGENT_EXPORT_DISK_FULL');stage=path.join(parent,'.paperbus-guide-writing-'+taskId);await stageFiles(stage,files);await requirePlainParent(parent);await rename(stage,target);stage=undefined;return{status:'exported',taskId,directory:target,files:files.size,bytes:total,includeOriginals:false};
  }catch{return{status:'error',code:'AGENT_GUIDE_EXPORT_FAILED',message:'说明导出未确认，已有目录不覆盖；请保留部分目录并重试。',...(stage?{partialDirectory:stage}:{})};}finally{this.busy=false;}
 }
 async export(raw:unknown):Promise<AgentTaskExportResult>{
  if(this.busy)return{status:'error',code:'AGENT_EXPORT_BUSY',message:'另一份工作包正在导出，请等待回执。'};this.busy=true;let stage:string|undefined;
  try{
   const request=parseAgentTaskRequest(raw);if(request.projectKey!==this.o.projectKey)throw Error('AGENT_PROJECT_CHANGED');const snapshot=await this.o.workspace.snapshot();if(snapshot.compatibility?.readOnly)throw Error('AGENT_SOURCE_READ_ONLY');
   const papers=request.paperVersionIds.map(id=>{const p=snapshot.papers.find(p=>p.paperVersionId===id);if(!p)throw Error('AGENT_SOURCE_MISSING');const original=p.source?.status==='ready'?p.source.sha256:p.sha256;if(original!==request.expectedOriginalSha256[id])throw Error('AGENT_SOURCE_CHANGED');return p;});
   const selected=await this.o.chooseParent();if(selected===null)return{status:'cancelled'};const parent=await requirePlainParent(selected);if(within(this.o.vaultRoot,parent))throw Error('AGENT_EXPORT_INSIDE_VAULT');
   const files=new Map<string,Buffer>(),put=(name:string,text:Buffer|string)=>{RelativeFileSchema.parse(name);if(files.has(name))throw Error('AGENT_EXPORT_FILE_COLLISION');files.set(name,Buffer.isBuffer(text)?Buffer.from(text):Buffer.from(text,'utf8'));},inputs=[];
   for(const[key,text]of Object.entries(guide.files)){if(sha(text)!==(guide.fingerprints as Record<string,string>)[key])throw Error('AGENT_GUIDE_CHANGED');put('agent-guide/'+key,text);}
   for(const[i,p]of papers.entries()){
    const key=i===0?'paper_a':'paper_b',s=p.source?.status==='ready'?p.source:null,format=s?.format??'pdf',originalSha=s?.sha256??p.sha256,file='papers/'+key+'.'+(format==='jpeg'?'jpg':format);
    if(request.includeOriginals){const original=await this.o.workspace.originalSource({paperVersionId:p.paperVersionId,expectedSha256:originalSha});if(original.sha256!==originalSha||sha(original.bytes)!==originalSha)throw Error('AGENT_SOURCE_CHANGED');put(file,original.bytes);}
    inputs.push({key,paperVersionId:p.paperVersionId,title:p.fileName,format,file,sha256:originalSha,readingSha256:p.sha256,included:request.includeOriginals});
   }
   put('capabilities.json',JSON.stringify(this.getCapabilities(),null,2)+'\n');put('task.json',JSON.stringify({format:'paperbus-agent-task',version:1,taskId:request.requestId,projectKey:request.projectKey,mode:request.mode,question:request.question,inputs,output:{kind:'paperbus-reading',version:1,directory:'result',automaticAdoption:false,verification:'unreviewed'}},null,2)+'\n');
   put('TASK.md','# PaperBus 外部Agent工作输入（不是已完成成果）\n\n先读 agent-guide/SKILL.md，再读 task.json 与 capabilities.json。问题以 task.json.question 为准，原件按 inputs 中的 key/实际SHA确认，不按同名文件猜测。\n\n任务：'+request.question+'\n\n'+(request.includeOriginals?'原件已逐字节复制到 papers/；原库和既有笔记未改。':'本包未附原件。请由用户另行提供 task.json 指定SHA的真实材料；尚未取得原件时不要声称完成阅读。')+'\n\n请另建 result/，用根manifest.json、实际原件与真实阅读成果交回。单篇最小粗读、双篇最小比较；可选项做不到就标未提供，科学结论初始未核验。agent-guide/templates 是合成格式示例，不能拿来冒充用户论文结果。用户拖 result/ 或其ZIP后需在软件预览确认，不要把本任务根目录当成果。\n\n本工作包不授权联网发送、网页登录、执行附件或修改软件；需要这些操作时按用户明确授予的范围行动。没有终端也可交普通目录；本版无配套封包CLI。\n');
   const rows=[...files].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([file,b])=>({file,bytes:b.length,sha256:sha(b)}));put('task.files.json',JSON.stringify({version:1,requestId:request.requestId,files:rows},null,2)+'\n');const total=[...files.values()].reduce((n,b)=>n+b.length,0);if(total>READING_PACKAGE_LIMITS.expandedBytes)throw Error('AGENT_EXPORT_SIZE_LIMIT');
   const target=path.join(parent,'PaperBus-Agent-'+request.requestId);let existing=false;try{existing=!!await lstat(target);}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
   if(existing){await requirePlainParent(target);for(const[file,b]of files){await requirePlainParent(path.dirname(path.join(target,file)));const actual=await readBoundedFile(path.join(target,file),Math.max(b.length,1),b.length);if(sha(actual)!==sha(b))throw Error('AGENT_EXISTING_OUTPUT_CHANGED');}return{status:'existing',taskId:request.requestId,directory:target,files:files.size,bytes:total,includeOriginals:request.includeOriginals};}
   const volume=await statfs(parent);if(volume.bavail*volume.bsize<total+32*1024*1024)throw Error('AGENT_EXPORT_DISK_FULL');
   stage=path.join(parent,'.paperbus-agent-writing-'+request.requestId);await stageFiles(stage,files);await requirePlainParent(parent);await rename(stage,target);stage=undefined;
   return{status:'exported',taskId:request.requestId,directory:target,files:files.size,bytes:total,includeOriginals:request.includeOriginals};
  }catch(error){const code=error instanceof Error&&/^[A-Z][A-Z0-9_]+$/.test(error.message)?error.message:'AGENT_TASK_EXPORT_FAILED';return{status:'error',code,message:'工作包导出未确认，原件和规范库保持；请用原请求及相同父目录重试。'+(stage?'部分输出保留在返回目录，未作为完成成果发布。':''),...(stage?{partialDirectory:stage}:{})};}
  finally{this.busy=false;}
 }
}

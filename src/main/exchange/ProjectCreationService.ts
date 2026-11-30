import{mkdir,lstat}from'node:fs/promises';import path from'node:path';import{randomUUID}from'node:crypto';import{z}from'zod';
import{ProjectDisplayMetadata}from'../workspace/ProjectDisplayMetadata';
import{VaultStore}from'../store/VaultStore';import{CanvasDocumentStore}from'../workspace/CanvasDocumentStore';import{DraftJournalStore}from'../workspace/DraftJournalStore';import{captureResearchPackage,requirePlainParent}from'./ResearchPackageStore';
import type{LaunchProject}from'./ResearchPackageService';import type{CreateProjectResult}from'../../shared/project-create-api';import type{OpenProjectResult,PackageFailure}from'../../shared/research-package-api';
const Request=z.object({name:z.string().min(1).max(80).refine(name=>name===name.trim()&&!/[<>:"/\\|?*\u0000-\u001f\u007f]/.test(name)&&!/[. ]$/.test(name)&&!['.','..'].includes(name)&&!/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])$/i.test(name.split('.')[0].trim()))}).strict();
const OpenRequest=z.object({creation_id:z.string().regex(/^[a-f0-9]{32}$/)}).strict();
const messages:Record<string,string>={INVALID_PROJECT_NAME:'项目名称需为 1–80 个字符，不能使用系统保留名称、路径符号或首尾空格。',EEXIST:'同名目录或文件已存在，请更换项目名称，原内容未改。',PROJECT_BUSY:'已有新项目操作正在进行，请先完成或取消。',PROJECT_INSIDE_CURRENT:'请选择当前项目外的父文件夹，避免将两个项目混在一起。',CREATED_PROJECT_CHANGED:'新建项目目录已变化，当前内容保留，请通过“打开已有项目”重新选择。',UNKNOWN_CREATION_ID:'此创建票据无效，请从打开已有项目重新选择。',PROJECT_ALREADY_REQUESTED:'已请求打开此项目，请查看对应窗口。'};
function errorResult(error:unknown,partial?:string):PackageFailure{const candidate=error instanceof z.ZodError?'INVALID_PROJECT_NAME':String((error as NodeJS.ErrnoException)?.code||(error as Error)?.message||'PROJECT_CREATE_FAILED'),code=Object.hasOwn(messages,candidate)||['EACCES','EPERM','ENOSPC','EROFS'].includes(candidate)?candidate:'PROJECT_CREATE_FAILED';return{status:'error',code,message:partial?'新建尚未完成，新目录已保留供排查，当前项目未改。':messages[code]||'新项目操作尚未完成，当前项目保持，请检查所选位置后重试。',...(partial?{partial_project_path:partial}:{})};}
function inside(root:string,target:string){const relative=path.relative(path.resolve(root),target);return!relative||relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);}
interface Created{root:string;dev:number;ino:number;requested:boolean}
export class ProjectCreationService{
 private busy=false;private created=new Map<string,Created>();
 constructor(private readonly currentRoot:string,private readonly chooseParent:()=>Promise<string|null>,private readonly launch:LaunchProject){}
 async create(raw:unknown):Promise<CreateProjectResult>{
  if(this.busy)return errorResult(Error('PROJECT_BUSY'));this.busy=true;let reserved:string|undefined;
  try{const{name}=Request.parse(raw),selected=await this.chooseParent();if(selected===null)return{status:'cancelled'};const parent=await requirePlainParent(selected),target=path.join(parent,name);if(inside(this.currentRoot,target))throw Error('PROJECT_INSIDE_CURRENT');
   // mkdir without recursion is the exclusive reservation. Existing files,
   // folders and junctions all fail; no cleanup deletes a failed creation.
   await mkdir(target,{recursive:false});reserved=target;await VaultStore.open(target);const display=await(await ProjectDisplayMetadata.open(target)).rename({name,expectedRevision:0});if(display.status!=='saved')throw Error('PROJECT_CREATE_FAILED');const canvas=await(await CanvasDocumentStore.open(target)).load(),drafts=await(await DraftJournalStore.open(target)).load();if(canvas.status!=='ready'||drafts.status!=='ready')throw Error('PROJECT_CREATE_FAILED');
   const packed=await captureResearchPackage(target);if(packed.summary.papers||packed.summary.notes||packed.summary.evidence||packed.summary.views||packed.summary.drafts)throw Error('PROJECT_CREATE_FAILED');const stat=await lstat(target),id=randomUUID().replaceAll('-','');this.created.set(id,{root:target,dev:stat.dev,ino:stat.ino,requested:false});return{status:'created',creation_id:id,project_path:target};
  }catch(error){return errorResult(error,reserved);}finally{this.busy=false;}
 }
 async openCreated(raw:unknown):Promise<OpenProjectResult>{
  if(this.busy)return errorResult(Error('PROJECT_BUSY'));this.busy=true;
  try{const{creation_id}=OpenRequest.parse(raw),record=this.created.get(creation_id);if(!record)throw Error('UNKNOWN_CREATION_ID');if(record.requested)throw Error('PROJECT_ALREADY_REQUESTED');await requirePlainParent(record.root);const stat=await lstat(record.root);if(stat.dev!==record.dev||stat.ino!==record.ino)throw Error('CREATED_PROJECT_CHANGED');await captureResearchPackage(record.root);await this.launch(record.root);record.requested=true;return{status:'requested',project_path:record.root};
  }catch(error){return errorResult(error);}finally{this.busy=false;}
 }
}

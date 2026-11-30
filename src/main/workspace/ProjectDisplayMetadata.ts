import{z}from'zod';import path from'node:path';import{VaultStore}from'../store/VaultStore';import{atomic,encode}from'../store/storage-io';import{readBoundedFile}from'../store/bounded-file';import{assertJson}from'../../shared/workspace';
import{PROJECT_DISPLAY_FILE,ProjectDisplayNameSchema,ProjectDisplaySchema,type ProjectDisplaySnapshot,type RenameProjectResult}from'../../shared/project-display-api';
const Rename=z.object({name:ProjectDisplayNameSchema,expectedRevision:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)}).strict();
/** Presentation metadata only: no path change or new canonical project ID. */
export class ProjectDisplayMetadata{
 private constructor(private vault:VaultStore){}
 static async open(root:string){return new ProjectDisplayMetadata(await VaultStore.open(root));}
 async read():Promise<ProjectDisplaySnapshot>{try{const data=ProjectDisplaySchema.parse(JSON.parse((await readBoundedFile(path.join(this.vault.root,PROJECT_DISPLAY_FILE),16384)).toString('utf8')));return{status:'ready',name:data.name,revision:data.revision,persisted:true};}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return{status:'ready',name:'未命名项目',revision:0,persisted:false};return{status:'read_only',name:'名称待确认',message:'项目名称文件损坏、版本不支持或不可读取，原文件保留。'};}}
 async rename(raw:unknown):Promise<RenameProjectResult>{try{assertJson(raw);const request=Rename.parse(raw);return await this.vault.withWriter(async()=>{const current=await this.read();if(current.status!=='ready')return{status:'read_only',message:current.message};if(current.revision!==request.expectedRevision)return{status:'conflict',current,message:'项目名称已被另一窗口修改，请读取当前名称后重试。'};const next=ProjectDisplaySchema.parse({version:1,revision:current.revision+1,name:request.name});await atomic(this.vault.root,PROJECT_DISPLAY_FILE,encode(next));return{status:'saved',name:next.name,revision:next.revision};});}catch{return{status:'error',message:'项目名称尚未保存，名称和项目目录未被覆盖或移动。'};}}
}

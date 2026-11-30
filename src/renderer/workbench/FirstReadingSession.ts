import type{PaperAsset,NoteRecord,SaveNoteInput,WorkspaceApi}from'../../shared/workspace-api';
import type{WorkspaceDocument,ViewCommand}from'../../shared/workspace';
import{isProjectContext}from'../../shared/project-context';
import{createEmptyBody}from'../../domain/notes/NoteService';
import{createCanvasTool}from'./placement';

export interface FirstReadingState{status:'idle'|'busy'|'ready'|'preserved'|'error';message:string}
export interface FirstReadingPort{
 current():{document:WorkspaceDocument|null;persisted:boolean;status:string;active:boolean};
 command(command:ViewCommand):boolean;flush():Promise<void>;retry():Promise<void>;refresh(noteId:string):Promise<void>;
}
type Api=Pick<WorkspaceApi,'getProjectContext'|'snapshot'|'saveNote'>;
type Attempt={paper:PaperAsset;automatic:boolean;workspaceId:string;projectKey?:string;request?:SaveNoteInput;note?:NoteRecord;command?:Extract<ViewCommand,{type:'StartReadingWorkspace'}>;applied?:boolean};
/** Coordinates existing canonical note and layout writers. Holds original retry identities. */
export class FirstReadingSession{
 private state:FirstReadingState={status:'idle',message:''};private listeners=new Set<()=>void>();private pending:Attempt|null=null;private running:Promise<void>|null=null;
 constructor(private readonly api:Api,private readonly port:FirstReadingPort){}
 getSnapshot=()=>this.state;subscribe=(f:()=>void)=>{this.listeners.add(f);return()=>this.listeners.delete(f);};
 private publish(status:FirstReadingState['status'],message:string){this.state={status,message};for(const f of this.listeners)f();}
 private eligible(automatic:boolean){const c=this.port.current();return c.active&&c.status==='saved'&&!!c.document&&!c.document.view_instances.length&&!c.document.dock_layout&&(!automatic||!c.persisted);}
 start(paper:PaperAsset,automatic=true):Promise<void>{
  if(this.running)return this.running;
  if(this.pending){this.publish('error','上一份阅读现场尚未确认，请使用“重试打开阅读”；新导入资料已保留。');return Promise.resolve();}
  if(this.port.current().status==='loading'){this.publish('idle','资料已导入，正在等工作区恢复后打开阅读。');return Promise.resolve();}
  if(!this.eligible(automatic)){this.publish('preserved','导入资料已保留，当前工作区布局保持。可从工具箱继续打开。');return Promise.resolve();}
  const document=this.port.current().document!;this.pending={paper:structuredClone(paper),automatic,workspaceId:document.workspace_id};return this.retry();
 }
 retry=():Promise<void>=>{
  if(this.running)return this.running;if(!this.pending)return Promise.resolve();
  this.publish('busy','正在打开原文与独立笔记…');this.running=this.execute(this.pending).finally(()=>{this.running=null;});return this.running;
 };
 private preserve(message:string){this.pending=null;this.publish('preserved',message);}
 private async sameProject(a:Attempt){const c=this.port.current(),p=await this.api.getProjectContext();return c.active&&this.port.current().active&&c.document?.workspace_id===a.workspaceId&&this.port.current().document?.workspace_id===a.workspaceId&&isProjectContext(p)&&p.path_key===a.projectKey;}
 private async execute(a:Attempt){
  try{
   if(!a.projectKey){const p=await this.api.getProjectContext();if(!isProjectContext(p))throw Error('Project identity unavailable');a.projectKey=p.path_key;}
   if(!await this.sameProject(a)){this.preserve('项目已切换，原资料和已保存笔记保留；未修改其他项目布局。');return;}
   if(a.applied){await this.port.retry();if(!await this.sameProject(a)){this.preserve('原阅读现场已保留，请在原项目核对。');return;}await this.port.refresh(a.note!.id);this.pending=null;this.publish('ready','原文与独立笔记已打开并保存。');return;}
   if(!this.eligible(a.automatic)){this.preserve('工作区已由你调整，布局保持；已保存笔记可在笔记库中打开。');return;}
   if(!a.note){
    if(!a.request){const s=await this.api.snapshot();if(!await this.sameProject(a)){this.preserve('项目已切换，未创建笔记或布局。');return;}
     const canonical=s.papers.find(p=>p.paperVersionId===a.paper.paperVersionId&&p.sha256===a.paper.sha256&&p.assetId===a.paper.assetId);if(!canonical)throw Error('Imported paper unavailable');
     const title=('阅读笔记 · '+canonical.fileName).slice(0,300);a.note=s.notes.find(n=>n.note_scope==='paper'&&n.paper_version_id===canonical.paperVersionId&&n.title===title&&!n.ai_provenance);
     if(!a.note)a.request={paperVersionId:canonical.paperVersionId,title,body:createEmptyBody(),expectedRevision:0,idempotencyKey:'first_read_'+crypto.randomUUID().replaceAll('-','')};
    }
    if(!a.note){if(!this.eligible(a.automatic)){this.preserve('工作区已调整，导入资料保留，未额外创建笔记。');return;}const r=await this.api.saveNote(structuredClone(a.request!));if(r.status!=='saved'||!r.note)throw Error('Note acknowledgement unavailable');a.note=r.note;}
   }
   if(!await this.sameProject(a)){this.preserve('原项目笔记已保留，未修改新项目布局。');return;}
   await this.port.refresh(a.note.id);
   if(!await this.sameProject(a)||!this.eligible(a.automatic)){this.preserve('已保存独立笔记；当前布局保持，可从笔记库打开。');return;}
   if(!a.command){const p=a.paper;const reader=createCanvasTool('pdf',{x:0,y:0},{entity_id:p.paperVersionId,entity_type:'paper_version',binding:'fixed',revision:1,paper_version_id:p.paperVersionId,asset_sha256:p.sha256}),note=createCanvasTool('note',{x:660,y:0},{entity_id:a.note.id,entity_type:'note',binding:'live',revision:a.note.revision});a.command={type:'StartReadingWorkspace',reader,note,presentation:this.port.current().document?.presentation==='docked'?'docked':'canvas'};}
   if(!this.port.command(a.command))throw Error('Initial layout refused');a.applied=true;await this.port.flush();
   this.pending=null;this.publish('ready','原文与独立笔记已打开并保存；可用顶部自由画布与对照切换排布。');
  }catch{this.publish('error','打开阅读尚未确认，资料和笔记保持。请重试原请求，或用底部布局重试；不要重复创建笔记。');}
 }
}

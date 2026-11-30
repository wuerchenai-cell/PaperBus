import type{NoteRecord}from'../../shared/workspace-api';import type{NoteDuplicateApi,NoteDuplicateRequest}from'../../shared/note-duplicate-api';
type Snapshot={pending:boolean;unconfirmed:boolean;leaving:boolean;sourceId:string;sourceTitle:string;message:string;savedCopy:NoteRecord|null};
export class NoteDuplicateSession{
 private request:NoteDuplicateRequest|null=null;private owner:string|null=null;private listeners=new Set<()=>void>();private state:Snapshot={pending:false,unconfirmed:false,leaving:false,sourceId:'',sourceTitle:'',message:'',savedCopy:null};
 constructor(private readonly api:NoteDuplicateApi){}
 subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn);};};getSnapshot=()=>this.state;
 pendingRequestText=()=>this.request?JSON.stringify(this.request,null,2):'';
 private set(patch:Partial<Snapshot>){this.state={...this.state,...patch};for(const fn of this.listeners)fn();}
 prepareLeave(){return!this.state.pending&&!this.state.unconfirmed;}
 beginLeave(owner:string){if(this.owner||!this.prepareLeave())return false;this.owner=owner;this.set({leaving:true});return true;}
 cancelLeave(owner:string){if(this.owner!==owner)return;this.owner=null;this.set({leaving:false});}
 async copy(source:NoteRecord,onCopied:(note:NoteRecord)=>Promise<void>){
  if(this.state.pending||this.state.leaving)return;if(this.request){this.set({message:'上一副本尚未确认，请先重试该请求，避免重复创建。'});return;}
  this.request={sourceNoteId:source.id,expectedRevision:source.revision,requestId:'copy_'+crypto.randomUUID().replaceAll('-',''),title:(source.title.slice(0,295)+' · 副本').slice(0,300)};
  this.set({sourceId:source.id,sourceTitle:source.title,savedCopy:null});await this.execute(onCopied);
 }
 async retry(onCopied:(note:NoteRecord)=>Promise<void>){if(this.request&&!this.state.pending&&!this.state.leaving)await this.execute(onCopied);}
 private async execute(onCopied:(note:NoteRecord)=>Promise<void>){const request=this.request;if(!request)return;this.set({pending:true,message:'正在复制已提交正文…'});
  try{const result=await this.api.duplicateNote(request);
   if(result.status==='copied'||result.status==='already_copied'){
    if(result.note.id===request.sourceNoteId||result.source.noteId!==request.sourceNoteId||result.source.revision!==request.expectedRevision)throw Error('Copy receipt mismatch');this.set({savedCopy:result.note});
    try{await onCopied(result.note);}catch{this.set({unconfirmed:true,message:'独立副本已保存，但视图打开未确认。可用同一请求重试；原笔记保持。'});return;}
    this.request=null;this.set({unconfirmed:false,message:'已复制为独立笔记；之后编辑两份正文互不覆盖。'});
   }else if(result.status==='conflict'||result.status==='read_only'){
    this.request=null;this.set({unconfirmed:false,message:result.message});
   }else if(result.status==='error')this.set({unconfirmed:true,message:result.message+' 请保留窗口，用同一请求重试。'});
  }catch{this.set({unconfirmed:true,message:'副本创建回执尚未确认。已保留原请求，请重试确认后再退出，避免重复创建。'});}
  finally{this.set({pending:false});}
 }
}

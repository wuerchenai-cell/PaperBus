import type{AgentGuideApi,AgentTaskRequest,AgentTaskExportResult}from'../../shared/agent-guide-api';
type State={busy:boolean;request:AgentTaskRequest|null;unconfirmed:boolean;result:AgentTaskExportResult|null;message:string};
/** An export's original question/source tuple survives a lost response. */
export class AgentTaskSession{
 private state:State={busy:false,request:null,unconfirmed:false,result:null,message:''};private listeners=new Set<()=>void>();
 constructor(private api:Pick<AgentGuideApi,'exportAgentTask'>,private recovery:{request?:AgentTaskRequest|null;persist?:(request:AgentTaskRequest|null)=>Promise<boolean>;archive?:(request:AgentTaskRequest)=>Promise<boolean>}={}){if(recovery.request)this.state={...this.state,request:structuredClone(recovery.request),unconfirmed:true,message:'已恢复上次未确认的工作包请求；请核对同一父目录，旧项目请求不会自动用于新项目。'};}
 get=()=>this.state;subscribe=(f:()=>void)=>{this.listeners.add(f);return()=>{this.listeners.delete(f);};};private set(p:Partial<State>){this.state={...this.state,...p};for(const f of this.listeners)f();}
 async start(input:Omit<AgentTaskRequest,'requestId'>){if(this.state.busy||this.state.unconfirmed)return;this.set({request:{...structuredClone(input),requestId:'agt_'+crypto.randomUUID().replaceAll('-','')},result:null});await this.retry();}
 async archiveForNewTask(){const request=this.state.request;if(!request||this.state.busy||!this.recovery.archive)return;this.set({busy:true});try{if(!await this.recovery.archive(structuredClone(request)))throw Error('Archive unconfirmed');this.set({request:null,unconfirmed:false,result:null,message:'旧请求原样保留在本地历史，未确认其外部执行状态。可在当前项目重新准备任务。'});}catch{this.set({unconfirmed:true,message:'旧请求记录写盘尚未确认或已达16条限额，未清除原请求。请先保留本地副本。'});}finally{this.set({busy:false});}}
 async retry(){const request=this.state.request;if(!request||this.state.busy)return;const previouslyUnconfirmed=this.state.unconfirmed;this.set({busy:true,message:'请选择导出父目录，正在准备Agent工作输入…'});try{
  if(this.recovery.persist&&!await this.recovery.persist(request))throw Error('Input not durable');
  const result=await this.api.exportAgentTask(structuredClone(request));
  if(result.status==='exported'||result.status==='existing'){if(this.recovery.persist&&!await this.recovery.persist(null)){this.set({result,unconfirmed:true,message:'工作包已导出，原请求清理回执未确认；请保留窗口，用原请求核对。'});return;}this.set({result,unconfirmed:false,request:null,message:'工作目录已准备，可交给外部Agent；它尚未读取或完成任务。'});}
  else if(result.status==='cancelled'){const cleared=!previouslyUnconfirmed&&(!this.recovery.persist||await this.recovery.persist(null));this.set({result,request:cleared?null:request,unconfirmed:!cleared,message:cleared?'已取消选择，未导出工作目录。':'本次选择已取消，先前请求仍需核对，原请求保留。'});}
  else if(result.status==='error'){const retain=previouslyUnconfirmed||!!result.partialDirectory;if(!retain&&this.recovery.persist&&!await this.recovery.persist(null))throw Error('Input clear not confirmed');this.set({result,unconfirmed:retain,request:retain?request:null,message:result.message});}
 }catch{this.set({unconfirmed:true,message:'工作输入写盘或导出回执未确认，原问题、来源和请求保留；请用原请求重试。'});}finally{this.set({busy:false});}}
}

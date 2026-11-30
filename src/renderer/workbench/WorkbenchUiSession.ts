import{freshWorkbenchUi,WorkbenchUiSchema,type WorkbenchUi,type WorkbenchUiApi}from'../../shared/workbench-ui-api';
import {LocalReadTimeout,withLocalReadDeadline} from '../async/local-read-deadline';
type State={status:'loading'|'ready'|'saving'|'error'|'conflict'|'read_only';revision:number;state:WorkbenchUi;pending:boolean;message:string;readConfirmed:boolean};
export class WorkbenchUiSession{
 private snapshot:State={status:'loading',revision:0,state:freshWorkbenchUi(),pending:false,message:'',readConfirmed:false};private listeners=new Set<()=>void>();private loading:Promise<void>|null=null;private running:Promise<boolean>|null=null;private request:Parameters<WorkbenchUiApi['saveWorkbenchUi']>[0]|null=null;private generation=0;private timer:ReturnType<typeof setTimeout>|null=null;
 constructor(private host:WorkbenchUiApi){}get=()=>this.snapshot;subscribe=(f:()=>void)=>{this.listeners.add(f);return()=>{this.listeners.delete(f);};};private set(p:Partial<State>){this.snapshot={...this.snapshot,...p};for(const f of this.listeners)f();}
 start():Promise<void>{
  if(this.loading)return this.loading;
  if(this.snapshot.readConfirmed||this.snapshot.status==='read_only')return Promise.resolve();
  this.loading=(async()=>{
   // Assign the shared read Promise before notifying reentrant subscribers.
   await Promise.resolve();
   this.set({status:'loading',message:'正在读取界面现场…'});
   try{
    const result=await withLocalReadDeadline(()=>this.host.loadWorkbenchUi());
    if(result.status==='ready'){
     // Validate before adopting either revision or state. Defaults never become
     // a writable baseline merely because an earlier read rejected or timed out.
     const state=WorkbenchUiSchema.parse(result.state);
     this.set({status:'ready',revision:result.revision,state,readConfirmed:true,message:''});
    }else this.set({status:'read_only',message:result.message});
   }catch(error){
    this.set({status:'error',message:error instanceof LocalReadTimeout?'界面现场读取超时，旧现场保留；请重新读取，不用空白覆盖已有输入。':'界面现场尚未读取，旧现场保留；请重新读取，不用空白覆盖已有输入。'});
   }
  })().finally(()=>{this.loading=null;});
  return this.loading;
 }
 update(patch:Partial<WorkbenchUi>):boolean{if(!this.snapshot.readConfirmed||['loading','read_only'].includes(this.snapshot.status))return false;try{const state=WorkbenchUiSchema.parse({...this.snapshot.state,...structuredClone(patch)});if(JSON.stringify(state)===JSON.stringify(this.snapshot.state))return true;this.generation++;this.set({state,pending:true});if(this.timer)clearTimeout(this.timer);if(!['error','conflict'].includes(this.snapshot.status))this.timer=setTimeout(()=>{this.timer=null;void this.flush();},180);return true;}catch{return false;}}
 flush():Promise<boolean>{if(this.running)return this.running;this.running=this.drain(false).finally(()=>{this.running=null;});return this.running;}
 retry():Promise<boolean>{if(this.running)return this.running;this.running=this.drain(true).finally(()=>{this.running=null;});return this.running;}
 private async drain(retry:boolean){
  if(!this.snapshot.readConfirmed){
   if(retry||this.loading||this.snapshot.status==='loading')await this.start();
   if(!this.snapshot.readConfirmed)return !retry&&!this.snapshot.pending&&!this.request;
  }
  // Publish the running Promise before any saving notification can reenter
  // retry(). This preserves the original one-drain ownership boundary.
  await Promise.resolve();
  if(this.timer){clearTimeout(this.timer);this.timer=null;}if(!this.snapshot.pending&&!this.request)return true;if(this.snapshot.status==='read_only'||!retry&&['error','conflict'].includes(this.snapshot.status))return false;
  while(this.snapshot.pending||this.request){if(!this.request)this.request={expectedRevision:this.snapshot.revision,idempotencyKey:'ui_'+crypto.randomUUID().replaceAll('-',''),state:structuredClone(this.snapshot.state)};const request=this.request;this.set({status:'saving',message:'正在保存界面输入…'});try{const r=await this.host.saveWorkbenchUi(structuredClone(request));if(r.status!=='saved'){this.set({status:r.status,message:r.message});return false;}this.request=null;const newer=JSON.stringify(this.snapshot.state)!==JSON.stringify(request.state);this.set({revision:r.revision,status:'ready',pending:newer,message:newer?'后续输入继续保存…':'界面输入已保存。'});}catch{this.set({status:'error',message:'界面输入回执未确认，原请求和后续输入保留；请用原请求重试。'});return false;}}
  return true;
 }
}

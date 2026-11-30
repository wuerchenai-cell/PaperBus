/** 图表取数 renderer 会话：与符号会话同一纪律——同一时刻只允许一个未确认请求，
 * 丢失 ACK 保留原请求等待重试，read_only 不进入写路径。 */
import type{ChartDigitizerApi,ChartDigitizerSnapshot,ChartDigitizerWriteResult,DigitizerRecord,SaveRecordRequest}from'../../shared/chart-digitizer-api';
export type ChartSessionState={status:'loading'|'ready'|'read_only'|'error';snapshot:ChartDigitizerSnapshot|null;message:string;busy:boolean;pending:boolean;pendingOwner:string|null};
export class ChartDigitizerSession{
 readonly api:ChartDigitizerApi;
 private state:ChartSessionState={status:'loading',snapshot:null,message:'',busy:false,pending:false,pendingOwner:null};
 private listeners=new Set<()=>void>();
 private pendingAction:(()=>Promise<ChartDigitizerWriteResult<DigitizerRecord>>)|null=null;
 private dirtyForms=new Set<string>();
 private recoverableForms=new Set<string>();
 private composingViews=new Set<string>();
 constructor(api:ChartDigitizerApi){this.api=api;}
 subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
 getSnapshot=()=>this.state;
 private set(patch:Partial<ChartSessionState>){this.state={...this.state,...patch};for(const l of this.listeners)l();}
 setFormDirty(viewId:string,dirty:boolean){if(dirty)this.dirtyForms.add(viewId);else this.dirtyForms.delete(viewId);}
 setFormRecoveryReady(viewId:string,ready:boolean){if(ready)this.recoverableForms.add(viewId);else this.recoverableForms.delete(viewId);}
 /** Projection keeps the view and flushes its queued recovery state; deletion/export still use prepareLeave. */
 setViewComposing(id:string,active:boolean){if(active)this.composingViews.add(id);else this.composingViews.delete(id);}
 prepareProjection(){return !this.composingViews.size&&!this.state.busy&&!this.state.pending&&[...this.dirtyForms].every(id=>this.recoverableForms.has(id));}
 prepareLeave(){return !this.composingViews.size&&!this.state.busy&&!this.state.pending&&this.dirtyForms.size===0;}
 /** Removing a clean sibling view must not discard or wait for another form. */
 prepareViewLeave(viewId:string){return !!viewId&&!this.composingViews.has(viewId)&&!this.dirtyForms.has(viewId)&&(!(this.state.busy||this.state.pending)||(this.state.pendingOwner!==null&&this.state.pendingOwner!==viewId));}
 async refresh(){try{const r=await this.api.listDigitizerRecords();if(r.status==='ready')this.set({status:'ready',snapshot:r.snapshot,message:''});else this.set({status:r.status,snapshot:null,message:r.message});}catch(e){this.set({status:'error',snapshot:null,message:String((e as Error).message||e)});}}
 async run(action:()=>Promise<ChartDigitizerWriteResult<DigitizerRecord>>,ownerViewId:string|null=null):Promise<ChartDigitizerWriteResult<DigitizerRecord>>{
  if(this.state.busy||this.pendingAction)return{status:'error',code:'CHART_PENDING_ACK',message:'请先确认原取数请求的保存回执，再提交新操作。'};
  this.set({pendingOwner:ownerViewId});return this.perform(action);
 }
 private async perform(action:()=>Promise<ChartDigitizerWriteResult<DigitizerRecord>>):Promise<ChartDigitizerWriteResult<DigitizerRecord>>{
  this.pendingAction=action;this.set({busy:true,pending:true,message:''});
  try{const result=await action();
   if(result.status==='saved'||result.status==='already_applied'){this.pendingAction=null;this.set({pending:false,pendingOwner:null});await this.refresh();}
   else if(result.status==='conflict'||result.status==='read_only'){this.pendingAction=null;this.set({pending:false,pendingOwner:null,message:result.message});}
   else this.set({message:('message'in result?result.message:'保存回执未确认。')+' 请以原请求重试，或先核对实际记录再解除重试。'});
   return result;
  }catch{const message='图表取数保存回执未确认；原点选和标定保留，请重试原请求。';this.set({message});return{status:'error',code:'UI_INVOKE_FAILED',message};}
  finally{this.set({busy:false});}
 }
 async retry():Promise<ChartDigitizerWriteResult<DigitizerRecord>>{if(this.state.busy||!this.pendingAction)return{status:'error',code:'CHART_NO_RETRY',message:'当前没有可重试请求。'};return this.perform(this.pendingAction);}
 abandonPending(){if(this.state.busy)return false;this.pendingAction=null;this.set({pending:false,pendingOwner:null,message:'原点选仍保留。请刷新核对实际保存结果，再决定修改；解除重试不表示原请求未曾保存。'});return true;}
 records():DigitizerRecord[]{return this.state.snapshot?.records??[];}
 buildSaveRequest(request:SaveRecordRequest){return this.api.saveDigitizerRecord(request);}
}

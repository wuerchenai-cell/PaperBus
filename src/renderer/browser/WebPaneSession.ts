import type {WebToolApi,WebToolRequest,WebToolState}from'../../shared/web-tool-api';
/** One focus-pane owner; token guards callbacks and delayed StrictMode cleanup. */
export class WebPaneSession{
 private token:string|null=null;private started:Promise<void>|null=null;private closePromise:Promise<void>|null=null;
 private nativeClosed=false;private nativeParked=false;private closed=false;private disposed=false;private off:(()=>void)|null=null;
 private eventVersion=0;private requestSequence=0;
 private finalState:WebToolState|null=null;
 constructor(private id:string,private host:WebToolApi,private flush:()=>Promise<void>,private save:(state:WebToolState)=>unknown,private show:(state:WebToolState)=>void,private notice:(message:string)=>void=()=>{}){}
 private accept(state:WebToolState):void{if(state.view_id!==this.id||state.token!==this.token||this.disposed)return;this.show(state);if(this.save(state)===false)throw Error('网页现场尚未保存，布局当前不可写');}
 start():Promise<void>{if(!this.started)this.started=(async()=>{
  await this.flush();const opened=await this.host.webTool({action:'open',view_id:this.id});this.token=opened.token;
  if(this.disposed){await this.host.webTool({action:'close',view_id:this.id,token:opened.token}).catch(()=>undefined);return;}
  this.off=this.host.onWebToolState(state=>{if(state.view_id!==this.id||state.token!==this.token||this.disposed||this.closed||this.nativeClosed||this.nativeParked)return;this.eventVersion++;try{this.accept(state)}catch{/* the next explicit snapshot/close reports a failed state save */}});this.accept(opened);
 })();return this.started;}
 async request(input:Omit<WebToolRequest,'view_id'|'token'>|{action:string;[key:string]:unknown}):Promise<WebToolState>{
  await this.start();if(!this.token||this.closed||this.nativeClosed||this.nativeParked||this.disposed||this.closePromise)throw Error('网页正在关闭或已经关闭，请重新打开');
  const sequence=++this.requestSequence,eventVersion=this.eventVersion;
  const state=await this.host.webTool({...input,view_id:this.id,token:this.token}as WebToolRequest);
  if(sequence===this.requestSequence&&eventVersion===this.eventVersion&&!this.closed&&!this.nativeClosed&&!this.closePromise)this.accept(state);return state;
 }
 park():Promise<void>{return this.finish('park');}
 close():Promise<void>{return this.finish('close');}
 private finish(action:'park'|'close'):Promise<void>{if(this.closed)return Promise.resolve();if(this.closePromise)return this.closePromise;
  this.closePromise=(async()=>{
   try{await this.start();}catch{if(!this.token){this.closed=true;return;}}
   if(this.token&&!this.nativeClosed&&(action==='close'||!this.nativeParked)){this.finalState=await this.host.webTool({action,view_id:this.id,token:this.token});if(action==='close')this.nativeClosed=true;else this.nativeParked=true;}
   if(this.finalState)this.accept(this.finalState);
   await this.flush();this.closed=true;this.off?.();this.off=null;
   if(this.finalState?.error)this.notice(this.finalState.error);
  })().finally(()=>{this.closePromise=null;});return this.closePromise;
 }
 async prepareClose():Promise<boolean>{try{await this.close();return true;}catch{return false;}}
 dispose():void{if(this.disposed)return;this.disposed=true;this.off?.();this.off=null;if(this.token&&!this.nativeClosed&&!this.nativeParked){const token=this.token;void this.host.webTool({action:'close',view_id:this.id,token}).catch(()=>undefined);}}
}

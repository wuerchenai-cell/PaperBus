import{APP_COMMAND_IDS,parseAppCommand,type AppCommandContext,type AppCommandId}from'../../shared/app-command';
type CommandRejection = {status:'rejected';message:string};
export type AppCommandRunResult = void | boolean | CommandRejection;
interface Handler{available(context:AppCommandContext):boolean;requiresTarget?:boolean;run(context:AppCommandContext):AppCommandRunResult|Promise<AppCommandRunResult>}
export class AppCommandRouter{
 private handlers=new Map<AppCommandId,{handler:Handler;token:symbol}>();private busy=new Set<AppCommandId>();
 private listeners=new Set<()=>void>();private epoch=0;
 subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
 getSnapshot=()=>this.epoch;
 private changed(){this.epoch++;for(const listener of this.listeners)listener();}
 constructor(private context:()=>AppCommandContext){}
 register(id:AppCommandId,handler:Handler){const entry={handler,token:Symbol(id)};this.handlers.set(id,entry);return()=>{if(this.handlers.get(id)===entry)this.handlers.delete(id);};}
 available():AppCommandId[]{const context=this.context();return APP_COMMAND_IDS.filter(id=>{const h=this.handlers.get(id)?.handler;try{return!!h&&!this.busy.has(id)&&(!h.requiresTarget||!!context.focusedViewId)&&h.available(context);}catch{return false;}});}
 async dispatch(raw:unknown):Promise<{status:'executed'|'rejected';message:string}>{
  let id:AppCommandId|undefined,ownsBusy=false;try{const command=parseAppCommand(raw),context={...this.context()},h=this.handlers.get(command.id)?.handler;id=command.id;
   if(command.scope&&(command.scope.projectKey!==context.projectKey||command.scope.workspaceId!==context.workspaceId))return{status:'rejected',message:'项目或工作区已变化，请在当前项目重新选择命令。'};
   if(!h||this.busy.has(id)||!h.available(context)||h.requiresTarget&&!context.focusedViewId||command.targetViewId&&command.targetViewId!==context.focusedViewId)return{status:'rejected',message:'当前没有匹配的可用目标，或同一操作仍在处理。'};
   this.busy.add(id);ownsBusy=true;this.changed();
   const result=await h.run(context);
   if(result && typeof result==='object')return result;
   return result===false?{status:'rejected',message:'操作尚未确认，原内容保留。'}:{status:'executed',message:''};
  }catch{return{status:'rejected',message:'命令格式无效或操作未确认，原内容保留。'};}finally{if(id&&ownsBusy){this.busy.delete(id);this.changed();}}
 }
}

import {createHash,randomUUID} from 'node:crypto';
import {parseWebRequest,parseWebLocalState,safeWebUrl,type WebToolState,type WebToolRequest,type WebReadingState} from '../../shared/web-tool-api';
import {ToolViewInstanceSchema,type ToolViewInstance} from '../../shared/workspace';
export interface WebSurface {execute(request:SurfaceRequest):Promise<WebReadingState>;dispose():void}
export interface SurfaceRequest {action:string;url?:string;rect?:{x:number;y:number;width:number;height:number};factor?:number;left?:number;top?:number;visible?:boolean}
export interface WebSurfaceConfig {view_id:string;partition:string;url:string;content_scale:number;scroll_left:number;scroll_top:number}

type Entry={token:string;signature:string;surface:WebSurface;parked:boolean;last:WebReadingState};
const timedOut=(error:unknown)=>!!error&&typeof error==='object'&&'code'in error&&error.code==='WEB_PAGE_UNRESPONSIVE';
/** Owns native instances only. Persisted view identity is checked on each request. */
export class WebToolRegistry {
 private entries=new Map<string,Entry>();
 private queues=new Map<string,Promise<unknown>>();
 private disposed=false;
 constructor(private projectKey:string,private views:()=>Promise<readonly ToolViewInstance[]>,private create:(config:WebSurfaceConfig,notify:(state:WebReadingState)=>void)=>WebSurface,private notify?:(state:WebToolState)=>void){}

 execute(raw:unknown):Promise<WebToolState>{
  const request=parseWebRequest(raw);
  const next=(this.queues.get(request.view_id)??Promise.resolve()).then(()=>this.perform(request));
  const tail=next.catch(()=>undefined);
  this.queues.set(request.view_id,tail);
  void tail.then(()=>{if(this.queues.get(request.view_id)===tail)this.queues.delete(request.view_id)});
  return next;
 }

 /** Layout reconciliation must not wait for a page's JavaScript to respond. */
 async reconcile():Promise<void>{
  if(this.disposed)return;
  const all=await this.views();
  if(this.disposed)return;
  let failure:unknown=null;
  for(const [id,entry] of [...this.entries]){
   let matches=false;
   try{matches=this.configuration(all.find(v=>v.view_id===id)).partition===entry.signature;}catch{/* Removed or changed layout: close only this native owner. */}
   if(!matches)try{this.drop(id);}catch(error){failure??=error;}
  }
  if(failure)throw Object.assign(Error('WEB_CLOSE_UNCONFIRMED：浏览器关闭尚未确认，其余活页已独立清理；请保留现场并重试。'),{code:'WEB_CLOSE_UNCONFIRMED',cause:failure});
 }

 private configuration(raw:unknown):WebSurfaceConfig{
  const view=ToolViewInstanceSchema.parse(raw);
  if(view.tool_type!=='web'||view.tool_version!=='1.0.0'||view.state_version!==1)throw Error('网页实例不可用');
  const state=parseWebLocalState(view.local_state);
  const hash=createHash('sha256').update(JSON.stringify([this.projectKey,state.session_policy,state.partition_ref,state.session_policy==='isolated'?view.view_id:null])).digest('hex');
  return{view_id:view.view_id,partition:'persist:paperbus-web-'+hash,url:state.url,content_scale:state.content_scale,scroll_left:state.scroll_left,scroll_top:state.scroll_top};
 }

 private async read(id:string,entry:Entry,request:SurfaceRequest):Promise<WebReadingState>{
  const token=entry.token,state=await entry.surface.execute(request);
  if(this.disposed||this.entries.get(id)!==entry||entry.token!==token)throw Error('网页实例票据已失效，请重新打开');
  entry.last={...state};return state;
 }

 private async snapshot(id:string,entry:Entry):Promise<WebReadingState>{
  try{return await this.read(id,entry,{action:'snapshot'})}
  catch(error){
   if(!timedOut(error)||this.disposed||this.entries.get(id)!==entry)throw error;
   return{...entry.last,error:'网页暂时无响应；仅保留最后已确认的地址与滚动位置，未发送的网页输入只保留在当前活页。'};
  }
 }

 private async perform(request:WebToolRequest):Promise<WebToolState>{
  if(this.disposed)throw Error('网页工作区已关闭');
  const all=await this.views();
  if(this.disposed)throw Error('网页工作区已关闭');
  let config:WebSurfaceConfig;
  try{config=this.configuration(all.find(x=>x.view_id===request.view_id))}
  catch(error){this.drop(request.view_id);throw error}
  let entry=this.entries.get(request.view_id);

  if(request.action==='open'){
   if(entry?.parked&&entry.signature===config.partition){
    const state=await this.snapshot(request.view_id,entry);
    if(safeWebUrl(state.url)===safeWebUrl(config.url)){
     entry.token='web_'+randomUUID().replaceAll('-','');entry.parked=false;entry.last={...state};
     return{...state,view_id:request.view_id,token:entry.token};
    }
   }
   if(entry){this.drop(request.view_id);entry=undefined}
   if(this.entries.size>=8)throw Error('已保留8个浏览器活页；请先保存重要输入并关闭不需要的浏览器视图，再打开新实例。收起不会释放活页。');
   const token='web_'+randomUUID().replaceAll('-','');
   const surface=this.create(config,state=>{
    const current=this.entries.get(request.view_id);
    if(!this.disposed&&current?.surface===surface){
     current.last={...state};
     if(!current.parked)this.notify?.({...state,view_id:request.view_id,token:current.token});
    }
   });
   entry={token,signature:config.partition,surface,parked:false,last:{url:config.url,title:'',loading:false,error:null,scroll_left:config.scroll_left,scroll_top:config.scroll_top,content_scale:config.content_scale,visible:false}};
   this.entries.set(request.view_id,entry);
   try{
    await this.read(request.view_id,entry,{action:'open',url:config.url});
    return{...await this.snapshot(request.view_id,entry),view_id:request.view_id,token};
   }catch(error){if(this.entries.get(request.view_id)===entry)this.drop(request.view_id);throw error}
  }

  if(!entry||entry.token!==request.token)throw Error('网页实例票据已失效，请重新打开');
  if(entry.signature!==config.partition){this.drop(request.view_id);throw Error('网页会话策略已变更，请重新打开')}
  if(request.action==='close'){
   const state=await this.snapshot(request.view_id,entry);
   this.drop(request.view_id);
   if(state.error?.startsWith('WEB_CLOSE_UNCONFIRMED'))state.error='网页已关闭；上次关闭未确认，本次已完成。地址与最近确认的位置保持，网页中未发送的文字不保证恢复。';
   if(state.error?.includes('仅保留最后'))state.error='网页已关闭；由于页面无响应，仅保存最后已确认的地址与滚动位置，未发送的网页输入无法恢复。';
   return{...state,visible:false,view_id:request.view_id,token:entry.token};
  }
  if(request.action==='park'){
   const snapshot=await this.snapshot(request.view_id,entry);
   const state=await this.read(request.view_id,entry,{action:'visibility',visible:false});
   if(snapshot.error?.includes('仅保留最后'))state.error=snapshot.error;
   entry.parked=true;entry.last={...state};
   return{...state,visible:false,view_id:request.view_id,token:entry.token};
  }
  if(entry.parked)throw Error('网页已收起，请重新打开');
  const state=await this.read(request.view_id,entry,request as SurfaceRequest);
  return{...state,view_id:request.view_id,token:entry.token};
 }

 private drop(id:string):void{const entry=this.entries.get(id);if(!entry)return;entry.surface.dispose();if(this.entries.get(id)===entry)this.entries.delete(id);}
 dispose():void{
  this.disposed=true;
  for(const[id,entry]of [...this.entries])try{this.drop(id);}catch{
   try{this.notify?.({...entry.last,view_id:id,token:entry.token,error:'WEB_CLOSE_UNCONFIRMED：网页关闭尚未确认，其余活页已继续清理。'});}catch{/* Native surface also records failure through the existing diagnostic port. */}
  }
 }
}

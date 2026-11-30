import {session,WebContentsView,Menu,clipboard,type BrowserWindow,type Session,type ContextMenuParams} from 'electron';
import {safeWebUrl,type WebReadingState} from '../../shared/web-tool-api';
import type {WebSurface,WebSurfaceConfig,SurfaceRequest} from './WebToolRegistry';
const configured=new WeakSet<Session>();
function configure(partition:string):void{
 const owner=session.fromPartition(partition);if(configured.has(owner))return;
 owner.setPermissionRequestHandler((_wc,_permission,answer)=>answer(false));owner.setPermissionCheckHandler(()=>false);
 owner.on('will-download',event=>event.preventDefault());configured.add(owner);
}
/** A fixed focus-pane surface; never placed in the CSS-transformed free canvas. */
export function createNativeWebSurface(host:BrowserWindow,config:WebSurfaceConfig,notify:(state:WebReadingState)=>void,onSelection?:(selection:{viewId:string;text:string;url:string;title:string})=>void,onProblem?:()=>void|Promise<void>):WebSurface{
 safeWebUrl(config.url);configure(config.partition);
 const view=new WebContentsView({webPreferences:{partition:config.partition,nodeIntegration:false,nodeIntegrationInWorker:false,contextIsolation:true,sandbox:true,webSecurity:true,allowRunningInsecureContent:false}});
 const wc=view.webContents;wc.setZoomMode('isolated');wc.setWindowOpenHandler(()=>({action:'deny'}));
 let disposed=false,closeAccepted=false,attached=false,loaded=false,crashed=false,loadGeneration=0,documentVersion=0,selectionEpoch=0;
 const selectionNavigation=()=>{selectionEpoch++;};wc.on('did-start-navigation',selectionNavigation);
 const pendingReads=new Set<()=>void>();
 const pageReads=new Map<string,{promise:Promise<any>;expired:boolean}>();
 const timeoutError=()=>Object.assign(Error('网页暂时无响应，无法确认最新滚动位置；可以收起保留活页，或明确关闭网页。'),{code:'WEB_PAGE_UNRESPONSIVE'});
 const processGoneMessage='WEB_PROCESS_GONE：网页进程已退出。网址、倍率与最近确认的位置保留；未发送的输入无法确认恢复。可主动点击刷新重试，或收起浏览器继续阅读。';
 const processGoneError=()=>Object.assign(Error(processGoneMessage),{code:'WEB_PROCESS_GONE'});
 // Page JS may never settle. Native controls must not depend on its response.
 function readPage(script:string):Promise<any>{
  if(crashed)return Promise.reject(processGoneError());
  const key=loadGeneration+':'+documentVersion+':'+script;
  let read=pageReads.get(key);
  if(read?.expired)return Promise.reject(timeoutError());
  if(!read){
   const promise=Promise.resolve().then(()=>{if(disposed||wc.isDestroyed())throw Error('网页实例已关闭');if(crashed)throw processGoneError();return wc.executeJavaScript(script);});
   read={promise,expired:false};pageReads.set(key,read);
   const clear=()=>{if(pageReads.get(key)?.promise===promise)pageReads.delete(key)};
   void promise.then(clear,clear);
  }
  const activeRead=read;
  return new Promise((resolve,reject)=>{
   let done=false;
   const settle=(error:unknown,value?:unknown)=>{if(done)return;done=true;clearTimeout(timer);pendingReads.delete(cancel);if(error)reject(error);else resolve(value);};
   const cancel=()=>settle(crashed?processGoneError():Error('网页实例已关闭'));
   const timer=setTimeout(()=>{activeRead.expired=true;settle(timeoutError());},2000);
   pendingReads.add(cancel);
   activeRead.promise.then(value=>settle(null,value),error=>settle(error));
  });
 }
 let rect={x:0,y:0,width:0,height:0};
 let restore={left:config.scroll_left,top:config.scroll_top};
 const state:WebReadingState={url:config.url,title:'',loading:false,error:null,scroll_left:config.scroll_left,scroll_top:config.scroll_top,content_scale:config.content_scale,visible:false};
 const navigation=()=>{if(!disposed&&!crashed&&!wc.isDestroyed()){state.has_focus=wc.isFocused();state.can_go_back=wc.navigationHistory.canGoBack();state.can_go_forward=wc.navigationHistory.canGoForward();}};const emit=()=>{if(!disposed){navigation();notify({...state});}};wc.on('focus',emit);wc.on('blur',emit);
 const processGone=()=>{
  if(disposed||crashed||host.isDestroyed())return;
  crashed=true;loaded=false;++loadGeneration;++documentVersion;++selectionEpoch;state.loading=false;state.has_focus=false;state.error=processGoneMessage;
  for(const cancel of [...pendingReads])cancel();pageReads.clear();
  try{view.setVisible(false);host.webContents.focus();}catch{/* Snapshot still exposes the failure if the native tree has already ended. */}
  try{emit();}catch{/* An unavailable renderer cannot erase the local failure state. */}
  const generation=loadGeneration;
  const diagnosticFailed=()=>{if(!disposed&&crashed&&generation===loadGeneration){state.error=processGoneMessage+' 诊断记录暂未保存，可在帮助中稍后核对。';try{emit();}catch{/* Retain the visible failure for the next snapshot. */}}};
  try{void Promise.resolve(onProblem?.()).catch(diagnosticFailed);}catch{diagnosticFailed();}
 };wc.on('render-process-gone',processGone);
 const keyboard=(event:{preventDefault():void},input:{type:string;key:string;control?:boolean;meta?:boolean;alt?:boolean;isComposing?:boolean})=>{
  if(disposed||host.isDestroyed()||input.type!=='keyDown'||input.isComposing)return;
  if((input.control||input.meta)&&!input.alt&&input.key.toLowerCase()==='l'){event.preventDefault();state.address_focus_epoch=(state.address_focus_epoch??0)+1;host.webContents.focus();emit();}
  else if(input.key==='Escape'&&state.loading&&!input.control&&!input.meta&&!input.alt){event.preventDefault();++loadGeneration;++documentVersion;wc.stop();state.loading=false;emit();}
  else if(input.alt&&!input.control&&!input.meta&&['ArrowLeft','ArrowRight'].includes(input.key)){event.preventDefault();restore={left:0,top:0};if(input.key==='ArrowLeft'&&wc.navigationHistory.canGoBack())wc.navigationHistory.goBack();if(input.key==='ArrowRight'&&wc.navigationHistory.canGoForward())wc.navigationHistory.goForward();}
 };wc.on('before-input-event',keyboard);
 const selectionMenu=(_event:unknown,params:ContextMenuParams)=>{
  if(disposed||host.isDestroyed()||wc.isDestroyed()||!state.visible||params.isEditable||typeof params.selectionText!=='string'||!params.selectionText.trim())return;
  const text=params.selectionText,generation=loadGeneration,document=documentVersion,epoch=selectionEpoch,pageUrl=wc.getURL(),url=params.frameURL||pageUrl;
  let safe=false;try{safe=['http:','https:'].includes(new URL(safeWebUrl(url)).protocol);}catch{/* unsupported frame: no capture */}
  const current=()=>!disposed&&!host.isDestroyed()&&!wc.isDestroyed()&&state.visible&&epoch===selectionEpoch&&generation===loadGeneration&&document===documentVersion&&wc.getURL()===pageUrl;
  const tooLong=text.length>60000;
  const menu=Menu.buildFromTemplate([
   {label:'复制选中文字',enabled:!tooLong,click:()=>{if(!current())return;try{clipboard.writeText(text);}catch{state.error='复制未确认；请保留选区后明确重试。';emit();}}},
   {label:tooLong?'选区过长，请缩小到需要带回的段落':'带回理解笔记…',enabled:Boolean(onSelection)&&safe&&!tooLong,click:()=>{
    if(!current())return;
    try{onSelection?.({viewId:config.view_id,text,url,title:wc.getTitle().slice(0,500)});host.webContents.focus();}
    catch(error){state.error=error instanceof Error?error.message.slice(0,2000):'选区未能带回；请重新选择后重试。';emit();}
   }},
  ]);menu.popup({window:host});
 };wc.on('context-menu',selectionMenu);
 const valid=(url:string)=>{try{safeWebUrl(url);return true;}catch{return false;}};
 const guard=(event:{preventDefault():void;url?:string},url?:string)=>{if(!valid(url??event.url??'')){event.preventDefault();state.error='已阻止不支持的跳转地址';emit();}};
 const start=()=>{if(disposed||host.isDestroyed()||wc.isDestroyed())return;crashed=false;documentVersion++;pageReads.clear();loaded=false;state.loading=true;state.error=null;if(attached)bounds();emit();};
 async function finish(){
  const generation=loadGeneration,document=documentVersion;
  try{
   if(disposed||crashed||host.isDestroyed()||wc.isDestroyed())return;state.url=safeWebUrl(wc.getURL()||state.url);state.title=wc.getTitle().slice(0,2000);
   wc.setZoomMode('isolated');wc.setZoomFactor(state.content_scale);
   // Saved position belongs to this document only. A later link starts at its own position.
   const position=restore;restore={left:0,top:0};
   await readPage(`window.scrollTo(${Number(position.left)},${Number(position.top)});({left:window.scrollX,top:window.scrollY})`);
   if(disposed||generation!==loadGeneration||document!==documentVersion)return;
   loaded=true;state.loading=false;await sample();
   if(!disposed&&generation===loadGeneration&&document===documentVersion)emit();
  }catch(error){if(!disposed&&generation===loadGeneration&&document===documentVersion){state.loading=false;state.error=String((error as Error).message);emit();}}
 }
 const fail=(_event:unknown,code:number,description:string,url:string,isMainFrame:boolean)=>{if(!disposed&&!crashed&&isMainFrame!==false&&code!==-3){state.loading=false;state.error=description.slice(0,2000);if(valid(url))state.url=url;emit();}};
 const title=(_event:unknown,next:string)=>{state.title=next.slice(0,2000);emit();};
 wc.on('will-navigate',guard);wc.on('will-redirect',guard);wc.on('will-frame-navigate',guard);
 wc.on('did-start-loading',start);wc.on('did-finish-load',finish);wc.on('did-fail-load',fail);wc.on('page-title-updated',title);
 async function sample(){
  if(disposed||wc.isDestroyed())throw Error('网页实例已关闭');
  if(crashed)return{...state};
  if(loaded&&!state.loading){
   const generation=loadGeneration,document=documentVersion;
   const url=wc.getURL();if(url)state.url=safeWebUrl(url);
   const position=await readPage('({left:window.scrollX,top:window.scrollY})');
   if(disposed||host.isDestroyed()||wc.isDestroyed())throw Error('网页实例已关闭');
   if(generation!==loadGeneration||document!==documentVersion)return{...state};
   if(!Number.isFinite(position?.left)||!Number.isFinite(position?.top))throw Error('无法读取网页滚动位置');
   state.scroll_left=Math.min(1e9,Math.max(0,position.left));state.scroll_top=Math.min(1e9,Math.max(0,position.top));
   state.content_scale=wc.getZoomFactor();
  }
  navigation();return{...state};
 }
 function bounds(){
  const size=host.getContentBounds(),x=Math.max(0,Math.min(size.width,Math.round(rect.x))),y=Math.max(0,Math.min(size.height,Math.round(rect.y)));
  const right=Math.max(x,Math.min(size.width,Math.round(rect.x+rect.width))),bottom=Math.max(y,Math.min(size.height,Math.round(rect.y+rect.height)));
  view.setBounds({x,y,width:right-x,height:bottom-y});view.setVisible(state.visible&&!crashed&&right>x&&bottom>y);
 }
 function load(url:string){
  const target=safeWebUrl(url),generation=++loadGeneration;state.url=target;loaded=false;state.loading=true;state.error=null;emit();
  void wc.loadURL(target).catch(error=>{if(!disposed&&generation===loadGeneration&&!String(error.message).includes('ERR_ABORTED')){state.loading=false;state.error=error.message.slice(0,2000);emit();}});
 }
 return{
  async execute(request:SurfaceRequest){
   if(disposed&&!closeAccepted&&!wc.isDestroyed()&&request.action==='snapshot')return{...state,error:state.error??'WEB_CLOSE_UNCONFIRMED：网页关闭尚未确认，请保留窗口并重试关闭。'};
   if(disposed||host.isDestroyed()||wc.isDestroyed())throw Error('网页实例已关闭');
   switch(request.action){
    case'open':if(!attached){host.contentView.addChildView(view);attached=true;view.setVisible(false);}load(request.url??'about:blank');break;
    case'navigate':restore={left:0,top:0};load(request.url!);break;
    case'bounds':rect={...request.rect!};bounds();break;
    case'visibility':state.visible=!!request.visible;bounds();if(!state.visible)host.webContents.focus();break;
    case'zoom':state.content_scale=request.factor!;if(!crashed)wc.setZoomFactor(request.factor!);break;
    case'restore':restore={left:request.left!,top:request.top!};state.scroll_left=restore.left;state.scroll_top=restore.top;if(loaded){await readPage(`window.scrollTo(${restore.left},${restore.top})`);}break;
    case'focus':if(crashed)host.webContents.focus();else if(state.visible)wc.focus();break;
    case'back':restore={left:0,top:0};if(wc.navigationHistory.canGoBack())wc.navigationHistory.goBack();break;
    case'forward':restore={left:0,top:0};if(wc.navigationHistory.canGoForward())wc.navigationHistory.goForward();break;
    case'reload':restore={left:state.scroll_left,top:state.scroll_top};wc.reload();break;
    case'stop':++loadGeneration;++documentVersion;wc.stop();state.loading=false;emit();break;
   }
   if(request.action==='snapshot')return sample();
   navigation();return{...state};
  },
  dispose(){
   if(disposed&&closeAccepted)return;
   const failures:string[]=[];
   const attempt=(step:string,action:()=>void)=>{try{action();return true;}catch{failures.push(step);return false;}};
   if(!disposed){
    disposed=true;++loadGeneration;++documentVersion;++selectionEpoch;
    for(const remove of [
     ()=>wc.removeListener('render-process-gone',processGone),
     ()=>wc.removeListener('did-start-navigation',selectionNavigation),
     ()=>wc.removeListener('context-menu',selectionMenu),
     ()=>wc.removeListener('before-input-event',keyboard),
     ()=>wc.removeListener('focus',emit),()=>wc.removeListener('blur',emit),
     ()=>wc.removeListener('will-navigate',guard),()=>wc.removeListener('will-redirect',guard),
     ()=>wc.removeListener('will-frame-navigate',guard),
     ()=>wc.removeListener('did-start-loading',start),()=>wc.removeListener('did-finish-load',finish),
     ()=>wc.removeListener('did-fail-load',fail),()=>wc.removeListener('page-title-updated',title),
    ])attempt('listener',remove);
    for(const cancel of [...pendingReads])attempt('pending-read',cancel);
    pageReads.clear();
   }
   // A destroyed View must not prevent closing its independently live webContents.
   const hostAlive=!host.isDestroyed();
   if(hostAlive&&attempt('hide',()=>view.setVisible(false)))state.visible=false;
   if(attached&&(!hostAlive||attempt('detach',()=>host.contentView.removeChildView(view))))attached=false;
   if(wc.isDestroyed())closeAccepted=true;
   else{
    attempt('stop',()=>wc.stop());
    closeAccepted=attempt('close',()=>wc.close({waitForBeforeUnload:false}));
   }
   if(closeAccepted)state.visible=false;
   else state.error='WEB_CLOSE_UNCONFIRMED：网页关闭尚未确认，原活页仍保留关闭票据；请重试关闭，勿重复打开。';
   if(failures.length){
    const failed=()=>{if(!closeAccepted)state.error+=' 关闭诊断暂未保存。';};
    try{void Promise.resolve(onProblem?.()).catch(failed);}catch{failed();}
   }
   if(!closeAccepted)throw Object.assign(Error(state.error!),{code:'WEB_CLOSE_UNCONFIRMED'});
  }
 };
}

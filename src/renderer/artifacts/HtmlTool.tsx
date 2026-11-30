import{ContentScaleControl}from'../workbench/ContentScaleControl';
import{useContext,useEffect,useMemo,useRef,useState}from'react';
import{ToolVisibilityContext}from'../tools/tool-visibility';
import type{ToolViewInstance}from'../../shared/workspace';
import type{PaperHtmlApi,HtmlFrameResult}from'../../shared/html-artifact-api';
import{acceptHtmlMessage,readHtmlView,type HtmlCaptureGroup}from'./html-view';
import'./html-artifacts.css';
type Props={onReturnToReading?:()=>unknown;onOpenOriginal?:(paperVersionId:string,pageIndex?:number,assetSha256?:string)=>unknown;view:ToolViewInstance;api:Pick<PaperHtmlApi,'openHtmlFrame'|'closeHtmlFrame'>;group:HtmlCaptureGroup;onLocal:(id:string,patch:Record<string,unknown>)=>boolean};
export function HtmlTool({view,api,group,onLocal,onOpenOriginal,onReturnToReading}:Props){
 const visible=useContext(ToolVisibilityContext),parsed=readHtmlView(view),key=parsed.status==='ready'?JSON.stringify(parsed.request):'',latest=useRef({view,onLocal,visible,onOpenOriginal,key});latest.current={view,onLocal,visible,onOpenOriginal,key};
 const iframe=useRef<HTMLIFrameElement>(null),[frame,setFrame]=useState<Extract<HtmlFrameResult,{status:'ready'}>|null>(null),[phase,setPhase]=useState('loading'),[notice,setNotice]=useState(''),[reload,setReload]=useState(0);
 const [positionNotice,setPositionNotice]=useState(''),[scaleNotice,setScaleNotice]=useState('');
 const navigationOwner=useMemo(()=>({}),[key,api,group,reload]),navigationCurrent=useRef<object|null>(navigationOwner),navigationLock=useRef<object|null>(null);
 navigationCurrent.current=navigationOwner;
 const[navigation,setNavigation]=useState<{owner:object;pending:boolean;message:string}>({owner:navigationOwner,pending:false,message:''});
 const navigationPending=navigation.owner===navigationOwner&&navigation.pending;
 useEffect(()=>{navigationCurrent.current=navigationOwner;return()=>{if(navigationCurrent.current===navigationOwner)navigationCurrent.current=null;if(navigationLock.current===navigationOwner)navigationLock.current=null;};},[navigationOwner]);
 function commitLocal(patch:Record<string,unknown>,kind:'position'|'scale'){
  const current=latest.current;
  try{if(current.onLocal(current.view.view_id,patch)){if(kind==='scale')setScaleNotice('');else setPositionNotice('');return true;}}catch{}
  if(kind==='scale')setScaleNotice('讲解倍率尚未保存，原倍率保留；请先处理布局保存状态后重试。');
  else setPositionNotice('阅读位置尚未保存，原记录保留；请先处理布局保存状态后重试。');
  return false;
 }
 async function followReading(action:()=>unknown,failure:string){
  const owner=navigationOwner;
  if(navigationCurrent.current!==owner||navigationLock.current===owner)return;
  navigationLock.current=owner;setNavigation({owner,pending:true,message:''});
  let message='';
  try{if(await action()===false)message=failure;}
  catch{message=failure;}
  finally{if(navigationLock.current===owner)navigationLock.current=null;if(navigationCurrent.current===owner)setNavigation({owner,pending:false,message});}
 }
 useEffect(()=>{
  if(!key){setFrame(null);setPhase('unavailable');return;}let active=true,positionAccepted=true,entry:Extract<HtmlFrameResult,{status:'ready'}>|null=null,restored=false,unavailable=false,restoreId='',restoreTarget:{left:number;top:number}|null=null,readyTimer:ReturnType<typeof setTimeout>|null=null,openTimer:ReturnType<typeof setTimeout>|null=null;
  const waits=new Map<string,{resolve:(ok:boolean)=>void;timer:ReturnType<typeof setTimeout>}>();setFrame(null);setPhase('loading');setNotice('');setPositionNotice('');setScaleNotice('');
  const post=(message:object)=>{try{const target=iframe.current?.contentWindow;if(!target)return false;target.postMessage(message,'*');return true;}catch{if(active)setNotice('交互页面通信尚未确认，原成果与保存位置保留；可重新打开。');return false;}};
  const closeOwned=(token:string)=>{void Promise.resolve().then(()=>api.closeHtmlFrame({viewId:view.view_id,token})).catch(()=>{});};
  function save(left:number,top:number){const current=readHtmlView(latest.current.view);if(current.status!=='ready'||latest.current.key!==key)return false;if(current.local.scroll_left===left&&current.local.scroll_top===top){setPositionNotice('');return true;}return commitLocal({scroll_left:left,scroll_top:top},'position');}
  function receive(event:MessageEvent){if(!entry||!active||latest.current.key!==key)return;const message=acceptHtmlMessage(event,iframe.current?.contentWindow,entry.token);if(!message)return;
   if(message.kind==='paperbus-html-blocked'){setNotice('已阻止外部链接跳转。此视图只运行成果内置交互。');return;}
   if(message.kind==='paperbus-html-source-page'){const source=readHtmlView(latest.current.view);if(!restored||!latest.current.visible||source.status!=='ready'||JSON.stringify(source.request)!==key)return;void followReading(()=>latest.current.onOpenOriginal?.(source.request.paperVersionId,message.page-1,source.request.assetSha256),'原文页暂未打开，讲解与阅读位置保持；请从工具栏打开原文。');return;}
   if(message.kind==='paperbus-html-ready'){if(restoreId)return;const current=readHtmlView(latest.current.view);if(current.status!=='ready')return;restoreId='restore_'+crypto.randomUUID();restoreTarget={left:current.local.scroll_left,top:current.local.scroll_top};if(!post({kind:'paperbus-html-restore',token:entry.token,requestId:restoreId,scrollLeft:current.local.scroll_left,scrollTop:current.local.scroll_top})){unavailable=true;setPhase('unavailable');}return;}
   if(message.kind==='paperbus-html-restore-fallback'){if(message.requestId!==restoreId||!restoreTarget||message.scrollLeft>restoreTarget.left+1||message.scrollTop>restoreTarget.top+1)return;restored=true;unavailable=false;if(readyTimer)clearTimeout(readyTimer);setPhase('ready');setNotice('上次的阅读位置目前无法到达，已打开当前可读位置；页面内步骤需重新选择。');return;}
   if(message.kind==='paperbus-html-restored'){if(message.requestId!==restoreId||!restoreTarget||Math.abs(message.scrollLeft-restoreTarget.left)>1||Math.abs(message.scrollTop-restoreTarget.top)>1)return;restored=true;unavailable=false;if(readyTimer)clearTimeout(readyTimer);setPhase('ready');return;}
   if(!restored)return;const ok=save(message.scrollLeft,message.scrollTop);positionAccepted=ok;if(message.requestId){const wait=waits.get(message.requestId);if(wait){clearTimeout(wait.timer);waits.delete(message.requestId);wait.resolve(ok);}}
  }
  // Inactive retained tabs keep the last accepted position. Chromium may throttle
  // messages to their frames for seconds; never replace that position with zero.
  // A known rejected position still blocks leaving. Visible readers require ACK.
  const detach=group.register(view.view_id,async()=>{if(!latest.current.visible)return positionAccepted;if(!entry||!restored)return unavailable;const requestId='capture_'+crypto.randomUUID();return new Promise<boolean>(resolve=>{const timer=setTimeout(()=>{waits.delete(requestId);if(active)setNotice('阅读位置尚未确认，请稍后重试切换或关闭。');resolve(false);},1800);waits.set(requestId,{resolve,timer});if(!post({kind:'paperbus-html-capture',token:entry!.token,requestId})){clearTimeout(timer);waits.delete(requestId);resolve(false);}});});
  window.addEventListener('message',receive);
  openTimer=setTimeout(()=>{if(active)setNotice('交互讲解打开等待较久，仍在等待当前请求；可继续等待或点击重新打开，原成果和保存位置保留。');},30_000);
  // Preserve the existing immediate acquire/release lifetime while handling a
  // synchronous bridge failure through the same visible rejection path.
  const open=()=>{try{return Promise.resolve(api.openHtmlFrame({...JSON.parse(key),sessionId:'mount_'+crypto.randomUUID().replaceAll('-','')}));}catch(error){return Promise.reject(error);}};
  void open().then(result=>{if(openTimer)clearTimeout(openTimer);if(result.status!=='ready'){unavailable=true;if(active){setPhase('unavailable');setNotice(result.message);}return;}entry=result;if(!active){closeOwned(result.token);return;}setNotice('');setFrame(result);readyTimer=setTimeout(()=>{if(active&&!restored){unavailable=true;setPhase('unavailable');setNotice('交互页面尚未就绪，可重新打开；原文件和保存位置保留。');}},6000);},()=>{if(openTimer)clearTimeout(openTimer);unavailable=true;if(active){setPhase('unavailable');setNotice('HTML 阅读尚未确认，原成果保留，请重新打开。');}});
  return()=>{active=false;detach();window.removeEventListener('message',receive);if(readyTimer)clearTimeout(readyTimer);if(openTimer)clearTimeout(openTimer);for(const wait of waits.values()){clearTimeout(wait.timer);wait.resolve(false);}waits.clear();if(entry)closeOwned(entry.token);};
 },[key,api,group,reload,view.view_id]);
 if(parsed.status!=='ready')return<div className="html-tool-unavailable" role="status">HTML 视图格式暂不支持，原布局与成果保留。</div>;
 const scale=parsed.local.content_scale,title=frame?.artifact.title??parsed.local.html_title??'交互讲解（HTML）';
 return<section className="html-tool wb-inner-scroll" aria-label="交互讲解（HTML）" data-testid={'html-tool-'+view.view_id} data-state={phase}>

  <header className="html-tool-bar"><span className="html-document-label" title={title}><b>交互讲解</b></span><ContentScaleControl key={key} label="HTML内容倍率" value={scale} min={.5} max={3} onCommit={content_scale=>commitLocal({content_scale},'scale')}/><button type="button" onClick={()=>setReload(n=>n+1)} title="重新运行页面；页面内部交互会重置，阅读位置保留">重新打开</button></header>
  {(onOpenOriginal||onReturnToReading)&&<nav className="html-context-actions" aria-label="讲解与原文">{onReturnToReading&&<button type="button" disabled={navigationPending} onClick={()=>void followReading(onReturnToReading,'来源阅读暂未打开，讲解与阅读位置保持；请从资料库重新选择。')}>返回来源阅读</button>}{onOpenOriginal&&<button type="button" disabled={navigationPending} className="html-original-link" onClick={()=>void followReading(()=>onOpenOriginal(parsed.request.paperVersionId,undefined,parsed.request.assetSha256),'原文页暂未打开，讲解与阅读位置保持；请从资料库重新选择。')}>查看这份讲解的原文</button>}</nav>}<div className="html-tool-frame-wrap">{frame&&<iframe ref={iframe} title={'交互 HTML · '+title} src={frame.url} sandbox="allow-scripts" referrerPolicy="no-referrer" style={{width:100/scale+'%',height:100/scale+'%',transform:`scale(${scale})`,transformOrigin:'0 0'}}/>}{phase==='loading'&&<p className="html-tool-loading" role="status">正在打开交互成果…</p>}</div>
  {navigationPending&&<p className="html-tool-notice" role="status">正在确认阅读跳转；讲解与已保存位置保持，请等待本次结果。</p>}
  {navigation.owner===navigationOwner&&navigation.message&&<p className="html-tool-notice" role="status">{navigation.message}</p>}
  {positionNotice&&<p className="html-tool-notice" role="status">{positionNotice}</p>}{scaleNotice&&<p className="html-tool-notice" role="status">{scaleNotice}</p>}
  {notice&&<p className="html-tool-notice" role="status">{notice}{phase==='unavailable'&&frame&&<button type="button" onClick={()=>{if(commitLocal({scroll_left:0,scroll_top:0},'position'))setReload(n=>n+1);}}>从页首重新阅读</button>}</p>}
 </section>;
}

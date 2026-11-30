import{browserAddress}from'../../shared/browser-bookmarks';
import {useEffect,useRef,useState}from'react';
import type{ToolViewInstance,ViewCommand}from'../../shared/workspace';
import {resolveBrowserInput} from '../../shared/browser-address';
import {parseWebLocalState}from'../../shared/web-tool-api';
import '../browser/web-tool.css';
export function WebToolCard({view,onCommand,onOpen}:{view:ToolViewInstance;onCommand:(c:ViewCommand)=>unknown;onOpen:(id:string)=>void}){
 const [input,setInput]=useState(()=>browserAddress(String((view.local_state as Record<string,unknown>)?.url??'about:blank'))),[error,setError]=useState('');
 const addressDirty=useRef(false);
 let state:ReturnType<typeof parseWebLocalState>|undefined;try{state=parseWebLocalState(view.local_state);}catch{/* retain unknown state */}
 const url=state?.url;useEffect(()=>{if(url!==undefined&&!addressDirty.current)setInput(browserAddress(url))},[url]);
 if(!state)return<div role="alert">此网页状态暂不支持，原数据已保留。</div>;
 function update(patch:Record<string,unknown>){const local_state={...state,...patch};parseWebLocalState(local_state);if(onCommand({type:'UpdateViewState',view_id:view.view_id,local_state})===false)throw Error('布局暂时不可写，修改未保存');}
 return<section className="web-tool-card nodrag nopan nowheel" aria-label="网页地址卡" onWheel={e=>e.stopPropagation()}><span className="web-card-mark">↗</span><h3>浏览器</h3><p>输入网址或百度搜索词，与文献和笔记并排使用。</p><form onSubmit={e=>{e.preventDefault();try{const {url}=resolveBrowserInput(input,'baidu');update({url,scroll_left:0,scroll_top:0});addressDirty.current=false;setInput(url);setError('');onOpen(view.view_id);}catch(err){setError(String((err as Error).message))}}}><label>网页地址<input aria-label={`${view.view_id} 网页地址`} value={input} onChange={e=>{addressDirty.current=true;setInput(e.target.value)}}/></label><button type="submit">打开网址或搜索</button></form><label>会话<select aria-label={`${view.view_id} 会话策略`} value={state.session_policy} onChange={e=>{try{update({session_policy:e.target.value});setError('')}catch(err){setError(String((err as Error).message))}}}><option value="shared">同项目共享会话</option><option value="isolated">此实例独立会话</option></select></label><small>共享登录状态时，滚动与倍率仍独立。提交地址或搜索后打开浏览器，不会代你发送消息。</small><button className="web-open-button" onClick={()=>onOpen(view.view_id)}>打开浏览器</button>{error&&<p role="alert">{error}</p>}</section>;
}

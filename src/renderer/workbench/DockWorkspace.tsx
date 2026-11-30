import{createContext,useContext,useEffect,useRef,useState,useSyncExternalStore,type ReactNode}from'react';
import{DockviewReact,themeLight,type DockviewApi,type DockviewReadyEvent,type IDockviewPanelProps,type IDockviewPanelHeaderProps}from'dockview-react';
import type{ToolViewInstance,ViewCommand,WorkspaceDocument}from'../../shared/workspace';
import{dockToTree,treeToDock,type DockTree}from'./dock-layout';
import{ToolVisibilityContext}from'../tools/tool-visibility';
import{WorkbenchIcon}from'./WorkbenchIcons';
import {ProtectedToolContent} from '../recovery/ReadingErrorBoundary';
import {PersistentToolSlot} from './PersistentTools';
import'dockview-react/dist/styles/dockview.css';
import'./dock-workspace.css';
type Props={workspace:WorkspaceDocument;renderTool:(view:ToolViewInstance)=>ReactNode;titleFor:(view:ToolViewInstance)=>string;onCommand:(command:ViewCommand)=>boolean;onFocus:(id:string)=>void;onRemove:(id:string)=>void;onFlushReady:(flush:(()=>boolean)|null)=>void;isComposing:()=>boolean};
const Context=createContext<Props|null>(null);
function DockPanel(props:IDockviewPanelProps){
 const host=useContext(Context)!;
 const visible=useSyncExternalStore(listener=>{const subscription=props.api.onDidVisibilityChange(listener);return()=>subscription.dispose();},()=>props.api.isVisible);
 const view=host.workspace.view_instances.find(v=>v.view_id===props.api.id);
 if(!view)return<div>视图已关闭。</div>;
 // Keep sessions and iframe geometry mounted, but prevent explicitly visible PDF/graph descendants
 // from painting through Dockview's inherited visibility:hidden overlay.
 return<section className="wb-dock-panel" hidden={!visible} data-dock-view={view.view_id}><header className="wb-dock-tool-header"><span title={host.titleFor(view)}>{host.titleFor(view)}</span><small>独立视图</small><button type="button" aria-label={'停靠聚焦 '+view.view_id} onClick={()=>host.onFocus(view.view_id)}>聚焦</button></header><div className="wb-dock-tool-body"><ToolVisibilityContext.Provider value={visible}><PersistentToolSlot viewId={view.view_id} visible={visible} events={{activate:()=>{if(!props.api.isActive)props.api.setActive();}}}><ProtectedToolContent key={view.view_id} surface={view.tool_type} render={()=>host.renderTool(view)}/></PersistentToolSlot></ToolVisibilityContext.Provider></div></section>;
}
function DockTab(props:IDockviewPanelHeaderProps){const host=useContext(Context)!;const view=host.workspace.view_instances.find(v=>v.view_id===props.api.id);return<span className="wb-dock-tab" data-testid={'dock-tab-'+props.api.id}><span className="wb-dock-tab-title" title={view?host.titleFor(view):props.api.title}>{view?host.titleFor(view):props.api.title}</span>{view&&<button className="wb-dock-tab-close" type="button" title="关闭窗口（资料仍保留，可撤销）" aria-label={'关闭 '+host.titleFor(view)} onPointerDown={e=>e.stopPropagation()} onMouseDown={e=>e.stopPropagation()} onClick={e=>{e.preventDefault();e.stopPropagation();host.onRemove(view.view_id);}}><WorkbenchIcon name="close" size={14}/></button>}</span>;}
const components={tool:DockPanel};
// Dockview relayouts when a core option changes. Keep this policy stable so
// ordinary PDF/draft/save renders cannot reset the proportions of a live drag.
const noTabContextMenu=()=>[];
export function DockWorkspace(props:Props){
 const latest=useRef(props);latest.current=props;const container=useRef<HTMLDivElement>(null),api=useRef<DockviewApi|null>(null),restoring=useRef(false),last=useRef(''),timer=useRef<ReturnType<typeof setTimeout>|null>(null),off=useRef<(()=>void)|null>(null);const[error,setError]=useState('');
 const key=JSON.stringify(props.workspace.dock_layout);
 function restore(instance:DockviewApi){const p=latest.current,tree=p.workspace.dock_layout as DockTree|null;if(!tree)return;restoring.current=true;try{const box=container.current?.getBoundingClientRect();instance.fromJSON(treeToDock(tree,p.workspace.view_instances,p.titleFor,{width:box?.width||1000,height:box?.height||700}),{reuseExistingPanels:true});last.current=JSON.stringify(tree);setError('');}catch(e){setError('停靠布局无法恢复；原文件保留。'+String((e as Error).message));}finally{restoring.current=false;}}
 function save(){if(!api.current||restoring.current)return true;if(latest.current.isComposing())return false;try{const p=latest.current,tree=dockToTree(api.current.toJSON(),p.workspace.dock_layout,p.workspace.view_instances),next=JSON.stringify(tree);if(next===last.current)return true;const accepted=p.onCommand({type:'SetDockLayout',dock_layout:tree});if(accepted){last.current=next;setError('');}else setError('停靠布局未保存；当前界面仍保留。');return accepted;}catch(e){setError('停靠布局未保存；原状态保留。'+String((e as Error).message));return false;}}
 function ready(event:DockviewReadyEvent){api.current=event.api;restore(event.api);const listener=event.api.onDidLayoutChange(()=>{if(restoring.current)return;if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(save,80);});off.current=()=>listener.dispose();props.onFlushReady(save);}
 useEffect(()=>{if(api.current&&key!==last.current)restore(api.current);},[key]);
 useEffect(()=>()=>{if(timer.current)clearTimeout(timer.current);off.current?.();api.current=null;latest.current.onFlushReady(null);},[]);
 return<Context.Provider value={props}><div className="wb-dock-workspace" data-testid="docked-workspace" ref={container} onDragStartCapture={event=>{if(props.isComposing()){event.preventDefault();setError('请结束当前输入法组合后再拖动标签。');}}}>
  <DockviewReact components={components} defaultTabComponent={DockTab} onReady={ready} theme={themeLight} defaultRenderer="always" disableFloatingGroups getTabContextMenuItems={noTabContextMenu} />
  {error&&<p className="wb-dock-error" role="alert">{error}</p>}
 </div></Context.Provider>;
}

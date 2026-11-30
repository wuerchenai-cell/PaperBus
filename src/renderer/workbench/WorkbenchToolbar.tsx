import type{ReactNode}from'react';
import type{AppCommandId}from'../../shared/app-command';
import type{WorkspaceDocument}from'../../shared/workspace';
type Presentation=WorkspaceDocument['presentation'];
import{WorkbenchIcon}from'./WorkbenchIcons';
import{SidebarToggle}from'./SidebarToggle';
import'./workbench-toolbar.css';
export function IconAction({label,icon,title,onClick,disabled=false,expanded}:{label:string;icon:string;title?:string;onClick:()=>void;disabled?:boolean;expanded?:boolean}){return<button type="button" className="wb-icon-action" aria-label={label} title={title??label} onClick={onClick} disabled={disabled} aria-expanded={expanded}><WorkbenchIcon name={icon}/></button>;}
export function WorkbenchToolbar({presentation,sidebarVisible,onSidebar,onCommand,onDock,switching,browserOpen,children,searchReady=true}:{searchReady?:boolean;presentation:Presentation;sidebarVisible:boolean;onSidebar:()=>void;onCommand:(id:AppCommandId)=>void;onDock:()=>void;switching:boolean;browserOpen:boolean;children:ReactNode}){
 return<div className="wb-commandbar wb-compact-toolbar" role="toolbar" aria-label="研究工具栏">
  <SidebarToggle visible={sidebarVisible} onToggle={onSidebar}/>
  <div className="wb-projection-switch" role="group" aria-label="工作区模式"><button type="button" aria-pressed={presentation==='canvas'} disabled={switching} title="自由摆放、缩放与移动所有视图" onClick={()=>onCommand('view.canvas')}><WorkbenchIcon name="grid" size={16}/>自由画布</button><button type="button" aria-pressed={presentation==='docked'} disabled={switching} title="继续上次对照布局；拖动标签调整分屏" onClick={onDock}><WorkbenchIcon name="compare" size={16}/>对照</button></div>
  <span className="wb-command-divider"/>
  <div className="wb-toolbar-group" role="group" aria-label="导入与制作"><IconAction label="Agent 制作与任务" icon="agent" title="Agent 制作与任务：制作阅读包、接收外部成果" onClick={()=>onCommand('file.agent')}/>{children}</div>
  <span className="wb-command-spacer"/>
  <nav className="wb-layout-toolbar" aria-label="工作区操作"><IconAction label="检索" icon="search" disabled={!searchReady} title={searchReady?'检索项目资料（Ctrl+Shift+F）':'工作区正在准备或有操作尚未完成，请稍后重试'} onClick={()=>onCommand('edit.projectFind')}/><IconAction label="网页" icon="web" title={browserOpen?'浏览器已展开；可在面板内收起':'展开浏览器：继续上次网页，保留登录会话'} expanded={browserOpen} onClick={()=>onCommand('tools.browser')}/>
  <details className="wb-layout-menu" data-native-overlay="true" onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();e.currentTarget.open=false;e.currentTarget.querySelector('summary')?.focus();}}}><summary className="wb-icon-action" aria-label="布局预设" title="布局预设：左右、上下或阅读写作"><WorkbenchIcon name="layout"/></summary><div role="menu" aria-label="选择工作区布局" onClick={e=>{if((e.target as Element).closest('button'))e.currentTarget.closest('details')?.removeAttribute('open');}}><button role="menuitem" disabled={switching} onClick={()=>onCommand('view.horizontal')}>左右对照</button><button role="menuitem" disabled={switching} onClick={()=>onCommand('view.vertical')}>上下对照</button><button role="menuitem" disabled={switching} onClick={()=>onCommand('view.writing')}>阅读写作</button></div></details></nav>
 </div>;
}

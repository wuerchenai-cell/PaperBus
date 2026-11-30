import{WorkbenchIcon}from'./WorkbenchIcons';
export function SidebarToggle({visible,onToggle}:{visible:boolean;onToggle:()=>void}){return<button type="button" className="wb-sidebar-toggle" aria-label={visible?'收起侧栏':'展开侧栏'} aria-expanded={visible} aria-controls="research-sidebar" title={(visible?'收起':'展开')+'资料侧栏（Ctrl+Alt+B）'} onClick={onToggle}><WorkbenchIcon name="sidebar"/></button>;}

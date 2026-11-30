import {WorkbenchIcon} from './WorkbenchIcons';
import {useState} from 'react';
import type {ToolKind} from './placement';
import './workspace-welcome.css';

interface PaletteTool {id:ToolKind;title:string;description:string;color:string}
const readingTools=new Set<ToolKind>(['pdf','note','web','compare','symbol','proposal']);
export function WorkbenchToolPalette({tools,onActivate}:{tools:readonly PaletteTool[];onActivate:(kind:ToolKind)=>void}){
 const [expanded,setExpanded]=useState(false);
 const primary=tools.filter(tool=>readingTools.has(tool.id)),extra=tools.filter(tool=>!readingTools.has(tool.id));
 const button=(tool:PaletteTool)=><button className="wb-tool" type="button" key={tool.id} draggable
  onDragStart={event=>{event.dataTransfer.setData('application/x-paperbus-tool',tool.id);event.dataTransfer.effectAllowed='copy';}}
  onClick={()=>onActivate(tool.id)}
  title={tool.id==='web'?'浏览器：点击或拖动，在侧面打开；再次使用会恢复已有页面。':`${tool.title}：${tool.description}。拖入画布或点击添加。`} data-tool-kind={tool.id}>
  <span className={'wb-palette-icon wb-icon-'+tool.color}><WorkbenchIcon name={tool.id} size={23}/></span><strong>{tool.title}</strong>
  <small>{tool.id==='web'?'在侧面打开':tool.id==='compare'?'来源摘录对照':'拖动或点击添加'}</small>
 </button>;
 return <><div className="wb-tool-grid" role="group" aria-label="阅读常用工具">{primary.map(button)}</div>
  {extra.length>0&&<details className="wb-extra-tools" onToggle={event=>setExpanded(event.currentTarget.open)}><summary><strong>更多研究工具</strong><small>{extra.map(tool=>tool.title).join(' · ')}</small></summary>
   <div className="wb-tool-grid" role="group" aria-label="更多研究工具" hidden={!expanded}>{extra.map(button)}</div>
  </details>}
 </>;
}

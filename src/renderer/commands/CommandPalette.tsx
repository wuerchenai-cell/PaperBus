import{useEffect,useId,useMemo,useRef,useState}from'react';import type{AppCommandId}from'../../shared/app-command';import'./command-palette.css';
export const COMMAND_LABELS:Record<AppCommandId,string>={
 'file.new':'新建研究项目…','file.open':'打开研究项目…','file.import':'导入原始资料…','file.package':'导入论文成果包…','file.agent':'准备外部Agent任务…','file.save':'保存当前编辑与现场','file.export':'导出当前成果…','file.backup':'备份研究包…','file.restore':'从研究包恢复…','file.rename':'修改项目显示名…',
 'view.close':'关闭当前视图','view.sidebar':'收起或展开侧栏','view.canvas':'自由画布','view.horizontal':'左右对照','view.vertical':'上下对照','view.writing':'阅读与写作','view.focus':'聚焦当前视图','view.return':'返回工作区','view.all':'显示全部视图',
 'edit.undo':'撤销画布操作','edit.redo':'重做画布操作','edit.find':'当前内容中查找…','edit.projectFind':'检索项目资料…',
 'tools.browser':'浏览器','tools.note':'独立笔记','tools.compare':'文献比较','tools.symbol':'符号与复习','tools.chart':'图表取数','tools.tensor':'张量核对','tools.compute':'受控计算','tools.experiment':'实验包',
 'help.commands':'查找可用命令…','help.start':'开始使用','help.shortcuts':'画布快捷键设置…','help.agent':'Agent制作说明与模板…','help.feedback':'记录问题与反馈','help.about':'关于 PaperBus'
};
export function commandPaletteKey(e:{key:string;ctrlKey?:boolean;metaKey?:boolean;altKey?:boolean;shiftKey?:boolean;isComposing?:boolean;keyCode?:number;defaultPrevented?:boolean}):'palette'|'help'|null{
 if(e.isComposing||e.keyCode===229||e.defaultPrevented||e.altKey)return null;
 if((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key.toLowerCase()==='p')return'palette';
 return e.key==='F1'&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey?'help':null;
}
export function CommandPalette({commands,onChoose,onClose}:{commands:readonly AppCommandId[];onChoose:(id:AppCommandId)=>void;onClose:()=>void}){
 const[query,setQuery]=useState(''),[index,setIndex]=useState(0),root=useRef<HTMLElement>(null),search=useRef<HTMLInputElement>(null),hint=useId();
 const filtered=useMemo(()=>{const q=query.normalize('NFKC').trim().toLocaleLowerCase();return commands.filter(id=>COMMAND_LABELS[id]&&(!q||(COMMAND_LABELS[id]+' '+id).toLocaleLowerCase().includes(q)));},[commands,query]),selected=Math.min(index,Math.max(0,filtered.length-1));
 useEffect(()=>{const prior=document.activeElement;search.current?.focus();return()=>{if(prior instanceof HTMLElement&&prior.isConnected)prior.focus({preventScroll:true});};},[]);
 useEffect(()=>{root.current?.querySelector<HTMLElement>('[data-current="true"]')?.scrollIntoView?.({block:'nearest'});},[selected,query]);
 return<div className="pb-agent-backdrop" onPointerDown={event=>{if(event.target===event.currentTarget)onClose();}}><section ref={root} role="dialog" aria-modal="true" aria-label="查找可用命令" className="pb-agent-dialog pb-command-palette" onKeyDown={event=>{
  if(event.nativeEvent.isComposing||event.keyCode===229)return;
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();onClose();}
  if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();event.stopPropagation();setIndex(filtered.length?(selected+(event.key==='ArrowDown'?1:-1)+filtered.length)%filtered.length:0);search.current?.focus();}
  if(event.key==='Enter'&&event.target===search.current){event.preventDefault();event.stopPropagation();const id=filtered[selected];if(id)onChoose(id);}
  if(event.key==='Tab'){const nodes=Array.from(root.current?.querySelectorAll<HTMLElement>('input,button:not(:disabled)')??[]);if(event.shiftKey&&document.activeElement===nodes[0]){event.preventDefault();nodes.at(-1)?.focus();}else if(!event.shiftKey&&document.activeElement===nodes.at(-1)){event.preventDefault();nodes[0]?.focus();}}
 }}><header><h2>查找可用命令</h2><button type="button" onClick={onClose}>关闭</button></header><input ref={search} type="search" aria-label="查找可用命令" aria-describedby={hint} placeholder="输入动作，例如导入、浏览器、对照…" value={query} onChange={e=>{setQuery(e.target.value);setIndex(0);}}/><p id={hint}>只列当前可用动作；↑↓选择，Enter执行，Esc返回。执行时仍会核对项目、目标和保存状态。</p><ul className="pb-command-results">{filtered.map((id,i)=><li key={id}><button type="button" data-current={i===selected} aria-current={i===selected?'true':undefined} onClick={()=>onChoose(id)}>{COMMAND_LABELS[id]}</button></li>)}</ul>{!filtered.length&&<p role="status">没有匹配的可用命令。清空关键词，或先选择视图并确认当前保存状态。</p>}</section></div>;
}

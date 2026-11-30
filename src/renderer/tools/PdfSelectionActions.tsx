import React,{useEffect,useState} from 'react';
import type {PdfEvidenceSelection} from './PdfTool';
import {figureReference} from '../reading/figure-reference';
export interface SelectionNoteTarget{viewId:string;label:string}
export interface PdfSelectionActionsProps{
 selection:PdfEvidenceSelection;
 position:{left:number;top:number}|null;
 busy:boolean;
 targets:SelectionNoteTarget[];
 onAnnotate?:(selection:PdfEvidenceSelection)=>boolean;
 onCapture?:(selection:PdfEvidenceSelection)=>boolean|void|Promise<boolean|void>;
 onInsert?:(selection:PdfEvidenceSelection,target:string|null)=>Promise<{ok:boolean;message:string}>;
 onHelp?:()=>void;
 onReferences?:(selection:PdfEvidenceSelection)=>Promise<void>;
 onClose:()=>void;
 onNotice:(message:string)=>void;
 run:(action:()=>Promise<void>)=>Promise<boolean>;
}
/** Local actions only. No clipboard reads, automatic sends or replacement of the stored anchor. */
export function PdfSelectionActions({selection,position,busy,targets,onAnnotate,onCapture,onInsert,onHelp,onReferences,onClose,onNotice,run}:PdfSelectionActionsProps){
 const [choosing,setChoosing]=useState(false),[target,setTarget]=useState('');
 const identity=JSON.stringify(selection.anchor);
 useEffect(()=>{setChoosing(false);setTarget('');},[identity]);
 const chosen=targets.some(item=>item.viewId===target)?target:targets.length===1?targets[0].viewId:'';
 function act(action:()=>Promise<void>){void run(async()=>{try{await action();}catch(error){onNotice(error instanceof Error?error.message:'操作未确认，原选区保留，请重试。');}});}
 return <div className="pdf-selection-actions nodrag nopan nowheel" data-native-overlay="true" hidden={!position}
  style={position?{left:position.left,top:`max(8px, min(${position.top}px, calc(100% - ${choosing?248:48}px)))`}:undefined} onPointerDown={event=>event.stopPropagation()} onMouseDown={event=>{if(!(event.target instanceof HTMLSelectElement))event.preventDefault();}} onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();onClose();}}}>
  <div role="toolbar" aria-label="选区操作" className="pdf-selection-buttons">
   <button type="button" aria-label="复制选中文字" title="复制选中文字" disabled={busy||!selection.anchor.quote} onClick={()=>act(async()=>{try{if(!navigator.clipboard?.writeText)throw Error();await navigator.clipboard.writeText(selection.anchor.quote!);onNotice('已复制选中文字。');}catch{onNotice('复制未确认：剪贴板不可用或权限被拒绝。选区保留，可用系统复制快捷键重试。');}})}>复制</button>
   <button type="button" aria-label="保存摘录" disabled={busy||!onCapture} onClick={()=>act(async()=>{const accepted=await onCapture?.(selection);onNotice(accepted===false?'摘录未保存：服务拒绝或存储失败；选区保留，可重试。':accepted===true?'摘录已保存，可从摘录侧栏回到原文。':'摘录已提交，请查看保存状态。');})}>摘录</button>
   {onAnnotate&&<button type="button" disabled={busy} onClick={()=>{if(onAnnotate(selection))onClose();else onNotice('请先处理当前批注草稿或保存回执，再建立另一条批注。');}}>批注…</button>}
   <button type="button" aria-label="放入笔记" disabled={busy||!onInsert} aria-expanded={choosing} onClick={()=>setChoosing(value=>!value)}>放入笔记</button>
   {onHelp&&<button type="button" disabled={busy} onClick={onHelp} title="查本篇释义、图表位置或准备带出处的问题">{selection.captureContext?.kind==='text'&&figureReference(selection.anchor.quote??'')?'查图表 / 提问':'释义 / 提问'}</button>}
   {onReferences&&<button type="button" aria-label="查看引用位置" disabled={busy} onClick={()=>act(()=>onReferences(selection))}>引用位置</button>}
   <button type="button" className="pdf-selection-dismiss" aria-label="收起选区操作" title="收起操作，保留选区" onClick={onClose}>×</button>
  </div>
  {choosing&&<div className="pdf-selection-destination">
   {targets.length>0?<><label>放到哪个笔记视图？<select aria-label="目标笔记视图" disabled={busy} value={chosen} onChange={event=>setTarget(event.target.value)}><option value="">请选择…</option>{targets.map(item=><option key={item.viewId} value={item.viewId}>{item.label}</option>)}</select></label>
   <button type="button" disabled={busy||!chosen} onClick={()=>act(async()=>{const result=await onInsert!(selection,chosen);onNotice(result.message);if(result.ok)setChoosing(false);})}>插入所选笔记</button></>:<p>还没有打开笔记，可以直接新建并保存这段原文与出处。</p>}
   <button type="button" disabled={busy} onClick={()=>act(async()=>{const result=await onInsert!(selection,null);onNotice(result.message);if(result.ok)setChoosing(false);})}>新建来源笔记</button>
  </div>}
  {busy&&<span role="status" className="pdf-selection-working">正在处理，请稍候…</span>}
 </div>;
}

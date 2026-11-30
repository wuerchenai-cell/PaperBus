import React,{useEffect,useState} from 'react';
import type {Editor} from '@tiptap/core';
import {insertNoteFormula,selectedNoteFormula,updateNoteFormula} from './note-formula';
import './formula-controls.css';
export function FormulaControls({editor,disabled=false,composing=false,onNotice,children}:{editor:Editor|null;disabled?:boolean;composing?:boolean;onNotice:(message:string)=>void;children?:React.ReactNode}){
 const[,refresh]=useState(0);
 useEffect(()=>{if(!editor)return;const changed=()=>refresh(n=>n+1);editor.on('transaction',changed);return()=>{editor.off('transaction',changed);};},[editor]);
 const selected=editor?selectedNoteFormula(editor):null,blocked=disabled||!editor?.isEditable;
 function insert(display:'inline'|'block'){if(!editor||blocked||composing)return;if(!insertNoteFormula(editor,display))onNotice('公式未插入，请结束输入法组合或检查所选文字长度；原文保留。');}
 return <section className="note-formula-controls" aria-label="公式编辑">
  <div className="note-formula-buttons"><button type="button" disabled={blocked||composing} aria-label="插入行内公式" title="插入行内公式（Ctrl+Shift+M）" onMouseDown={event=>event.preventDefault()} onClick={()=>insert('inline')}>ƒ 行内公式</button>
  <button type="button" disabled={blocked||composing} aria-label="插入行间公式" title="插入独占一行的公式" onMouseDown={event=>event.preventDefault()} onClick={()=>insert('block')}>∑ 行间公式</button>{children}</div>
  {selected&&<label className="note-formula-input">{selected.node.type.name==='blockMath'?'行间公式':'行内公式'}<textarea aria-label="公式 TeX" rows={2} spellCheck={false} maxLength={20000} disabled={blocked} value={String(selected.node.attrs.latex??'')}
   onKeyDown={event=>{if(!editor||event.nativeEvent.isComposing||!(event.ctrlKey||event.metaKey)||event.altKey)return;const key=event.key.toLowerCase();if(key==='z'||key==='y'){event.preventDefault();event.stopPropagation();if(key==='y'||event.shiftKey)editor.commands.redo();else editor.commands.undo();}}}
   onChange={event=>{if(editor&&!updateNoteFormula(editor,event.target.value))onNotice('公式修改未确认，原正文保留，请重新选择公式。');}}/>
   <small>修改即时进入本笔记草稿；点击正文继续写作，点击公式可再次修改。</small></label>}
 </section>;
}

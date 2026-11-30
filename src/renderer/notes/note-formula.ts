import type {Editor} from '@tiptap/core';
import {NodeSelection} from '@tiptap/pm/state';

/** Edits use normal ProseMirror transactions: undo, draft journal and CAS stay authoritative. */
export function insertNoteFormula(editor:Editor,display:'inline'|'block'):boolean{
 if(!editor.isEditable||editor.view.composing)return false;
 const {from,to}=editor.state.selection,selected=editor.state.doc.textBetween(from,to,' ').trim();
 if(selected.length>20000)return false;
 const type=editor.schema.nodes[display==='inline'?'inlineMath':'blockMath'];if(!type)return false;
 editor.view.focus();
 const tr=editor.state.tr.replaceSelectionWith(type.create({latex:selected||'x'}));
 // Block insertion may split a paragraph. Choose the newly inserted matching
 // atom nearest the mapped insertion point, never a stale position from props.
 let nearest=-1,distance=Infinity;tr.doc.descendants((node,pos)=>{if(node.type===type&&node.attrs.latex===(selected||'x')){const d=Math.abs(pos-tr.selection.from);if(d<distance){nearest=pos;distance=d;}}});
 if(nearest<0)return false;tr.setSelection(NodeSelection.create(tr.doc,nearest));editor.view.dispatch(tr.scrollIntoView());return true;
}
export function selectedNoteFormula(editor:Editor){
 const selection=editor.state.selection;if(!(selection instanceof NodeSelection)||!['inlineMath','blockMath'].includes(selection.node.type.name))return null;
 return{position:selection.from,node:selection.node};
}
export function updateNoteFormula(editor:Editor,latex:string):boolean{
 const selected=selectedNoteFormula(editor);if(!selected||!editor.isEditable||latex.length>20000)return false;
 const tr=editor.state.tr.setNodeMarkup(selected.position,selected.node.type,{...selected.node.attrs,latex});
 tr.setSelection(NodeSelection.create(tr.doc,selected.position));editor.view.dispatch(tr);return true;
}

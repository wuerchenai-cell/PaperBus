import {NoteConnectionNavigation} from './NoteConnectionNavigation';
import {Extension,type Extensions} from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Mathematics from '@tiptap/extension-mathematics';
import {Plugin,NodeSelection,Selection} from '@tiptap/pm/state';
import {assertNoteEditorSchema,parseNoteFormulaPaste,FORMULA_METADATA_KEYS} from '../../domain/notes/node-registry';
import {AssetImage} from './AssetImage';
import {AiCandidateBlock} from './AiCandidateBlock';
import {EvidenceReference} from './EvidenceReference';
import {insertNoteFormula} from './note-formula';
import 'katex/dist/katex.min.css';

/** Both note surfaces share the same extensions and startup gate. No content
 * conversion or fallback can silently remove a required schema capability. */
export function createNoteExtensions(onOpenEvidence:(id:string)=>void,onImageFiles?:(files:File[])=>boolean,onOpenNote?:(id:string)=>void):Extensions{
 const gate=Extension.create({name:'paperbusNoteCapabilities',onBeforeCreate(){assertNoteEditorSchema(this.editor.schema)},addKeyboardShortcuts(){return{'Mod-Shift-m':()=>insertNoteFormula(this.editor,'inline')};},addProseMirrorPlugins(){
  const editor=this.editor;
  return[new Plugin({props:{handleDOMEvents:{click(view,event){
   const target=event.target instanceof Element?event.target.closest('.tiptap-mathematics-render'):null;
   if(!target||!view.dom.contains(target)||!editor.isEditable||view.composing)return false;
   const mapped=view.posAtDOM(target,0),position=[mapped,mapped-1].find(pos=>pos>=0&&['inlineMath','blockMath'].includes(view.state.doc.nodeAt(pos)?.type.name??''));
   if(position===undefined)return false;event.preventDefault();view.focus();view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc,position)));return true;
  },drop(view,event){
   if(!editor.isEditable||view.composing)return false;const files=Array.from(event.dataTransfer?.files??[]);
   if(!onImageFiles||!files.some(file=>/^image\/(png|jpeg)$/.test(file.type)||/\.(png|jpe?g)$/i.test(file.name)))return false;
   try{const at=view.posAtCoords({left:event.clientX,top:event.clientY});if(at){view.focus();view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(at.pos))));}}catch{/* A missing layout position keeps the current caret; never guesses another view. */}
   if(!onImageFiles(files))return false;event.preventDefault();event.stopPropagation();return true;
  }},handlePaste(view,event){
   if(!editor.isEditable||view.composing)return false;
   const files=Array.from(event.clipboardData?.files??[]);if(files.length&&onImageFiles?.(files)){event.preventDefault();event.stopPropagation();return true;}
   const parsed=parseNoteFormulaPaste(event.clipboardData?.getData('text/plain')??'');
   if(!parsed)return false;
   const node=editor.schema.nodes[parsed.display==='block'?'blockMath':'inlineMath'].create({latex:parsed.latex});
   view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());event.preventDefault();return true;
  }}})];
 }});
 return[
  Extension.create({name:'paperbusFormulaOrigin',addGlobalAttributes(){return[{types:['inlineMath','blockMath'],attributes:Object.fromEntries(FORMULA_METADATA_KEYS.map(key=>[key,{default:null,parseHTML:(element:HTMLElement)=>element.getAttribute('data-pb-formula-'+key),renderHTML:(attrs:Record<string,unknown>)=>attrs[key]?{['data-pb-formula-'+key]:String(attrs[key])}:{}}]))}];}}),
  NoteConnectionNavigation.configure({onOpen:onOpenNote??(()=>{})}),
  StarterKit.configure({horizontalRule:false,link:{protocols:['paperbus-note'],shouldAutoLink:url=>!url.toLowerCase().startsWith('paperbus-note:')}}),
  EvidenceReference.configure({onOpen:onOpenEvidence}),
  AssetImage,
  AiCandidateBlock,
  Mathematics.configure({katexOptions:{throwOnError:false,trust:false,strict:'warn'}}),
  gate,
 ];
}

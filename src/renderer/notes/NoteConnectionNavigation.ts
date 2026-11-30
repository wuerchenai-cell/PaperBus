import {Extension} from '@tiptap/core';import {Plugin} from '@tiptap/pm/state';
import {noteLinkTarget} from '../../domain/notes/note-cross-links';
export const NoteConnectionNavigation=Extension.create<{onOpen:(id:string)=>void}>({
 name:'paperbusNoteConnectionNavigation',priority:1100,
 addOptions(){return{onOpen:()=>{}};},
 addProseMirrorPlugins(){
  const onOpen=this.options.onOpen;
  const anchor=(event:Event)=>event.target instanceof Element?event.target.closest('a[href]'):null;
  const internal=(node:Element|null)=>Boolean(node?.getAttribute('href')?.toLowerCase().startsWith('paperbus-note:'));
  function activate(view:any,event:Event){const link=anchor(event);if(!internal(link)||!view.dom.contains(link))return false;event.preventDefault();event.stopPropagation();const id=noteLinkTarget(link?.getAttribute('href'));if(id&&!view.composing)onOpen(id);return true;}
  return[new Plugin({props:{handleDOMEvents:{
   // Prevent ProseMirror's mouseup click dispatch reaching Link's window.open
   // before the subsequent DOM click. Other URL links retain their behavior.
   mousedown(view,event){const link=anchor(event);if(!internal(link)||!view.dom.contains(link))return false;event.preventDefault();return true;},
   click:(view,event)=>activate(view,event),
   keydown(view,event){if(event.defaultPrevented||event.isComposing||event.keyCode===229)return false;return event.key==='Enter'||event.key===' '?activate(view,event):false;},
  }}})];
 },
});

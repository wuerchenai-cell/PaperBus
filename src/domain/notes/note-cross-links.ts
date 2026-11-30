import {isValidEntityId} from '../../shared/domain';
import type {AstNode} from './NoteService';

const PREFIX='paperbus-note:';
export function noteLinkTarget(href:unknown):string|null{
 if(typeof href!=='string'||!href.startsWith(PREFIX))return null;
 const id=href.slice(PREFIX.length);
 return isValidEntityId(id)&&!/[\s/?#%:@\\]/.test(id)?id:null;
}
export function makeNoteLink(noteId:string,label:string):AstNode{
 if(noteLinkTarget(PREFIX+noteId)!==noteId||typeof label!=='string'||label.length>500)throw Error('NOTE_LINK_INVALID');
 return{node_type:'link',href:PREFIX+noteId,children:[{node_type:'text',text:label.trim()||noteId}]};
}
function visit(body:unknown,accept:(node:Record<string,any>)=>void){
 const root=(body as {root?:unknown}|null)?.root;
 function walk(raw:unknown,depth:number){
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||depth>64)return;
  const node=raw as Record<string,any>;accept(node);
  if(Array.isArray(node.children))for(const child of node.children)walk(child,depth+1);
 }walk(root,0);
}
export function noteLinkTargets(body:unknown):string[]{
 const ids=new Set<string>();visit(body,node=>{if(node.node_type==='link'){const id=noteLinkTarget(node.href);if(id)ids.add(id);}});return [...ids];
}
type NoteLike=Record<string,any>;
/** Read-only projection of the single canonical body. No reverse-link file or
 * mutable relation store can drift away from the note's actual saved links. */
export function noteLinkRelations(notes:readonly NoteLike[]):Array<{from:string;to:string}>{
 return notes.filter(note=>note.entity_type==='note'&&note.lifecycle==='active')
  .flatMap(note=>noteLinkTargets(note.body).map(to=>({from:note.id,to})))
  .sort((a,b)=>a.from.localeCompare(b.from)||a.to.localeCompare(b.to));
}
export function assertNoteLinkTargets(rows:readonly NoteLike[],all:Record<string,NoteLike>):void{
 for(const row of rows){if(row.entity_type!=='note')continue;
  visit(row.body,node=>{
   if(node.node_type!=='link'||typeof node.href!=='string'||!node.href.toLowerCase().startsWith(PREFIX))return;
   const id=noteLinkTarget(node.href),target=id?all[id]:null;
   if(!id||target?.entity_type!=='note')throw Object.assign(Error('NOTE_LINK_TARGET'),{code:'NOTE_LINK_TARGET'});
  });
 }
}

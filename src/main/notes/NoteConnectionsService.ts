import {NoteConnectionsRequestSchema,OpenNoteConnectionSchema,type NoteConnectionsResult,type NoteConnectionItem} from '../../shared/note-connections-api';
import {noteLinkRelations} from '../../domain/notes/note-cross-links';
import type {VaultStore,Entity} from '../store/VaultStore';
import {assertJson} from '../../shared/workspace';

const normalize=(text:string)=>text.normalize('NFKC').toLocaleLowerCase();
function candidate(node:any,depth=0):boolean{return Boolean(node&&typeof node==='object'&&depth<=64&&(node.attributes?.source_kind==='ai_candidate'||Array.isArray(node.children)&&node.children.some((n:any)=>candidate(n,depth+1))));}
function item(note:Entity):NoteConnectionItem{return{id:note.id,title:note.title,revision:note.revision,state:note.lifecycle==='deleted'?'recycled':'active',candidateContent:candidate(note.body?.root)};}
/** No bodies cross this relation port, including to independent note windows. */
export class NoteConnectionsService{
 constructor(private vault:VaultStore){}
 async list(raw:unknown):Promise<NoteConnectionsResult>{
  try{
   assertJson(raw);const r=NoteConnectionsRequestSchema.parse(raw),s=await this.vault.readSnapshot(),own=s.entities[r.noteId];
   if(own?.entity_type!=='note'||own.lifecycle!=='active')throw Error('NOTE_CONNECTION_SOURCE_UNAVAILABLE');
   const notes=Object.values(s.entities).filter(n=>n.entity_type==='note'),relations=noteLinkRelations(notes);
   const related=new Set(relations.filter(e=>r.direction==='incoming'?e.to===r.noteId:e.from===r.noteId).map(e=>r.direction==='incoming'?e.from:e.to));
   const query=normalize(r.query.trim()),rows=notes.filter(n=>(r.direction==='targets'?n.id!==r.noteId&&n.lifecycle==='active':related.has(n.id))&&(!query||normalize(n.title+' '+n.id).includes(query)))
    .sort((a,b)=>String(a.title).localeCompare(String(b.title))||a.id.localeCompare(b.id));
   return{status:'ready',noteId:r.noteId,noteRevision:own.revision,storeRevision:s.revision,direction:r.direction,items:rows.slice(r.offset,r.offset+r.limit).map(item),total:rows.length,offset:r.offset,limit:r.limit,hasMore:r.offset+r.limit<rows.length,readOnly:s.recovered};
  }catch(error){return{status:'error',code:(error as Error).message==='NOTE_CONNECTION_SOURCE_UNAVAILABLE'?'NOTE_CONNECTION_SOURCE_UNAVAILABLE':'NOTE_CONNECTION_READ_FAILED',message:'笔记关联尚未读取，请保留当前笔记并重试；不会用空列表覆盖连接。'};}
 }
 async resolve(raw:unknown):Promise<{status:'ready';noteId:string}|{status:'error';code:string;message:string}>{
  try{
   assertJson(raw);const r=OpenNoteConnectionSchema.parse(raw),s=await this.vault.readSnapshot(),own=s.entities[r.noteId],target=s.entities[r.targetId];
   if(own?.entity_type!=='note'||own.lifecycle!=='active')throw Error('NOTE_CONNECTION_SOURCE_UNAVAILABLE');
   if(target?.entity_type!=='note'||target.lifecycle!=='active')return{status:'error',code:'NOTE_CONNECTION_TARGET_UNAVAILABLE',message:'这篇关联笔记已回收或暂不可用。连接仍保留，请在回收站核对；不会自动还原或打开另一篇。'};
   const linked=noteLinkRelations(Object.values(s.entities)).some(e=>e.from===r.noteId&&e.to===r.targetId||e.from===r.targetId&&e.to===r.noteId);
   if(!linked)return{status:'error',code:'NOTE_CONNECTION_NOT_SAVED',message:'这条连接还没有保存或已被移除。请先保存当前笔记，再刷新关联列表。'};
   return{status:'ready',noteId:r.targetId};
  }catch{return{status:'error',code:'NOTE_CONNECTION_OPEN_FAILED',message:'关联笔记打开未确认，当前笔记与草稿保持。请核对来源后重试。'};}
 }
}

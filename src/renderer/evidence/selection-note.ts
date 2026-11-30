import {SourceAnchorSchema,type EvidenceRecord} from '../../shared/evidence-api';
import type {EvidenceAnchor,VersionedBody} from '../../shared/domain';
import type {EvidenceSession} from './EvidenceSession';
import {noteImageAttributes,type NoteImageAsset} from '../../shared/note-image-api';

/** Inspection never turns an arbitrary selection into another stored excerpt. */
export async function findSelectionEvidence(session:EvidenceSession,raw:EvidenceAnchor):Promise<EvidenceRecord|null>{
 const anchor=SourceAnchorSchema.parse(raw),key=JSON.stringify({...anchor,rectangles:[]});await session.start();
 return session.getSnapshot().items.find(item=>{const stored=SourceAnchorSchema.parse(item.anchor);return JSON.stringify({...stored,rectangles:[]})===key&&stored.rectangles.length===anchor.rectangles.length&&stored.rectangles.every((rect,i)=>rect.every((n,j)=>Math.abs(n-anchor.rectangles[i][j])<=1e-7));})??null;
}

/** A selection is not an excerpt until the main process acknowledges its anchor. */
export async function saveSelectionEvidence(session:EvidenceSession,raw:EvidenceAnchor):Promise<EvidenceRecord>{
 const anchor=SourceAnchorSchema.parse(raw),key=JSON.stringify(anchor);
 await session.start();
 const find=()=>session.getSnapshot().items.find(item=>JSON.stringify(SourceAnchorSchema.parse(item.anchor))===key);
 const existing=find();if(existing)return existing;
 const pending=()=>session.getSnapshot().pending.some(item=>JSON.stringify(SourceAnchorSchema.parse(item.anchor))===key);
 if(!pending()&&!session.capture(anchor))throw Error('选区尚未保存，请保留原文后重试。');
 // This is an explicit user retry, retaining the original queued idempotency key.
 if(['error','conflict'].includes(session.getSnapshot().status))await session.retry();else await session.flush();
 const saved=find();if(!saved)throw Error('摘录保存回执不匹配，选区保留，未修改笔记。');return saved;
}
export interface SelectionNoteHost{
 available(viewId:string):boolean;
 insert(viewId:string,source:{id:string;quote:string;label:string;image?:NoteImageAsset}):{ok:true}|{ok:false;message:string};
 create(title:string,paperVersionId:string,body:VersionedBody):Promise<{id:string}|null>;
}
export type SelectionNoteResult={status:'inserted';message:string}|{status:'created';message:string;noteId:string}|{status:'error';message:string};
export async function placeSelectionInNote(session:EvidenceSession,anchor:EvidenceAnchor,fileName:string,target:string|null,host:SelectionNoteHost,image?:NoteImageAsset):Promise<SelectionNoteResult>{
 const imageAttrs=image?noteImageAttributes(image):null;
 if(target&&!host.available(target))return{status:'error',message:'目标笔记视图已关闭，请重新选择。'};
 const entry=await saveSelectionEvidence(session,anchor),label=`${fileName||'原件'} · 第${entry.anchor.page_index+1}页`.slice(0,500);
 if(target){
  if(!host.available(target))return{status:'error',message:'等待期间目标笔记已关闭；摘录已保留，请重新选择。'};
  const result=host.insert(target,{id:entry.id,quote:entry.anchor.quote??'',label,...(image?{image}:{})});
  return result.ok?{status:'inserted',message:'已放入目标笔记草稿，来源可点击回跳。正文提交状态请看笔记。'}:{status:'error',message:result.message};
 }
 const attrs=imageAttrs;
 const body:VersionedBody={ast_format:'paperbus_ast_v1',ast_revision:1,root:{node_type:'doc',children:[{node_type:'paragraph',children:[...(entry.anchor.quote?[{node_type:'text',text:entry.anchor.quote}]:[]),...(attrs?[{node_type:'image',asset_id:attrs.asset_id,asset_sha256:attrs.asset_sha256,attributes:{width:attrs.width,height:attrs.height,media_type:attrs.media_type}}]:[]),{node_type:'evidence_ref',evidence_id:entry.id,text:label}]}]}};
 const note=await host.create(`摘录 · ${fileName||'文献'}`.slice(0,200),entry.anchor.paper_version_id,body);
 return note?{status:'created',noteId:note.id,message:'已新建带来源的笔记，正文已保存。'}:{status:'error',message:'新笔记未创建；原文和已保存摘录保留，请重试。'};
}

import type {Editor} from '@tiptap/core';import type {ManualAnswerRecord} from '../../shared/manual-answer-api';import {candidateBlock} from '../../domain/notes/candidate-origin';import {bodyToProseMirror} from '../../domain/notes/NoteService';
import {closeHistory} from '@tiptap/pm/history';
export class CandidateTargets{
 private targets=new Map<string,{editor:Editor;blocked:()=>boolean;owner:symbol;enterEditMode?:()=>boolean}>();
 register(viewId:string,editor:Editor,blocked:()=>boolean,enterEditMode?:()=>boolean){const owner=Symbol(viewId);this.targets.set(viewId,{editor,blocked,owner,enterEditMode});return()=>{if(this.targets.get(viewId)?.owner===owner)this.targets.delete(viewId);};}
 prepare(viewId:string){const target=this.targets.get(viewId);return Boolean(target&&!target.blocked()&&!target.editor.isDestroyed&&(target.enterEditMode?.()??true));}
 ready(viewId:string){const target=this.targets.get(viewId);return Boolean(target&&!target.editor.isDestroyed&&target.editor.isEditable&&!target.editor.view.dom.closest('[hidden]'));}
 has(viewId:string){return Boolean(this.targets.get(viewId)&&!this.targets.get(viewId)!.editor.isDestroyed);}
 insert(viewId:string,input:{noteId:string;record:ManualAnswerRecord;placementId:string}):{ok:true;alreadyPresent:boolean}|{ok:false;message:string}{
  const target=this.targets.get(viewId);if(!target||target.editor.isDestroyed)return{ok:false,message:'目标笔记视图尚未就绪或已关闭，请重新打开后重试。'};
  if(target.blocked()||target.editor.view.composing||!target.editor.isEditable)return{ok:false,message:'请结束目标笔记的组词、保存或只读预览，切换到编辑正文后重试。'};
  const block=candidateBlock(input),converted=bodyToProseMirror({ast_format:'paperbus_ast_v1',ast_revision:1,root:{node_type:'doc',children:[block]}}),json=converted.value.content?.[0];if(converted.losses.length||!json)return{ok:false,message:'候选格式或来源不完整，未插入。'};
  let known:any;target.editor.state.doc.descendants(node=>{if(node.type.name==='aiCandidate'&&(node.attrs.placement_id===input.placementId||node.attrs.source_note_id===input.noteId&&node.attrs.answer_sha256===input.record.raw_sha256))known=node;});
  if(known)return known.attrs.source_note_id===input.noteId&&known.attrs.answer_sha256===input.record.raw_sha256?{ok:true,alreadyPresent:true}:{ok:false,message:'放置身份已被不同来源占用，未覆盖已有内容。'};
  target.editor.view.focus();const node=target.editor.schema.nodeFromJSON(json),tr=closeHistory(target.editor.state.tr).insert(target.editor.state.doc.content.size,node);target.editor.view.dispatch(tr.scrollIntoView());target.editor.view.dispatch(closeHistory(target.editor.state.tr));return{ok:true,alreadyPresent:false};
 }
}

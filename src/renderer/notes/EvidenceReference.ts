import {Node,mergeAttributes,type Editor} from '@tiptap/core';
import {Plugin} from '@tiptap/pm/state';
import {isValidEntityId} from '../../shared/domain';
import {noteImageAttributes,validNoteImageAsset,type NoteImageAsset} from '../../shared/note-image-api';

/** Only the evidence identity belongs in the note. The anchor remains in evidence storage. */
export const EvidenceReference=Node.create<{onOpen:(id:string)=>void}>({
 name:'evidenceRef',group:'inline',inline:true,atom:true,selectable:true,
 addOptions(){return{onOpen:()=>undefined};},
 addAttributes(){return{evidence_id:{default:''},label:{default:'来源'}};},
 parseHTML(){return[{tag:'button[data-evidence-id]',getAttrs:element=>({evidence_id:element.getAttribute('data-evidence-id'),label:element.textContent??'来源'})}];},
 renderHTML({node}){return['button',mergeAttributes({type:'button',class:'note-evidence-ref',contenteditable:'false','data-evidence-id':node.attrs.evidence_id,'aria-label':'查看来源：'+node.attrs.label}),String(node.attrs.label)];},
 addProseMirrorPlugins(){const open=this.options.onOpen;function activate(event:Event){const target=event.target instanceof Element?event.target.closest('button[data-evidence-id]'):null;if(!target)return false;const id=target.getAttribute('data-evidence-id');if(!id||!isValidEntityId(id))return false;event.preventDefault();open(id);return true;}
  return[new Plugin({props:{handleDOMEvents:{click:(_view,event)=>activate(event),keydown:(_view,event)=>(event.key==='Enter'||event.key===' ')?activate(event):false}}})];}
});

export type CitationResult={ok:true}|{ok:false;message:string};
export class CitationTargets{
 private readonly targets=new Map<string,{editor:Editor;blocked:()=>boolean;owner:symbol}>();
 register(id:string,editor:Editor,blocked:()=>boolean){const owner=Symbol(id);this.targets.set(id,{editor,blocked,owner});return()=>{if(this.targets.get(id)?.owner===owner)this.targets.delete(id);};}
 insert(viewId:string,source:{id:string;label:string;quote:string;image?:NoteImageAsset}):CitationResult{
  const target=this.targets.get(viewId);
  if(!target||target.editor.isDestroyed)return{ok:false,message:'这个笔记视图已关闭或尚未就绪，请重新选择。'};
  if(!isValidEntityId(source.id)||typeof source.label!=='string'||source.label.length>500||typeof source.quote!=='string'||source.quote.length>20000)return{ok:false,message:'来源引用格式无效或摘录过长，未修改笔记。'};
  if(source.image&&!validNoteImageAsset(source.image))return{ok:false,message:'图片身份或尺寸不正确，未修改笔记。'};
  if(target.blocked()||!target.editor.isEditable||target.editor.view.composing)return{ok:false,message:'笔记正在输入法组合或处于只读状态，请结束输入后再插入。'};
  // view.focus is synchronous: the real DOM focus handler grants this session
  // editing authority before insertContent emits onUpdate/draft persistence.
  target.editor.view.focus();
  const inserted=target.editor.commands.insertContent([...(source.quote?[{type:'text',text:source.quote+' ' }]:[]),...(source.image?[{type:'assetImage',attrs:noteImageAttributes(source.image)}]:[]),{type:'evidenceRef',attrs:{evidence_id:source.id,label:source.label}},{type:'text',text:' '}]);
  return inserted?{ok:true}:{ok:false,message:'引用未插入；原笔记保持，请重新选择光标位置。'};
 }
}

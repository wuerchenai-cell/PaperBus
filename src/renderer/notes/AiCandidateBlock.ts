import {Node,mergeAttributes} from '@tiptap/core';
import {CANDIDATE_ATTRIBUTE_KEYS} from '../../domain/notes/candidate-attributes';
/** Atomic provenance container: formatting/lifting cannot silently turn the
 * selected answer into ordinary user prose. Removal/undo acts on the whole block. */
export const AiCandidateBlock=Node.create({
 name:'aiCandidate',group:'block',content:'block+',atom:true,isolating:true,defining:true,selectable:true,
 addAttributes(){return Object.fromEntries(CANDIDATE_ATTRIBUTE_KEYS.map(key=>[key,{default:null,parseHTML:(element:HTMLElement)=>element.getAttribute('data-pb-ai-'+key),renderHTML:(attrs:Record<string,unknown>)=>attrs[key]?{['data-pb-ai-'+key]:String(attrs[key])}:{}}]));},
 parseHTML(){return[{tag:'blockquote[data-pb-ai="1"]',priority:1000,contentElement:'.pb-ai-candidate-content'}];},
 renderHTML({node,HTMLAttributes}){return['blockquote',mergeAttributes(HTMLAttributes,{'data-pb-ai':'1',class:'pb-ai-candidate',contenteditable:'false'}),['div',{class:'pb-ai-candidate-label'},'AI 候选 · 未核验 · 模型：'+(node.attrs.model==='unknown'?'未声明':String(node.attrs.model??'未声明'))],['div',{class:'pb-ai-candidate-content'},0],['small',{},'原文引用只表示关联出处。自己的理解请写在框外；此框可整块删除、撤销。']];},
});

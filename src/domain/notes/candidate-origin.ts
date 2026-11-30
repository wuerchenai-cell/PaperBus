import {ManualAnswerRecordSchema,type ManualAnswerRecord} from '../../shared/manual-answer-api';
import type {AstNode} from './NoteService';

import {candidateAttributesValid} from './candidate-attributes';
export {CANDIDATE_ATTRIBUTES,CANDIDATE_ATTRIBUTE_KEYS,candidateAttributesValid} from './candidate-attributes';
/** Uses the immutable original answer, not an editable copy of an AI note. */
export function candidateBlock(input:{noteId:string;record:ManualAnswerRecord;placementId:string}):AstNode{
 const r=ManualAnswerRecordSchema.parse(input.record),a={source_kind:'ai_candidate',verification:'unreviewed',origin:r.answer_origin?.origin??'manual_paste',model:r.answer_origin?.model??'unknown',paper_refs:JSON.stringify(r.answer_origin?.paperRefs??[r.source.paperVersionId]),source_note_id:input.noteId,source_note_revision:'1',placement_id:input.placementId,answer_sha256:r.raw_sha256};
 if(!candidateAttributesValid(a))throw Error('CANDIDATE_ORIGIN_INVALID');
 const children:AstNode[]=[];for(const line of r.raw_text.replace(/\r\n?/g,'\n').split('\n')){if(!line){children.push({node_type:'paragraph',children:[]});continue;}for(let i=0;i<line.length;i+=18000)children.push({node_type:'paragraph',children:[{node_type:'text',text:line.slice(i,i+18000)}]});}
 if(children.length>1998)throw Error('CANDIDATE_TOO_MANY_PARAGRAPHS');
 children.push({node_type:'paragraph',children:[{node_type:'evidence_ref',evidence_id:r.source.evidenceId,text:(r.file_name+' · 第'+(r.selection.page_index+1)+'页').slice(0,500)}]});
 return{node_type:'blockquote',attributes:a,children};
}
export {noteOriginOf,type NoteOrigin} from './note-origin';

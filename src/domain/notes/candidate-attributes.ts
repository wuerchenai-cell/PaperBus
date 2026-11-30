import {isValidEntityId} from '../../shared/domain';
export const CANDIDATE_ATTRIBUTES=Object.freeze({
 source_kind:(v:string)=>v==='ai_candidate',verification:(v:string)=>v==='unreviewed',
 origin:(v:string)=>['web_selection','manual_paste','external_agent'].includes(v),model:(v:string)=>v.trim().length>0&&v.length<=100,
 paper_refs:(v:string)=>{try{const a=JSON.parse(v);return v.length<=500&&Array.isArray(a)&&a.length>0&&a.length<=16&&a.every(isValidEntityId)&&new Set(a).size===a.length;}catch{return false;}},
 source_note_id:(v:string)=>isValidEntityId(v),source_note_revision:(v:string)=>/^[1-9]\d*$/.test(v)&&Number.isSafeInteger(Number(v)),
 placement_id:(v:string)=>isValidEntityId(v),answer_sha256:(v:string)=>/^[a-f0-9]{64}$/.test(v),
});
export const CANDIDATE_ATTRIBUTE_KEYS=Object.freeze(Object.keys(CANDIDATE_ATTRIBUTES));
export function candidateAttributesValid(a:unknown):a is Record<string,string>{return Boolean(a)&&typeof a==='object'&&!Array.isArray(a)&&CANDIDATE_ATTRIBUTE_KEYS.every(k=>typeof(a as any)[k]==='string'&&CANDIDATE_ATTRIBUTES[k as keyof typeof CANDIDATE_ATTRIBUTES]((a as any)[k]));}

import type {NoteRecord} from '../../shared/workspace-api';
type Source=Pick<NoteRecord,'manual_answer'|'ai_provenance'|'package_import'|'copied_from'>;
export interface NoteOrigin{kind:'user'|'ai'|'external'|'copy';label:string;detail:string;model?:string;eligibleForSearch:boolean}
/** Snapshot metadata only: no filesystem/DOM lookup and no guessed model. A
 * missing/cyclic copy origin must not silently acquire user-authored status. */
export function noteOriginOf(note:Source,lookup?:(id:string)=>Source|undefined,visited=new Set<string>()):NoteOrigin{
 if(note.ai_provenance||note.manual_answer)return{kind:'ai',label:'AI 候选 · 未核验',model:note.manual_answer?.answer_origin?.model??'unknown',detail:'正文是候选解释。编辑或保存不会自动核验；原文引用只表示关联出处。',eligibleForSearch:false};
 if(note.package_import)return{kind:'external',label:'外部成果 · 未核验',detail:'来自导入成果包，不能把包内解释直接当作论文结论。',eligibleForSearch:false};
 if(note.copied_from){const id=note.copied_from.note_id,source=lookup?.(id);if(!source||visited.has(id)||visited.size>=64)return{kind:'copy',label:'副本 · 来源待确认',detail:'当前快照无法完整追溯副本来源，暂不进入全文证据检索。',eligibleForSearch:false};const next=new Set(visited);next.add(id);const parent=noteOriginOf(source,lookup,next);return{...parent,kind:parent.kind==='user'?'copy':parent.kind,label:parent.kind==='ai'?'AI 候选副本 · 未核验':parent.kind==='external'?'外部成果副本 · 未核验':parent.eligibleForSearch?'个人笔记副本':'副本 · 来源待确认',detail:'复制不改变来源或核验状态。'+parent.detail};}
 return{kind:'user',label:'个人笔记',detail:'自己记录与整理的内容；引用、AI候选和识别公式在正文中分别标记。',eligibleForSearch:true};
}

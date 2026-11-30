import {randomUUID} from 'node:crypto';
import {noteLinkTarget} from '../../../domain/notes/note-cross-links';
import type {ExportDocument,ExportInlineLink,ExportDiagnostic} from '../model/types';
/** The replacement token must not occur anywhere in user-authored/exported data. */
export function mathPlaceholder(doc:ExportDocument):(index:number)=>string{
 const original=JSON.stringify(doc);let prefix:string;
 do{prefix='PBOMML'+randomUUID().replaceAll('-','')+'X';}while(original.includes(prefix));
 return index=>prefix+index;
}
export function exportLink(inline:ExportInlineLink,diagnostics:ExportDiagnostic[]):{text:string;url?:string}{
 try{const url=new URL(inline.href);if(['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&!/[\u0000-\u0020]/.test(inline.href))return{text:inline.text,url:url.href};}catch{/* The visible label remains available below. */}
 const target=noteLinkTarget(inline.href);diagnostics.push({code:'link-not-exported',severity:'warn',detail:target?'本地笔记链接仅保留名称与目标ID，Office中不能直接回跳。':'此链接未作为可执行外部链接导出；保留显示文字。'});
 return{text:inline.text+(target?'（PaperBus 笔记：'+target+'）':'')};
}

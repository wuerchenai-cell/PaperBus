export type ImportKind='all'|'pdf'|'image'|'text';
/** Filters guide selection; the existing queue still validates every file. */
export function importChooserOptions(kind:ImportKind){
 const pdf={name:'PDF 文献',extensions:['pdf']},image={name:'PNG / JPEG 图片',extensions:['png','jpg','jpeg']},text={name:'UTF-8 TXT / Markdown / DOCX',extensions:['txt','md','markdown','docx']};
 return {title:kind==='all'?'导入资料':kind==='text'?'导入 TXT / Markdown / DOCX 原件':kind==='image'?'导入扫描文献图片':'批量导入 PDF 文献',properties:['openFile','multiSelections'] as ('openFile'|'multiSelections')[],filters:kind==='all'?[{name:'所有支持的资料',extensions:[...pdf.extensions,...image.extensions,...text.extensions]},pdf,image,text]:[kind==='pdf'?pdf:kind==='image'?image:text]};
}

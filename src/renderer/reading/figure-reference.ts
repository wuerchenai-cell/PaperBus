export type FigureReference={kind:'figure'|'table';label:string};
/** Recognises an explicit figure/table reference, never infers a diagram from a formula. */
export function figureReference(text:string):FigureReference|null{
 const m=/(?:\b(fig(?:ure)?\.?|table)\s*|([图表])\s*)([1-9]\d{0,2}|[ivxlcdm]{1,6})(?![\da-z]|\.\d)/i.exec(text);
 if(!m)return null;const kind=m[2]?m[2]==='图'?'figure':'table':/^table$/i.test(m[1])?'table':'figure';
 if(kind==='figure'&&!/^\d+$/.test(m[3]))return null;
 return{kind,label:(kind==='figure'?'图 ':'表 ')+m[3].toUpperCase()};
}

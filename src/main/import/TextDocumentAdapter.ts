import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { StoreError } from '../store/storage-io';
import {TEXT_LIMITS} from '../../shared/document-limits';
export {TEXT_LIMITS} from '../../shared/document-limits';
export interface TextPrintInput{text:string;title:string}
export type TextPdfRenderer=(input:TextPrintInput)=>Promise<Buffer>;
export function decodeTextSource(bytes:Buffer,fileName:string):string{
 if(path.extname(fileName).toLowerCase()!=='.txt')throw new StoreError('UNSUPPORTED_DOCUMENT_FORMAT');
 return decodeUtf8Text(bytes,TEXT_LIMITS);
}
export function decodeUtf8Text(bytes:Buffer,limits:{bytes:number;characters:number;lines:number}):string{
 if(!Buffer.isBuffer(bytes)||bytes.length<1||bytes.length>limits.bytes)throw new StoreError('TEXT_SIZE_LIMIT');
 let text:string;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{throw new StoreError('TEXT_REQUIRES_UTF8');}
 if(!text.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))throw new StoreError('INVALID_TEXT_SOURCE');
 if(text.length>limits.characters||text.split(/\r\n|\r|\n/).length>limits.lines)throw new StoreError('TEXT_SIZE_LIMIT');
 return text;
}
const escape=(text:string)=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
/** Static plaintext only: source and filename never become active HTML. */
export function plainTextHtml(input:TextPrintInput):string{
 if(typeof input?.text!=='string'||typeof input.title!=='string'||input.text.length>TEXT_LIMITS.characters||input.title.length>255)throw new StoreError('INVALID_TEXT_PRINT_INPUT');
 return '<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'none\'; style-src \'unsafe-inline\'; img-src \'none\'; font-src \'none\'; connect-src \'none\'; frame-src \'none\'; object-src \'none\'; form-action \'none\'; base-uri \'none\'"><title>'+escape(input.title)+'</title><style>@page{size:A4;margin:18mm}html{font-family:"Microsoft YaHei","Segoe UI",sans-serif;font-size:11pt;line-height:1.65;color:#172033}body{margin:0}.plain-text{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere;tab-size:4;margin:0}</style></head><body><div class="plain-text">'+escape(input.text)+'</div></body></html>';
}
export async function prepareTextDocument(bytes:Buffer,fileName:string,render:TextPdfRenderer){
 const source=Buffer.from(bytes),text=decodeTextSource(source,fileName),pdf=await render({text,title:fileName});
 if(!Buffer.isBuffer(pdf)||pdf.length<5||pdf.length>TEXT_LIMITS.pdfBytes||pdf.subarray(0,5).toString('ascii')!=='%PDF-')throw new StoreError('INVALID_TEXT_READING_PDF');
 const document=await PDFDocument.load(pdf),pageCount=document.getPageCount();if(pageCount<1||pageCount>TEXT_LIMITS.pages)throw new StoreError('TEXT_PAGE_LIMIT');
 return{format:'txt' as const,mediaType:'text/plain' as const,source,pdf:Buffer.from(pdf),pageCount,adapter:'paperbus-text-pdf@1' as const};
}

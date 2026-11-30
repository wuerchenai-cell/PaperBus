import type{MarkdownImageResolver}from'./ReadingMarkdownImages';
import {Marked,type Token,type Tokens} from 'marked';
import {proseMirrorToBody,validateBody,type ProseMirrorNode,type ProseMirrorMark,AST_TEXT_MAX} from '../../domain/notes/NoteService';
import {decodeUtf8Text} from '../import/TextDocumentAdapter';
import {MARKDOWN_LIMITS} from '../import/MarkdownTypes';
import {StoreError} from '../store/storage-io';

export interface ReadingMarkdownWarning{code:string;message:string}
/** Rich-text import into the existing AST. Unsupported constructs remain visible
 * as literal source text with preview warnings; none are evaluated or fetched.
 */
export function readingMarkdownToBody(bytes:Buffer,resolveImage?:MarkdownImageResolver){
 const text=decodeUtf8Text(bytes,MARKDOWN_LIMITS),warnings:ReadingMarkdownWarning[]=[],lexer=new Marked({gfm:true,breaks:false});
 let nodes=0;
 const warn=(code:string,message:string)=>{if(!warnings.some(w=>w.code===code))warnings.push({code,message});};
 const guard=(depth:number)=>{if(depth>32||++nodes>10000)throw new StoreError('PACKAGE_MARKDOWN_AST_LIMIT');};
 const txt=(value:string,marks:ProseMirrorMark[]=[]):ProseMirrorNode[]=>{
  const out:ProseMirrorNode[]=[];for(let from=0;from<value.length;){let to=Math.min(value.length,from+AST_TEXT_MAX);if(to<value.length&&/[\uD800-\uDBFF]/.test(value[to-1]))to--;out.push({type:'text',text:value.slice(from,to),...(marks.length?{marks}: {})});from=to;}return out;
 };
 function inline(tokens:Token[]|undefined,depth:number,marks:ProseMirrorMark[]=[]):ProseMirrorNode[]{
  guard(depth);const out:ProseMirrorNode[]=[];
  for(const t of tokens??[]){
   switch(t.type){
    case'text':case'escape':out.push(...(t.type==='text'&&'tokens'in t&&t.tokens?inline(t.tokens as Token[],depth+1,marks):txt(t.text,marks)));break;
    case'strong':case'em':case'del':out.push(...inline(t.tokens,depth+1,[...marks,{type:t.type==='strong'?'bold':t.type==='em'?'italic':'strike'}]));break;
    case'codespan':out.push(...txt(t.text,[...marks,{type:'code'}]));break;
    case'link':{
     const safe=/^(?:https?:|mailto:)/i.test(t.href)&&t.href.length<=2000&&!/[\u0000-\u0020\u007f]/.test(t.href);
     if(safe)out.push(...inline(t.tokens,depth+1,[...marks,{type:'link',attrs:{href:t.href}}]));
     else{warn('MARKDOWN_LINK_DISABLED','不支持的链接保留为文字，未启用跳转。');out.push(...txt(t.raw,marks));}break;
    }
    case'image':{const image=resolveImage?.(t.href);if(image){out.push({type:'image',attrs:{asset_id:image.assetId,asset_sha256:image.sha256}});if(t.text)out.push(...txt(' '+t.text,marks));}else{warn('MARKDOWN_IMAGE_LITERAL','无法绑定的图片保留原地址文字；未访问包外内容或网络。');out.push(...txt(t.raw,marks));}break;}
    case'html':warn('MARKDOWN_HTML_LITERAL','Markdown 内嵌 HTML 保留为文字，不执行。');out.push(...txt(t.raw,marks));break;
    case'br':out.push(...txt('\n',marks));break;
    default:warn('MARKDOWN_LITERAL','不能表示的语法保留原文。');out.push(...txt(t.raw,marks));
   }
  }return out;
 }
 function block(tokens:Token[],depth:number):ProseMirrorNode[]{
  guard(depth);const out:ProseMirrorNode[]=[];
  for(const t of tokens){switch(t.type){
   case'space':case'def':break;
   case'heading':out.push({type:'heading',attrs:{level:t.depth},content:inline(t.tokens,depth+1)});break;
   case'paragraph':case'text':out.push({type:'paragraph',content:'tokens'in t&&t.tokens?inline(t.tokens as Token[],depth+1):txt(t.text)});break;
   case'blockquote':out.push({type:'blockquote',content:block(t.tokens??[],depth+1)});break;
   case'list':out.push({type:t.ordered?'orderedList':'bulletList',...(t.ordered?{attrs:{start:typeof t.start==='number'?t.start:1}}:{}),content:(t as Tokens.List).items.map(item=>({type:'listItem',content:[...(item.task?[{type:'paragraph',content:txt(item.checked?'☑':'☐')}]:[]),...block(item.tokens,depth+1)]}))});break;
   case'code':if(t.lang&&t.lang.length>500){warn('MARKDOWN_CODE_INFO_LITERAL','代码头过长，保留完整代码围栏原文。');out.push({type:'codeBlock',content:txt(t.raw)});}else out.push({type:'codeBlock',...(t.lang?{attrs:{language:t.lang}}:{}),content:txt(t.text)});break;
   case'html':warn('MARKDOWN_HTML_LITERAL','Markdown 内嵌 HTML 保留为文字，不执行。');out.push({type:'codeBlock',content:txt(t.raw)});break;
   case'table':warn('MARKDOWN_TABLE_LITERAL','当前正文格式没有表格节点，表格以完整 Markdown 原文保留。');out.push({type:'codeBlock',content:txt(t.raw)});break;
   case'hr':out.push({type:'paragraph',content:txt('────────')});break;
   default:warn('MARKDOWN_LITERAL','不能表示的语法保留原文。');out.push({type:'codeBlock',content:txt(t.raw)});
  }}return out;
 }
 const adapted=proseMirrorToBody({type:'doc',content:block(lexer.lexer(text),0)});
 // The existing AST represents ordered lists as attributed bullet_list nodes;
 // this named adapter notice is a lossless representation, not discarded text.
 if(adapted.losses.some(l=>l.code!=='ordered_list_flattened')||!validateBody(adapted.value).ok)throw new StoreError('PACKAGE_MARKDOWN_AST_LIMIT');
 // Match the canonical JSON boundary: adapters may leave optional undefined
 // attributes in memory, which must not affect import-source equality later.
 return{body:JSON.parse(JSON.stringify(adapted.value)) as typeof adapted.value,warnings};
}

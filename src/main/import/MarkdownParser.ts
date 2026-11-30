import { Marked, Renderer } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { StoreError } from '../store/storage-io';
import {MARKDOWN_LIMITS,type ParsedMarkdown}from'./MarkdownTypes';
export {MARKDOWN_LIMITS,type ParsedMarkdown}from'./MarkdownTypes';
export const escapeMarkdownHtml=(text:string)=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
/** Real Marked/GFM syntax; user raw HTML never enters the active markup tree. */
export function parseMarkdown(text:string,options:{autoLinkUrls?:boolean}={}):ParsedMarkdown{
 if(typeof text!=='string'||!text.trim()||text.length>MARKDOWN_LIMITS.characters||text.split(/\r\n|\r|\n/).length>MARKDOWN_LIMITS.lines||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))throw new StoreError('INVALID_MARKDOWN_SOURCE');
 const warnings={images:0,literalHtml:0,disabledLinks:0},renderer=new Renderer();
 renderer.html=({text})=>{warnings.literalHtml++;return'<span class="md-html-literal">'+escapeMarkdownHtml(text)+'</span>';};
 renderer.image=({text,href})=>{warnings.images++;return'<span class="md-resource-missing">[图片未加载：'+escapeMarkdownHtml(text||'未命名图片')+' · '+escapeMarkdownHtml(href)+']</span>';};
 renderer.checkbox=({checked})=>checked?'☑ ':'☐ ';
 const link=renderer.link;
 renderer.link=function(token){if(!/^(?:https?:|mailto:)/i.test(token.href)){warnings.disabledLinks++;return'<span class="md-resource-missing">'+escapeMarkdownHtml(token.text)+'（链接未启用：'+escapeMarkdownHtml(token.href)+'）</span>';}return link.call(this,token);};
 // Note snapshots already distinguish explicit link nodes from literal text.
 // GFM's bare-URL token otherwise captures Markdown escapes as URL characters.
 // Other Markdown import callers retain the default GFM autolink behavior.
 const raw=new Marked({renderer,gfm:true,breaks:false,async:false,...(options.autoLinkUrls===false?{tokenizer:{url:()=>undefined}}:{})}).parse(text,{async:false});
 if(typeof raw!=='string'||Buffer.byteLength(raw,'utf8')>MARKDOWN_LIMITS.htmlBytes)throw new StoreError('MARKDOWN_OUTPUT_LIMIT');
 const html=sanitizeHtml(raw,{allowedTags:['p','h1','h2','h3','h4','h5','h6','ul','ol','li','blockquote','pre','code','table','thead','tbody','tr','th','td','a','strong','em','del','br','hr','span'],allowedAttributes:{a:['href','title'],code:['class'],span:['class'],th:['align'],td:['align'],ol:['start']},allowedClasses:{code:[/^language-[a-zA-Z0-9_-]{1,40}$/],span:['md-html-literal','md-resource-missing']},allowedSchemes:['http','https','mailto'],allowProtocolRelative:false,disallowedTagsMode:'discard',nestingLimit:100});
 if(Buffer.byteLength(html,'utf8')>MARKDOWN_LIMITS.htmlBytes)throw new StoreError('MARKDOWN_OUTPUT_LIMIT');return{html,warnings};
}

import{AiProvenanceSchema}from'../../shared/ai-reading-api';
import {formulaRecognitionNotice} from './formula-provenance';
import {FORMULA_METADATA_KEYS} from '../notes/node-registry';
import {noteLinkTarget} from '../notes/note-cross-links';
import type{NoteRecord,PaperAsset}from'../../shared/workspace-api';
import type{EvidenceRecord}from'../../shared/evidence-api';
import{assertJson}from'../../shared/workspace';
import type{AstNode}from'../notes/NoteService';
export interface ExportLoss{code:string;path:string;message:string}
export interface MarkdownNote{markdown:string;note_id:string;revision:number;losses:ExportLoss[]}
export const escapeMarkdownText=(text:string)=>text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/([\\`*_{}\[\]()#+.!|~-])/g,'\\$1');
const escape=escapeMarkdownText;
const plain=(node:AstNode):string=>(node.text??'')+(node.children??[]).map(plain).join('');
function fenced(text:string,language=''){const size=Math.max(3,...[...text.matchAll(/`+/g)].map(x=>x[0].length+1)),fence='`'.repeat(size);return`${fence}${language}\n${text}\n${fence}\n\n`;}
export function noteToMarkdown(note:NoteRecord,evidence:readonly EvidenceRecord[],papers:readonly PaperAsset[],sourcePrefix='src'):MarkdownNote{
 if(!/^[A-Za-z][A-Za-z0-9]{0,40}$/.test(sourcePrefix))throw Error('INVALID_FOOTNOTE_PREFIX');
 assertJson(note);if(note.body.ast_format!=='paperbus_ast_v1'||!Number.isSafeInteger(note.revision)||note.revision<1)throw Error('UNSUPPORTED_NOTE_FORMAT');
 const losses:ExportLoss[]=[],sources=new Map<string,number>(),recognizedFormulas=new Set<string>();let count=0;
 const loss=(code:string,path:string,message:string)=>losses.push({code,path,message});
 function walk(node:AstNode,at:string,depth=0):string{
  if(++count>50000||depth>64||!node||typeof node!=='object'||typeof node.node_type!=='string'||node.children!==undefined&&!Array.isArray(node.children))throw Error('INVALID_OR_OVERSIZED_BODY');
  const type=node.node_type,attrs=node.attributes??{},children=()=> (node.children??[]).map((c,i)=>walk(c,`${at}.children[${i}]`,depth+1)).join('');
  const allowed:Record<string,string[]>={text:['marks'],link:['marks'],formula:['display',...FORMULA_METADATA_KEYS],code_block:['language'],bullet_list:['list_kind','start'],paragraph:['block'],image:['caption'],blockquote:attrs.source_kind==='ai_candidate'?['source_kind','model']:[]};
  if(Object.keys(attrs).some(k=>!(allowed[type]??[]).includes(k)))loss('attributes_not_exported',at,'部分节点属性无法由Markdown表达；原AST保持。');
  switch(type){
   case'doc':return children();
   case'paragraph':return attrs.block==='horizontal_rule'?'---\n\n':children()+'\n\n';
   case'heading':return'#'.repeat(Math.min(6,Math.max(1,Number(node.level)||1)))+' '+children()+'\n\n';
   case'text':{
    const marks=(attrs.marks??'').split(',').filter(Boolean);let value=escape(node.text??'').replace(/\r\n?|\n/g,'  \n');
    if(marks.includes('code')){value=fencedInline(node.text??'');if(marks.length>1)loss('combined_code_marks',at,'行内代码的其他样式未叠加。');return value;}
    for(const mark of marks){if(mark==='bold')value='**'+value+'**';else if(mark==='italic')value='*'+value+'*';else if(mark==='strike')value='~~'+value+'~~';else loss('unsupported_mark',at,'此文本样式未转换：'+mark);}
    return value;
   }
   case'blockquote':return (attrs.source_kind==='ai_candidate'?'> AI 候选 · 未核验 · 模型：'+escape(attrs.model==='unknown'?'未声明':attrs.model??'未声明')+'。原文引用只表示关联出处。\n>\n':'')+children().trimEnd().split('\n').map(s=>'> '+s).join('\n')+'\n\n';
   case'bullet_list':{
    const ordered=attrs.list_kind==='ordered',start=Math.max(1,Number.parseInt(attrs.start??'1',10)||1);
    return(node.children??[]).map((c,i)=>{const text=walk(c,`${at}.children[${i}]`,depth+1).trimEnd(),prefix=ordered?`${start+i}. `:'- ';return prefix+text.replace(/\n/g,'\n'+' '.repeat(prefix.length));}).join('\n')+'\n\n';
   }
   case'list_item':return children();
   case'code_block':return fenced(plain(node),(attrs.language??'').replace(/[^a-zA-Z0-9_+-]/g,''));
   case'formula':{
    const recognition=formulaRecognitionNotice(node);if(recognition)recognizedFormulas.add(recognition);
    const text=node.text??'';
    if(text.includes('$')||text.includes('\n')&&attrs.display!=='block'){loss('formula_literal',at,'公式含Markdown分隔符，已作为原始TeX代码保留。');return fenced(text,'tex');}
    return attrs.display==='block'?`\n$$\n${text}\n$$\n\n`:`$${text}$`;
   }
   case'link':{
    const label=(node.children??[]).map((child,i)=>walk({...child,attributes:{...child.attributes,marks:[...new Set([...(attrs.marks??'').split(','),...(child.attributes?.marks??'').split(',')].filter(Boolean))].join(',')}},`${at}.children[${i}]`,depth+1)).join('')||escape(node.text??node.href??'链接');
    const target=noteLinkTarget(node.href);if(target){loss('local_note_link',at,'本地笔记链接保留名称与目标ID，Markdown外部阅读器不能直接回跳。');return label+'（PaperBus 笔记：'+fencedInline(target)+'）';}
    try{const url=new URL(node.href??'');if(!['http:','https:'].includes(url.protocol)||url.username||url.password||/[\u0000-\u0020]/.test(node.href??''))throw Error('unsafe');return`[${label}](<${url.href.replace(/</g,'%3C').replace(/>/g,'%3E')}>)`;}catch{loss('unsafe_link',at,'链接地址未导出，显示文字保留。');return label;}
   }
   case'image':loss('image_not_embedded',at,'图片原件未嵌入Markdown；保留资产标识。');return '图片资产 '+fencedInline(node.asset_id??'未知资产')+(node.asset_sha256?' · SHA256 '+node.asset_sha256:'')+(attrs.caption?' · 图注：'+escape(attrs.caption):'');
   case'evidence_ref':{
    const id=node.evidence_id??'';if(!sources.has(id))sources.set(id,sources.size+1);return`${escape(node.text??'来源')}[^${sourcePrefix}${sources.get(id)}]`;
   }
   default:loss('unsupported_node',at,'未支持的结构 '+type+'；可读子内容保留，结构未转换。');return escape(`[未支持结构：${type}]`)+' '+escape(node.text??'')+children()+'\n\n';
  }
 }
 let provenance='';if(note.ai_provenance!==undefined){const p=AiProvenanceSchema.parse(note.ai_provenance);provenance='> 内容来源：AI 候选 · 未核验。现正文可能已由用户修改，此标记依结构化来源保留。\n> 原始请求 '+fencedInline(p.request_id)+' · 原始候选结果 SHA256 '+p.result_sha256+'\n\n';}
 let markdown='# '+escape(note.title)+'\n\n'+`> 已提交笔记 · ID ${fencedInline(note.id)} · revision ${note.revision}\n> Markdown导出不包含未提交草稿，也不是完整可恢复研究包。\n\n`+provenance+walk(note.body.root as unknown as AstNode,'$.body.root');
 if(recognizedFormulas.size)markdown+='\n## 图片识别公式核对信息\n\n'+[...recognizedFormulas].map(notice=>'- '+escape(notice)).join('\n')+'\n';
 if(sources.size){markdown+='\n## 来源锚点\n\n以下为原文证据定位信息，不替代正式参考文献元数据。\n\n';for(const[id,index]of sources){const source=evidence.find(x=>x.id===id);if(!source){loss('missing_evidence','source:'+id,'来源记录缺失，原引用ID保留。');markdown+=`[^${sourcePrefix}${index}]: 来源记录缺失 · ID ${fencedInline(id)}\n\n`;continue;}const anchor=source.anchor,paper=papers.find(p=>p.paperVersionId===anchor.paper_version_id),matched=paper?.sha256===anchor.asset_sha256;if(!matched)loss('source_asset_unavailable','source:'+id,'当前原件缺失或SHA不匹配，旧锚点原样保留。');markdown+=`[^${sourcePrefix}${index}]: ${escape(paper?.fileName??'原件暂不可用')} · 文件第 ${anchor.page_index+1} 页${anchor.page_label!==null?' · 页码标签 '+escape(anchor.page_label):''}\n    证据ID ${fencedInline(id)} · 文献版本 ${fencedInline(anchor.paper_version_id)}\n    SHA256 ${anchor.asset_sha256}\n    坐标系 ${escape(anchor.coordinate_space)} · 矩形 ${escape(JSON.stringify(anchor.rectangles))}\n    ${matched?'当前原件摘要匹配。':'当前原件不可验证，旧来源保持。'}\n    摘录：${escape(anchor.quote??'')}\n    ${matched&&source.lifecycle==='active'&&source.verification==='source_checked'?'来源定位已核对':'来源定位未核验'}；不代表论文结论已核验。${source.lifecycle&&source.lifecycle!=='active'?' 来源记录已回收，旧锚点保留。':''}\n\n`;}}
 if(losses.length)markdown+='\n## 导出转换说明\n\n'+losses.map(x=>`- ${escape(x.message)}（${escape(x.path)}）`).join('\n')+'\n';
 if(markdown.length>16*1024*1024)throw Error('EXPORT_TOO_LARGE');return{markdown:markdown.trimEnd()+'\n',note_id:note.id,revision:note.revision,losses};
}
function fencedInline(text:string){const size=Math.max(1,...[...text.matchAll(/`+/g)].map(x=>x[0].length+1)),fence='`'.repeat(size);return`${fence} ${text.replace(/\r?\n/g,' ')} ${fence}`;}

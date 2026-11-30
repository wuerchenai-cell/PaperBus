import {noteLinkTarget} from '../../domain/notes/note-cross-links';
import{useEffect,useMemo,useRef,useState,type ReactNode}from'react';import{ReadingFormula,ReadingText}from'./ReadingMath';import'katex/dist/katex.min.css';
import type{VersionedBody}from'../../shared/workspace';import type{AstNode}from'../../domain/notes/NoteService';import'./native-reading.css';
import{ReadingImage}from'./ReadingImage';
function text(n:AstNode):string{return n.text??(n.children??[]).map(text).join('');}
function marked(content:ReactNode,raw=''):ReactNode{let value=content;for(const mark of raw.split(',')){if(mark==='bold')value=<strong>{value}</strong>;if(mark==='italic')value=<em>{value}</em>;if(mark==='code')value=<code>{value}</code>;if(mark==='strike')value=<s>{value}</s>;if(mark==='underline')value=<u>{value}</u>;}return value;}
export function NativeReading({body,onEvidence,onNoteLink,readAsset,fontSize=16,onFontSize}:{body:VersionedBody;onEvidence?:(id:string)=>void;onNoteLink?:(id:string)=>void;readAsset?:(id:string)=>Promise<Uint8Array>;fontSize?:number;onFontSize?:(size:number)=>void}){
 const[size,setSize]=useState(fontSize),root=body.root as unknown as AstNode,headings=useMemo(()=>(root.children??[]).flatMap((n,i)=>n.node_type==='heading'?[{id:'reading-section-'+i,label:text(n)}]:[]),[body]);
 useEffect(()=>{if(Number.isFinite(fontSize))setSize(Math.min(28,Math.max(12,fontSize)));},[fontSize]);
 function changeSize(value:number){const next=Math.round(Math.min(28,Math.max(12,value))*10)/10;setSize(next);onFontSize?.(next);}
 const host=useRef<HTMLElement>(null),sizeRef=useRef({size,onFontSize});sizeRef.current={size,onFontSize};
 useEffect(()=>{const node=host.current;if(!node)return;const wheel=(e:WheelEvent)=>{if(!e.ctrlKey||!Number.isFinite(e.deltaY))return;e.preventDefault();e.stopPropagation();const current=sizeRef.current,next=Math.round(Math.min(28,Math.max(12,current.size*Math.exp(-e.deltaY*(e.deltaMode===1?16:1)*.0015)))*10)/10;current.size=next;setSize(next);current.onFontSize?.(next);};node.addEventListener('wheel',wheel,{passive:false});return()=>node.removeEventListener('wheel',wheel);},[]);
 function render(n:AstNode,key:string):ReactNode{const children=(n.children??[]).map((child,i)=>render(child,key+'-'+i));switch(n.node_type){
 case'doc':return children;
 case'text':return<span key={key}>{marked(<ReadingText value={n.text??''} code={(n.attributes?.marks??'').split(',').includes('code')}/>,n.attributes?.marks)}</span>;
 case'heading':{const Tag=('h'+Math.min(6,Math.max(1,n.level??2)))as'h2';return<Tag key={key} id={'reading-section-'+key.split('-')[1]}>{children}</Tag>;}
 case'paragraph':return<p key={key}>{children.length?children:n.text}</p>;
 case'bullet_list':return n.attributes?.list_kind==='ordered'?<ol key={key} start={Number.isSafeInteger(Number(n.attributes.start))?Number(n.attributes.start):1}>{children}</ol>:<ul key={key}>{children}</ul>;
 case'list_item':return<li key={key}>{children}</li>;
 case'blockquote':return n.attributes?.source_kind==='ai_candidate'?<blockquote className="pb-ai-candidate" key={key}><div className="pb-ai-candidate-label">AI 候选 · 未核验 · 模型：{n.attributes.model==='unknown'?'未声明':n.attributes.model}</div>{children}<small>原文引用只表示关联出处。</small></blockquote>:<blockquote key={key}>{children}</blockquote>;
 case'code_block':{const raw=n.text??text(n);if(/^(math|latex|tex)$/i.test(n.attributes?.language??''))return<ReadingFormula key={key} source={raw} display/>;const lines=raw.trim().split('\n');if(lines.length>1&&/^\s*\|?.*\|/.test(lines[0])&&/^\s*\|?[\s:|-]+\|?\s*$/.test(lines[1])){const cells=(line:string)=>line.trim().replace(/^\||\|$/g,'').split(/(?<!\\)\|/).map(c=>c.trim().replace(/\\\|/g,'|'));return<div className="pb-reading-table" key={key}><table><thead><tr>{cells(lines[0]).map((v,i)=><th key={i}>{v}</th>)}</tr></thead><tbody>{lines.slice(2).map((line,i)=><tr key={i}>{cells(line).map((v,j)=><td key={j}><ReadingText value={v}/></td>)}</tr>)}</tbody></table></div>;}return<pre key={key}><code>{raw}</code></pre>;}
 case'formula':return<ReadingFormula key={key} source={n.text??''} display={n.attributes?.display==='block'}/>;
 case'evidence_ref':return<button type="button" key={key} className="note-evidence-ref" data-evidence-id={n.evidence_id} disabled={!onEvidence||!n.evidence_id} onClick={()=>n.evidence_id&&onEvidence?.(n.evidence_id)}>查看来源：{n.text??'依据'}</button>;
 case'link':{const id=noteLinkTarget(n.href),value=marked(children,n.attributes?.marks);return id?<button type="button" key={key} className="note-evidence-ref" disabled={!onNoteLink} onClick={()=>onNoteLink?.(id)} aria-label={'打开关联笔记：'+text(n)}>{value}</button>:<span key={key} title={n.href}>{value}</span>;}
 case'image':return<ReadingImage inline key={key} width={Number(n.attributes?.width)||undefined} caption={n.attributes?.caption} assetId={n.asset_id} sha256={n.asset_sha256} readAsset={readAsset}/>;
 default:return<div key={key}>{n.text??children}</div>;
 }}
 // Ordinary content is visible by default; headings do not imply metadata.
 const blocks=(root.children??[]).map((node,index)=>render(node,'n-'+index));
 return<section ref={host} className="pb-native-reading" style={{fontSize:size}} aria-label="论文阅读正文"><div className="pb-reading-navigation"><details><summary>内容目录</summary><nav>{headings.map(h=><button type="button" key={h.id} onClick={e=>{e.currentTarget.closest('section')?.querySelector('#'+h.id)?.scrollIntoView?.({block:'start'});}}>{h.label}</button>)}</nav></details><label>字号<input type="range" aria-label="阅读字号" min={12} max={28} step={.1} value={size} onChange={e=>changeSize(Number(e.target.value))}/></label></div><article>{blocks}</article></section>;
}

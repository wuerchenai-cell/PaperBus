import{useContext,useLayoutEffect,useRef}from'react';import{PaperDisplayContext}from'../reading/PaperDisplayContext';import{packageSourceLabel}from'./package-source-label';
import type{PackagePaperMapRecord}from'../../shared/package-map-api';
import type{SourceLocation}from'../../shared/reading-package-api';

/** A reading projection of existing relations, not a second editable graph. */
export function PackageMapRelations({map,selectedId,onSelect,onOpenSource,sourceBusy=false}:{map:PackagePaperMapRecord;selectedId:string;onSelect:(id:string)=>void;onOpenSource?:(source:SourceLocation)=>void;sourceBusy?:boolean}){
 const displays=useContext(PaperDisplayContext);
 const pane=useRef<HTMLElement>(null),heading=useRef<HTMLHeadingElement>(null),previous=useRef(selectedId);
 useLayoutEffect(()=>{
  if(previous.current!==selectedId){
   if(pane.current)pane.current.scrollTop=0;
   heading.current?.focus({preventScroll:true});
  }
  previous.current=selectedId;
 },[selectedId]);
 const selected=map.graph.nodes.find(node=>node.id===selectedId),linked=map.graph.edges.filter(edge=>edge.source===selectedId||edge.target===selectedId);
 return<section ref={pane} className="pb-map-relations nodrag nowheel nopan" aria-label="概念关系阅读">
  <p className="pb-map-reading-intro">这张图用于梳理概念和论据的关系。点相邻概念追读理由，用返回箭头沿原路退回；需要对象结构或推导时，请结合细读、原图或交互讲解。</p><h3 ref={heading} tabIndex={-1}>{selected?.label}</h3>
  {linked.length?linked.map(edge=>{const from=map.graph.nodes.find(n=>n.id===edge.source),to=map.graph.nodes.find(n=>n.id===edge.target);if(!from||!to)return null;return<article className="pb-map-relation" data-kind={edge.kind} key={edge.id}>
   <div className="pb-map-relation-path"><button type="button" aria-label={'阅读概念：'+from.label} onClick={()=>onSelect(from.id)}>{from.label}</button><span aria-hidden="true">{edge.kind==='related'?'—':edge.kind==='contradicts'?'≠':'→'}</span><button type="button" aria-label={'阅读概念：'+to.label} onClick={()=>onSelect(to.id)}>{to.label}</button></div>
   <small>{edge.kind==='supports'?'支持关系':edge.kind==='contradicts'?'矛盾关系':'关联关系'}</small><p>{edge.reason}</p>
   {edge.sources.length>0&&<details><summary>核对这条关系的来源</summary><ul>{edge.sources.map((source,index)=>{const locator=source.locator,label=packageSourceLabel(source,map,displays);return<li key={index}>{onOpenSource?<button type="button" disabled={sourceBusy} onClick={()=>onOpenSource(source)}>{label} ↗</button>:<span>{label}</span>}{source.excerpt&&<blockquote>{source.excerpt}</blockquote>}</li>;})}</ul></details>}
  </article>;}):<p>这个概念尚未提供关系说明。可以用总览图定位，并对照原文或细读；软件不会自动补造关系。</p>}
 </section>;
}

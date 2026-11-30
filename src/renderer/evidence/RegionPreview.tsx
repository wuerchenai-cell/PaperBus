import{useContext,useEffect,useRef,useState}from'react';
import type * as PdfJs from'pdfjs-dist';
import type{EvidenceRecord}from'../../shared/evidence-api';import type{PaperAsset}from'../../shared/workspace-api';
import{sourceAnchorForView}from'./source-view';import{anchorRectToCssRect,type AnchorRect,type PdfViewportGeometry}from'../tools/pdf-geometry';import{ToolVisibilityContext}from'../tools/tool-visibility';import'./region-preview.css';
// Reserve a slot before waking a waiter: many cards must not spawn PDF workers at once.
let active=0;const waiting:(()=>void)[]=[];
let renderer:Promise<[typeof PdfJs,{default:string}]>|null=null;
function loadRenderer(){if(!renderer)renderer=Promise.all([import('pdfjs-dist'),import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).catch(error=>{renderer=null;throw error;});return renderer;}
async function bounded(work:()=>Promise<void>){if(active<2&&!waiting.length)active++;else await new Promise<void>(r=>waiting.push(r));try{await work();}finally{const next=waiting.shift();if(next)next();else active--;}}
export function RegionPreview({entry,paper}:{entry:EvidenceRecord;paper:PaperAsset|null}){
 const visible=useContext(ToolVisibilityContext),host=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null),[requested,setRequested]=useState(false),[result,setResult]=useState<{key:string;phase:'loading'|'ready'|'error'}|null>(null);
 const valid=sourceAnchorForView(entry.anchor,paper,entry.anchor.page_index),key=JSON.stringify([entry.id,entry.revision,entry.anchor,paper?.assetId,paper?.sha256]);
 const phase=result?.key===key?result.phase:'idle';
 useEffect(()=>{if(!visible||!valid||!host.current||typeof IntersectionObserver==='undefined')return;const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){setRequested(true);observer.disconnect();}},{rootMargin:'100px'});observer.observe(host.current);return()=>observer.disconnect();},[visible,key]);
 useEffect(()=>{
  if(!requested||!visible||!valid||!paper)return;let dead=false,task:ReturnType<typeof PdfJs.getDocument>|null=null,render:ReturnType<PdfJs.PDFPageProxy['render']>|null=null,disposed=false;const publish=(phase:'loading'|'ready'|'error')=>setResult({key,phase});publish('loading');
  function dispose(){if(disposed)return;disposed=true;render?.cancel();if(task)void task.destroy().catch(()=>{});}
  void bounded(async()=>{try{
   if(dead)return;const bytes=await window.paperbusWorkspace.readAsset(paper.assetId);if(dead)return;
   const[pdfjs,{default:workerUrl}]=await loadRenderer();if(dead)return;pdfjs.GlobalWorkerOptions.workerSrc=workerUrl;
   task=pdfjs.getDocument({data:bytes,isEvalSupported:false});const doc=await task.promise;if(dead)return;if(entry.anchor.page_index>=doc.numPages)throw Error('SOURCE_PAGE_MISSING');const page=await doc.getPage(entry.anchor.page_index+1);if(dead)return;
   const crop={x:page.view[0],y:page.view[1],width:page.view[2]-page.view[0],height:page.view[3]-page.view[1]};
   const geometry=(scale:number):PdfViewportGeometry=>{const v=page.getViewport({scale});return{width:v.width,height:v.height,rotation:v.rotation,transform:v.transform as [number,number,number,number,number,number],crop};};
   const box=(g:PdfViewportGeometry)=>{const rects=entry.anchor.rectangles.map(r=>anchorRectToCssRect(r as AnchorRect,g));if(rects.some(r=>!r))throw Error('SOURCE_RECT_INVALID');return{left:Math.min(...rects.map(r=>r!.left)),top:Math.min(...rects.map(r=>r!.top)),right:Math.max(...rects.map(r=>r!.right)),bottom:Math.max(...rects.map(r=>r!.bottom))};};
   const base=box(geometry(1)),scale=Math.min(2,360/(base.right-base.left),180/(base.bottom-base.top));if(!Number.isFinite(scale)||scale<=0)throw Error('SOURCE_RECT_INVALID');const rect=box(geometry(scale)),surface=document.createElement('canvas');surface.width=Math.max(1,Math.min(360,Math.ceil(rect.right-rect.left-1e-6)));surface.height=Math.max(1,Math.min(180,Math.ceil(rect.bottom-rect.top-1e-6)));const context=surface.getContext('2d');if(!context)throw Error('CANVAS_UNAVAILABLE');
   render=page.render({canvasContext:context,viewport:page.getViewport({scale}),transform:[1,0,0,1,-rect.left,-rect.top],background:'#ffffff'});await render.promise;if(dead||!canvas.current)return;const target=canvas.current;target.width=surface.width;target.height=surface.height;const destination=target.getContext('2d');if(!destination)throw Error('CANVAS_UNAVAILABLE');destination.drawImage(surface,0,0);publish('ready');
  }catch{if(!dead)publish('error');}finally{dispose();}});
  return()=>{dead=true;dispose();};
 },[key,requested,visible]);
 if(entry.anchor.quote)return null;
 return<div className="region-preview nodrag nowheel nopan" ref={host}>
  {!valid?<small role="status">来源不匹配，无法预览</small>:<><canvas ref={canvas} role="img" aria-label={'来源区域预览 · 第'+(entry.anchor.page_index+1)+'页'} data-state={phase} hidden={phase!=='ready'}/>{phase==='idle'&&<button type="button" onClick={()=>setRequested(true)}>预览区域原图</button>}{phase==='loading'&&<small role="status">正在读取区域原图…</small>}{phase==='error'&&<small role="status">区域预览暂不可用，可查看原文</small>}{phase==='ready'&&<small>原件区域 · 无文字识别</small>}</>}
 </div>;
}

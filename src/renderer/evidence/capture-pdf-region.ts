import {SourceAnchorSchema} from '../../shared/evidence-api';import type {EvidenceAnchor} from '../../shared/domain';import {anchorRectToCssRect,type AnchorRect,type PdfViewportGeometry} from '../tools/pdf-geometry';
import type * as PdfJs from 'pdfjs-dist';
/** Render from the SHA-bound original PDF, never from the zoomed screen bitmap. */
export async function capturePdfRegion(input:{anchor:EvidenceAnchor;assetId:string;readAsset:(id:string)=>Promise<Uint8Array>;signal?:AbortSignal}):Promise<Uint8Array>{
 const anchor=SourceAnchorSchema.parse(input.anchor);let task:PdfJs.PDFDocumentLoadingTask|null=null,render:PdfJs.RenderTask|null=null,rejectAbort!:(error:Error)=>void,disposed=false,disposePromise:Promise<void>|undefined;
 const dispose=()=>{if(disposed)return disposePromise;disposed=true;render?.cancel();if(task)disposePromise=task.destroy().catch(()=>{});return disposePromise;};
 const interrupted=new Promise<never>((_,reject)=>{rejectAbort=reject;}),cancel=()=>{void dispose();rejectAbort(Error('已取消区域图片处理，原文与笔记保持。'));};
 const check=()=>{if(input.signal?.aborted)throw Error('已取消区域图片处理。');};check();input.signal?.addEventListener('abort',cancel,{once:true});
 try{
  const bytes=new Uint8Array(await Promise.race([input.readAsset(input.assetId),interrupted]));check();
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');if(digest!==anchor.asset_sha256)throw Error('原件 SHA 与选区不一致，未截取其他文件。');
  const[pdfjs,{default:worker}]=await Promise.all([import('pdfjs-dist'),import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);check();pdfjs.GlobalWorkerOptions.workerSrc=worker;
  task=pdfjs.getDocument({data:bytes,isEvalSupported:false});const doc=await Promise.race([task.promise,interrupted]);check();if(anchor.page_index>=doc.numPages)throw Error('选区页码不在原件中。');const page=await Promise.race([doc.getPage(anchor.page_index+1),interrupted]);check();
  const geometry=(scale:number):PdfViewportGeometry=>{const v=page.getViewport({scale});return{width:v.width,height:v.height,rotation:v.rotation,transform:v.transform as [number,number,number,number,number,number],crop:{x:page.view[0],y:page.view[1],width:page.view[2]-page.view[0],height:page.view[3]-page.view[1]}};};
  const box=(g:PdfViewportGeometry)=>{const rects=anchor.rectangles.map(rect=>anchorRectToCssRect(rect as AnchorRect,g));if(rects.some(rect=>!rect))throw Error('选区坐标无法映射到原件。');return{left:Math.min(...rects.map(rect=>rect!.left)),top:Math.min(...rects.map(rect=>rect!.top)),right:Math.max(...rects.map(rect=>rect!.right)),bottom:Math.max(...rects.map(rect=>rect!.bottom))};};
  const base=box(geometry(1)),width=base.right-base.left,height=base.bottom-base.top,scale=Math.min(3,4000/width,4000/height,Math.sqrt(4_000_000/(width*height)));if(!Number.isFinite(scale)||scale<=0)throw Error('选区大小无效。');const rect=box(geometry(scale)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.ceil(rect.right-rect.left-1e-6));canvas.height=Math.max(1,Math.ceil(rect.bottom-rect.top-1e-6));const context=canvas.getContext('2d');if(!context)throw Error('当前环境无法生成区域图片。');
  render=page.render({canvasContext:context,viewport:page.getViewport({scale}),transform:[1,0,0,1,-rect.left,-rect.top],background:'#ffffff'});await Promise.race([render.promise,interrupted]);check();
  const blob=await Promise.race([new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error('区域图片编码未完成。')),'image/png')),interrupted]);check();if(blob.size>20*1024*1024)throw Error('区域图片过大，请缩小选区。');const result=new Uint8Array(await blob.arrayBuffer());check();return result;
 }finally{input.signal?.removeEventListener('abort',cancel);await dispose();}
}

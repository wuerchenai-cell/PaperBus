/** 解析适配器：小而可替换的合同。两个生产实现：
 * 1) LocalDefaultAdapter —— pdfjs 文字层真实提取（第一层原页文字；纯布局层做双栏分栏、同位叠印去重与
 *    词边界保真；表/公式/图注仍为线性文本，不冒充结构化；未定位块 kind='unplaced'/bbox=null）；
 * 2) OfflineImportAdapter —— 受验证的离线结果导入（必须带解析器 id/版本/来源说明，绝不冒称本机运行）。
 * 测试替身不作为生产解析器使用。扫描页不下载模型、不做假识别；无可靠本地 OCR 即保持未启用。 */
import path from 'node:path';
import fs from 'node:fs';
import{digest}from'../store/storage-io';
import{layoutPage,type LayoutTextItem}from'./layout-engine';
import type{ParseBlock}from'../../shared/parse-api';
import{OfflinePayloadSchema}from'../../shared/parse-api';
export interface AdapterResult{blocks:ParseBlock[];coveredPages:number[];pageCount:number;pageTexts:string[];failureReason?:string}
export interface ParseAdapter{
 readonly kind:'local_default'|'offline_import';
 readonly id:string;readonly version:string;
 configDigest(config:unknown):string;
 run(assetBytes:Uint8Array,config:unknown,shouldCancel:()=>boolean):Promise<AdapterResult>;
}

export interface PdfjsResources {
 readonly cmapsDir: string;
 readonly fontsDir: string;
 readonly root: string;
}

export function resolvePdfjsResources(customRoot?: string): PdfjsResources | null {
 const candidates: string[] = [];
 if (customRoot) {
  candidates.push(customRoot);
  candidates.push(path.join(customRoot, 'app.asar.unpacked', 'node_modules', 'pdfjs-dist'));
  candidates.push(path.join(customRoot, 'node_modules', 'pdfjs-dist'));
 }
 if (typeof process !== 'undefined' && (process as unknown as { resourcesPath?: string }).resourcesPath) {
  const resPath = (process as unknown as { resourcesPath: string }).resourcesPath;
  candidates.push(path.join(resPath, 'app.asar.unpacked', 'node_modules', 'pdfjs-dist'));
  candidates.push(path.join(resPath, 'node_modules', 'pdfjs-dist'));
  candidates.push(path.join(resPath, 'pdfjs-dist'));
 }
 try {
  const pkgPath = require.resolve('pdfjs-dist/package.json');
  candidates.push(path.dirname(pkgPath));
 } catch {
  // ignore resolve error
 }
 if (typeof __dirname !== 'undefined') {
  candidates.push(path.resolve(__dirname, '../../../node_modules/pdfjs-dist'));
  candidates.push(path.resolve(__dirname, '../../node_modules/pdfjs-dist'));
 }
 if (typeof process !== 'undefined' && typeof process.cwd === 'function') {
  candidates.push(path.resolve(process.cwd(), 'node_modules/pdfjs-dist'));
 }

 for (const root of candidates) {
  try {
   const cmaps = path.join(root, 'cmaps');
   const fonts = path.join(root, 'standard_fonts');
   if (fs.existsSync(cmaps) && fs.existsSync(fonts)) {
    const testCmap = path.join(cmaps, 'UniGB-UTF16-H.bcmap');
    const testFont = path.join(fonts, 'FoxitFixed.pfb');
    if (fs.existsSync(testCmap) && fs.existsSync(testFont)) {
     return {
      cmapsDir: cmaps.endsWith(path.sep) ? cmaps : cmaps + path.sep,
      fontsDir: fonts.endsWith(path.sep) ? fonts : fonts + path.sep,
      root
     };
    }
   }
  } catch {
   // ignore candidate read error
  }
 }
 return null;
}

export class LocalDefaultAdapter implements ParseAdapter{
 readonly kind='local_default'as const;readonly id='pdfjs-text';readonly version='1.0.5';
 configDigest(){return digest('pdfjs-text@1.0.5:center-crossing-sparse-column-aware-dedupe-word-boundary:local-cmap-standard-fonts');}
 async run(assetBytes:Uint8Array,_config:unknown,shouldCancel:()=>boolean):Promise<AdapterResult>{
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const resources = resolvePdfjsResources();
  const docParams: Record<string, unknown> = {
   data: assetBytes.slice(),
   useSystemFonts: false,
   isEvalSupported: false,
   disableFontFace: true
  };
  if (resources) {
   docParams.cMapUrl = resources.cmapsDir;
   docParams.cMapPacked = true;
   docParams.standardFontDataUrl = resources.fontsDir;
  }
  const doc=await pdfjs.getDocument(docParams as any).promise;
  const pageCount=doc.numPages,blocks:ParseBlock[]=[],pageTexts:string[]=[],coveredPages:number[]=[];
  let order=0;
  try{
  for(let pageIndex=0;pageIndex<pageCount;pageIndex++){
   if(shouldCancel())throw Object.assign(new Error('PARSE_CANCELLED'),{code:'PARSE_CANCELLED'});
   const page=await doc.getPage(pageIndex+1);
   const viewport=page.getViewport({scale:1});
   const content=await page.getTextContent();
   const items:LayoutTextItem[]=[],unplacedTexts:string[]=[];
   for(const item of content.items as unknown as{str?:string;transform?:number[];width?:number;height?:number;fontName?:string}[]){
    const str=item.str??'';if(!str)continue;
    const transform=item.transform;
    if(!transform||transform.length<6){if(str.trim()){unplacedTexts.push(str);blocks.push({order:order++,page_index:pageIndex,kind:'unplaced',text:str.slice(0,8000),bbox:null});}continue;}
    const x=transform[4],y=transform[5],height=Math.abs(item.height??Math.hypot(transform[2],transform[3])),width=item.width??0;
    if(![x,y,height,width].every(Number.isFinite)||height<=0||width<0||Math.abs(transform[1])>0.01||Math.abs(transform[2])>0.01||page.rotate!==0){if(str.trim()){unplacedTexts.push(str);blocks.push({order:order++,page_index:pageIndex,kind:'unplaced',text:str.slice(0,8000),bbox:null});}continue;}
    items.push({str,x,y,width,height,font:item.fontName??null});
   }
   const layout=layoutPage(items,viewport.width,viewport.height);
   for(const block of layout.blocks)blocks.push({order:order++,page_index:pageIndex,kind:block.kind,text:block.text,bbox:block.bbox});
   const pageText=[layout.pageText,...unplacedTexts].filter(Boolean).join('\n');
   pageTexts.push(pageText);
   if(items.length||unplacedTexts.length)coveredPages.push(pageIndex);
   await page.cleanup();
  }
  if(!coveredPages.length)throw Object.assign(new Error('本机文字层为空（NO_TEXT_LAYER）：可能是扫描/图片页；未进行 OCR，旧解析保持可读。'),{code:'NO_TEXT_LAYER'});
  return{blocks,coveredPages,pageCount,pageTexts};
  }finally{await doc.destroy();}
 }
}
export class OfflineImportAdapter implements ParseAdapter{
 readonly kind='offline_import'as const;readonly id='offline-import';readonly version='1.0.0';
 configDigest(config:unknown){return config?digest(JSON.stringify(config)):digest('offline-import:empty');}
 async run(_assetBytes:Uint8Array,payload:unknown,shouldCancel:()=>boolean):Promise<AdapterResult>{
  if(shouldCancel())throw Object.assign(new Error('PARSE_CANCELLED'),{code:'PARSE_CANCELLED'});
  const parsed=OfflinePayloadSchema.parse(payload);
  const covered=new Set<number>(parsed.blocks.map(b=>b.page_index));
  for(let i=0;i<parsed.page_texts.length;i++)if(parsed.page_texts[i].trim())covered.add(i);
  const coveredPages=[...covered].sort((a,b)=>a-b).filter(p=>p<parsed.page_count);
  return{blocks:parsed.blocks.map(b=>({...b,text:b.text.slice(0,8000)})),coveredPages,pageCount:parsed.page_count,pageTexts:parsed.page_texts};
 }
}
export function pageTextSha256List(pageTexts:string[]):string[]{return pageTexts.map(t=>digest(t));}

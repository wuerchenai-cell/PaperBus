/**
 * PPTX writer：pptxgenjs 生成幻灯片容器，再注入 PowerPoint 原生 OMML 公式。
 *
 * PowerPoint 的数学对象位于 `<a14:m><m:oMathPara>…</m:oMathPara></a14:m>`。
 * pptxgenjs 本身不产出数学，因此这里先写占位 run，再在 slide XML 中替换为
 * 可编辑的 OMML（并补声明 a14 / m 命名空间）。不支持的宏进入降级清单。
 */
import PptxGenJS from 'pptxgenjs';
import JSZip from 'jszip';
import { translateTex } from '../omml/tex';
import type { ExportBlock, ExportDiagnostic, ExportDocument, ExportInline } from '../model/types';
import {mathPlaceholder,exportLink} from './content-identity';

export interface PptxAssetProvider {
  get(assetId: string): Buffer | undefined;
}

export interface PptxRenderResult {
  buffer: Buffer;
  diagnostics: ExportDiagnostic[];
  formulaCount: number;
  degradedFormulas: ExportDiagnostic[];
}

interface PendingFormula {
  index: number;
  omml: string;
  latex: string;
}

const SLIDE_BOTTOM = 6.6;

function units(value:string):number{
  let n=0;for(const char of value)n+=char==='\n'?95:char.codePointAt(0)!>0xff?2:1;return n;
}
function parts(inlines:ExportInline[],limit=900):ExportInline[][]{
  const chunks:ExportInline[][]=[];let current:ExportInline[]=[],used=0;
  const flush=()=>{if(current.length){chunks.push(current);current=[];used=0;}};
  const bounded=inlines.map(inline=>inline.kind==='evidence'&&units(inline.label)+8>limit?{kind:'text' as const,text:'[来源:'+inline.label+']'}:inline);
  for(const inline of bounded){
    if(inline.kind==='text'||inline.kind==='link'){
      let text='';const push=()=>{if(text){current.push({...inline,text});text='';}};
      for(const char of inline.text){const cost=units(char);if(used+cost>limit&&used){push();flush();}text+=char;used+=cost;}push();
    }else{const cost=inline.kind==='formula'?Math.min(180,units(inline.latex)):units(inline.label)+8;if(used+cost>limit&&current.length)flush();current.push(inline);used+=cost;}
  }
  flush();return chunks.length?chunks:[[]];
}
function textHeight(inlines:ExportInline[],fontSize=16):number{
  const count=inlines.reduce((n,inline)=>n+(inline.kind==='formula'?Math.min(180,units(inline.latex)):inline.kind==='evidence'?units(inline.label)+8:units(inline.text)),0);
  const capacity=fontSize===24?65:fontSize===20?78:95;
  return Math.max(.8,Math.ceil(count/capacity)*fontSize/72*1.25+.15);
}

function textRuns(
  inlines: ExportInline[],
  pending: PendingFormula[],
  diagnostics: ExportDiagnostic[],
  placeholder:(index:number)=>string,
): PptxGenJS.TextProps[] {
  const runs: PptxGenJS.TextProps[] = [];
  for (const inline of inlines) {
    if (inline.kind === 'text') {
      const options: Record<string, unknown> = { fontSize: 16 };
      if (inline.marks) {
        if (inline.marks.includes('bold')) options.bold = true;
        if (inline.marks.includes('italic')) options.italic = true;
        if (inline.marks.includes('underline')) options.underline = { style: 'sng' };
        if (inline.marks.includes('strike')) options.strike='sngStrike';
        if (inline.marks.includes('code')) options.fontFace='Consolas';
      }
      runs.push({ text: inline.text, options } as PptxGenJS.TextProps);
    } else if (inline.kind === 'link') {
      const link=exportLink(inline,diagnostics),marks=inline.marks??[];
      runs.push({text:link.text,options:{fontSize:16,...(link.url?{color:'0563C1',underline:{style:'sng' as const},hyperlink:{url:link.url}}:{}),...(marks.includes('bold')?{bold:true}:{}),...(marks.includes('italic')?{italic:true}:{}),...(marks.includes('underline')?{underline:{style:'sng' as const}}:{}),...(marks.includes('strike')?{strike:'sngStrike' as const}:{}),...(marks.includes('code')?{fontFace:'Consolas'}:{})}});
    } else if (inline.kind === 'evidence') {
      runs.push({ text: `[来源:${inline.label}]`, options: { fontSize: 12, color: '555555' } });
    } else {
      const index = pending.length;
      const translation = translateTex(inline.latex);
      if (!translation.ok) {
        for (const d of translation.diagnostics) {
          diagnostics.push({ code: 'formula-degraded', severity: 'warn', detail: `${d.code}: ${d.detail}`, latex: inline.latex });
        }
      }
      pending.push({ index, omml: translation.omml, latex: inline.latex });
      runs.push({ text: placeholder(index), options: { fontSize: 16 } });
    }
  }
  return runs;
}

export async function renderPptx(doc: ExportDocument, assets: PptxAssetProvider): Promise<PptxRenderResult> {
  const placeholder=mathPlaceholder(doc);
  const diagnostics: ExportDiagnostic[] = [...doc.diagnostics];
  const pending: PendingFormula[] = [];
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'PaperBus office-export';
  pptx.title = doc.meta.title;

  const titleSlide = pptx.addSlide();
  titleSlide.addText(doc.meta.title, { x: 0.6, y: 2.2, w: 11.8, h: 1.2, fontSize: 32, bold: true });
  titleSlide.addText(`note=${doc.meta.noteId}  revision=${doc.meta.revision}  frozenAt=${doc.meta.frozenAt}`, {
    x: 0.6, y: 3.5, w: 11.8, h: 0.6, fontSize: 12, color: '666666',
  });

  let slide = pptx.addSlide();
  let y = 0.5;

  const ensure = (height: number): void => {
    if (y + height > SLIDE_BOTTOM) {
      slide = pptx.addSlide();
      y = 0.5;
    }
  };

  const addBlock = (block: ExportBlock): void => {
    switch (block.kind) {
      case 'heading': {
        addBlock({kind:'paragraph',headingLevel:block.level,inlines:[{kind:'text',text:block.text}]});
        break;
      }
      case 'paragraph': {
        const fontSize=block.headingLevel?(block.headingLevel===1?24:20):16;
        for(const chunk of parts(block.inlines,fontSize===24?700:fontSize===20?850:900)){
          const height=textHeight(chunk,fontSize);ensure(height);
          const runs=textRuns(chunk,pending,diagnostics,placeholder).map(run=>({...run,options:{...run.options,...(block.headingLevel?{fontSize,bold:true}:{}),...(block.quote?{italic:true}:{})}}));
          slide.addText(runs,{x:block.quote?.8:.5,y,w:block.quote?11.7:12,h:height,valign:'top'});y+=height+.1;
        }
        break;
      }
      case 'formula-display': {
        ensure(0.9);
        const index = pending.length;
        const translation = translateTex(block.latex);
        if (!translation.ok) {
          for (const d of translation.diagnostics) {
            diagnostics.push({ code: 'formula-degraded', severity: 'warn', detail: `${d.code}: ${d.detail}`, latex: block.latex });
          }
        }
        pending.push({ index, omml: translation.omml, latex: block.latex });
        slide.addText(placeholder(index), { x: 1.5, y, w: 10, h: 0.9, fontSize: 20, align: 'center' });
        y += 1.0;
        break;
      }
      case 'image': {
        const data = assets.get(block.assetId);
        if (!data) {
          diagnostics.push({ code: 'image-asset-unavailable', severity: 'error', detail: `无法解析图片资产 ${block.assetId}` });
          break;
        }
        const ratio=block.width>0&&block.height>0?block.width/block.height:1.5,width=Math.min(2.4,1.6*ratio),height=Math.min(1.6,2.4/ratio);
        ensure(height);
        const prefix = block.mediaType === 'image/jpeg' ? 'image/jpeg;base64,' : 'image/png;base64,';
        slide.addImage({ data: prefix + data.toString('base64'), x: 0.5, y, w:width, h:height });
        y += height+.2;
        if(block.caption)addBlock({kind:'paragraph',inlines:[{kind:'text',text:block.caption,marks:['italic']}]});
        break;
      }
      case 'list': {
        const level = Math.min(8, block.level ?? 0);
        block.items.forEach((item,i)=>{
          const prefix=block.ordered?`${i+(block.start??1)}. `:'• ',content:ExportInline[]=block.inlineItems?.[i]?[{kind:'text',text:prefix},...block.inlineItems[i]]:[{kind:'text',text:prefix+item}];
          for(const chunk of parts(content)){
            const height=textHeight(chunk);ensure(height);
            slide.addText(textRuns(chunk,pending,diagnostics,placeholder),{x:.6+.3*level,y,w:12-.3*level,h:height,valign:'top'});y+=height+.1;
          }
        });
        break;
      }
      case 'quote':
      case 'code': {
        for(const chunk of parts([{kind:'text',text:block.text,marks:block.kind==='code'?['code']:['italic']}])){
          const height=textHeight(chunk);ensure(height);
          slide.addText(textRuns(chunk,pending,diagnostics,placeholder),{x:.8,y,w:11.6,h:height,valign:'top'});y+=height+.1;
        }
        break;
      }
      default:
        diagnostics.push({ code: 'unsupported-block', severity: 'warn', detail: '未支持的块类型' });
    }
  };

  for (const block of doc.blocks) addBlock(block);

  const raw = await pptx.write({ outputType: 'nodebuffer' });
  const buffer = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
  const zip = await JSZip.loadAsync(buffer);
  const slideNames = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/(\d+)/)?.[1]) - Number(b.match(/(\d+)/)?.[1]));

  for (const name of slideNames) {
    const slideFile = zip.file(name);
    if (!slideFile) continue;
    let xml = await slideFile.async('string');
    const used = pending.filter((f) => xml.includes(`<a:t>${placeholder(f.index)}</a:t>`));
    if (used.length === 0) continue;
    if (!/xmlns:a14=/.test(xml)) {
      xml = xml.replace(/<p:sld\b/, '<p:sld xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"');
    }
    for (const f of used) {
      const pattern = new RegExp(`<a:r>(?:(?!</a:r>)[\\s\\S])*?<a:t>${placeholder(f.index)}</a:t>[\\s\\S]*?</a:r>`);
      const replacement = `<a14:m><m:oMathPara>${f.omml}</m:oMathPara></a14:m>`;
      if (!pattern.test(xml)) {
        diagnostics.push({ code: 'omml-anchor-missing', severity: 'error', detail: `未找到 PPTX 公式占位 run ${placeholder(f.index)}` });
        continue;
      }
      xml = xml.replace(pattern, () => replacement);
    }
    zip.file(name, xml);
  }

  const finalBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const degradedFormulas = diagnostics.filter((d) => d.code === 'formula-degraded');
  return { buffer: finalBuffer, diagnostics, formulaCount: pending.length, degradedFormulas };
}

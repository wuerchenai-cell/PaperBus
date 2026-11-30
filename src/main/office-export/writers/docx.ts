/**
 * DOCX writer：用 docx 生成 OOXML 容器，再注入真正可编辑的 OMML 公式。
 *
 * 公式路径：paperbus 笔记里的 TeX → translateTex() → <m:oMath> → 替换生成文档里的
 * 占位 run / 段落。这样公式是原生 Office 数学对象，不是图片。
 * 不支持的宏会进入 diagnostics（degradedFormulas），并保留原 LaTeX。
 */
import {
  AlignmentType,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  TextRun,
  type ParagraphChild,
} from 'docx';
import JSZip from 'jszip';
import { translateTex, type TexTranslation } from '../omml/tex';
import { escapeXml } from '../omml/builders';
import type { ExportBlock, ExportDiagnostic, ExportDocument, ExportInline } from '../model/types';
import {mathPlaceholder,exportLink} from './content-identity';

export interface AssetProvider {
  get(assetId: string): Buffer | undefined;
}

export interface DocxRenderResult {
  buffer: Buffer;
  diagnostics: ExportDiagnostic[];
  formulaCount: number;
  degradedFormulas: ExportDiagnostic[];
}

interface PendingFormula {
  index: number;
  omml: string;
  display: boolean;
  number?: string;
  latex: string;
}


const HEADING_BY_LEVEL: Record<number, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
  1: HeadingLevel.HEADING_1,
  2: HeadingLevel.HEADING_2,
  3: HeadingLevel.HEADING_3,
  4: HeadingLevel.HEADING_4,
  5: HeadingLevel.HEADING_5,
  6: HeadingLevel.HEADING_6,
};

function headingLevel(level: number): (typeof HeadingLevel)[keyof typeof HeadingLevel] {
  return HEADING_BY_LEVEL[level] ?? HeadingLevel.HEADING_1;
}

function mathInline(latex: string, index: number, pending: PendingFormula[], diagnostics: ExportDiagnostic[],placeholder:(index:number)=>string): TextRun {
  const translation: TexTranslation = translateTex(latex);
  if (!translation.ok) {
    for (const d of translation.diagnostics) {
      diagnostics.push({ code: 'formula-degraded', severity: 'warn', detail: `${d.code}: ${d.detail}`, latex });
    }
  }
  pending.push({ index, omml: translation.omml, display: false, latex });
  return new TextRun(placeholder(index));
}

const markOptions = (marks?: string[]): Record<string, unknown> => {
  const options: Record<string, unknown> = {};
  if (!marks) return options;
  if (marks.includes('bold')) options.bold = true;
  if (marks.includes('italic')) options.italics = true;
  if (marks.includes('underline')) options.underline = {};
  if (marks.includes('strike')) options.strike = true;
  if (marks.includes('code')) options.font = 'Consolas';
  return options;
};

function writtenText(text:string,options:Record<string,unknown>={}):TextRun[]{
  return text.split(/\r\n|\r|\n/).map((line,index)=>new TextRun({text:line,...options,...(index?{break:1}:{})}));
}

function inlineToRuns(
  inlines: ExportInline[],
  pending: PendingFormula[],
  diagnostics: ExportDiagnostic[],
  placeholder:(index:number)=>string,
): ParagraphChild[] {
  const runs: ParagraphChild[] = [];
  for (const inline of inlines) {
    if (inline.kind === 'text') {
      runs.push(...writtenText(inline.text,markOptions(inline.marks)));
    } else if (inline.kind === 'link') {
      const link=exportLink(inline,diagnostics),children=writtenText(link.text,{...(link.url?{color:'0563C1',underline:{}}:{}),...markOptions(inline.marks)});
      if(link.url)runs.push(new ExternalHyperlink({link:link.url,children}));else runs.push(...children);
    } else if (inline.kind === 'evidence') {
      runs.push(new TextRun({ text: `[来源:${inline.label}]`, superScript: true }));
    } else {
      const index = pending.length;
      runs.push(mathInline(inline.latex, index, pending, diagnostics,placeholder));
    }
  }
  return runs;
}

export async function renderDocx(doc: ExportDocument, assets: AssetProvider): Promise<DocxRenderResult> {
  const placeholder=mathPlaceholder(doc);
  const diagnostics: ExportDiagnostic[] = [...doc.diagnostics];
  const pending: PendingFormula[] = [];
  const children: Paragraph[] = [];

  const pushBlock = (block: ExportBlock): void => {
    switch (block.kind) {
      case 'heading':
        children.push(new Paragraph({ heading: headingLevel(block.level), children: writtenText(block.text) }));
        break;
      case 'paragraph':
        children.push(new Paragraph({...(block.headingLevel?{heading:headingLevel(block.headingLevel)}:{}),...(block.quote?{indent:{left:360}}:{}),children:inlineToRuns(block.inlines,pending,diagnostics,placeholder)}));
        break;
      case 'formula-display': {
        const index = pending.length;
        const translation = translateTex(block.latex);
        if (!translation.ok) {
          for (const d of translation.diagnostics) {
            diagnostics.push({ code: 'formula-degraded', severity: 'warn', detail: `${d.code}: ${d.detail}`, latex: block.latex });
          }
        }
        pending.push({ index, omml: translation.omml, display: true, number: block.number, latex: block.latex });
        children.push(new Paragraph({ children: [new TextRun(placeholder(index))] }));
        break;
      }
      case 'image': {
        const data = assets.get(block.assetId);
        if (!data) {
          diagnostics.push({
            code: 'image-asset-unavailable',
            severity: 'error',
            detail: `无法解析图片资产 ${block.assetId}（sha256=${block.sha256}）`,
          });
          children.push(new Paragraph({ children: [new TextRun(`[缺失图片:${block.assetId}]`)] }));
          break;
        }
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [
              new ImageRun({
                type: block.mediaType === 'image/jpeg' ? 'jpg' : 'png',
                data,
                transformation: { width: block.width, height: block.height },
              }),
            ],
          }),
        );
        if (block.caption) {
          children.push(new Paragraph({ alignment: AlignmentType.CENTER, children: writtenText(block.caption,{italics:true}) }));
        }
        break;
      }
      case 'list':
        block.items.forEach((item, i) => {
          const text = block.ordered ? `${i + (block.start ?? 1)}. ${item}` : item;
          const runs=block.inlineItems?.[i]?inlineToRuns([...(block.ordered?[{kind:'text' as const,text:`${i+(block.start??1)}. `}]:[]),...block.inlineItems[i]],pending,diagnostics,placeholder):writtenText(text);
          children.push(
            block.ordered
              ? new Paragraph({ indent: { left: 360 * ((block.level ?? 0) + 1) }, children:runs })
              : new Paragraph({ bullet: { level: Math.min(8, block.level ?? 0) }, children:runs }),
          );
        });
        break;
      case 'quote':
        children.push(new Paragraph({ indent: { left: 360 }, children: writtenText(block.text,{italics:true}) }));
        break;
      case 'code':
        children.push(new Paragraph({ children: writtenText(block.text,{font:'Consolas'}) }));
        break;
      default:
        diagnostics.push({ code: 'unsupported-block', severity: 'warn', detail: `未支持的块类型` });
    }
  };

  for (const block of doc.blocks) pushBlock(block);

  const document = new Document({
    creator: 'PaperBus office-export',
    title: doc.meta.title,
    description: `note=${doc.meta.noteId} revision=${doc.meta.revision} frozenAt=${doc.meta.frozenAt}`,
    styles: {
      default: {
        document: {
          run: { font: 'SimSun', size: 24 },
        },
      },
    },
    sections: [{ children }],
  });

  const raw = await Packer.toBuffer(document);
  const zip = await JSZip.loadAsync(raw);
  const documentXmlFile = zip.file('word/document.xml');
  if (!documentXmlFile) throw new Error('DOCX 缺少 word/document.xml');
  let xml = await documentXmlFile.async('string');

  for (const formula of pending) {
    const token = escapeXml(placeholder(formula.index));
    if (formula.display) {
      const paragraph = `<w:p><w:r><w:t xml:space="preserve">${token}</w:t></w:r></w:p>`;
      if (!xml.includes(paragraph)) {
        diagnostics.push({ code: 'omml-anchor-missing', severity: 'error', detail: `未找到独立公式占位段落 ${token}` });
        continue;
      }
      const replacement = formula.number
        ? `<w:p><w:pPr><w:tabs><w:tab w:val="center" w:pos="4153"/><w:tab w:val="right" w:pos="8306"/></w:tabs></w:pPr><w:r><w:tab/></w:r>${formula.omml}<w:r><w:tab/><w:t xml:space="preserve">(${escapeXml(formula.number)})</w:t></w:r></w:p>`
        : `<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${formula.omml}</w:p>`;
      xml = xml.replace(paragraph, () => replacement);
    } else {
      const run = `<w:r><w:t xml:space="preserve">${token}</w:t></w:r>`;
      if (!xml.includes(run)) {
        diagnostics.push({ code: 'omml-anchor-missing', severity: 'error', detail: `未找到行内公式占位 run ${token}` });
        continue;
      }
      xml = xml.replace(run, () => formula.omml);
    }
  }

  zip.file('word/document.xml', xml);
  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });

  const degradedFormulas = diagnostics.filter((d) => d.code === 'formula-degraded');
  return { buffer, diagnostics, formulaCount: pending.length, degradedFormulas };
}

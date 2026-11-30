/**
 * 真实 paperbus_ast_v1 → 统一导出模型。
 *
 * 面向 822 桌面组合源的真实规范正文（不是前单自定义结构）：
 *  - 正文：VersionedBody{ ast_format:'paperbus_ast_v1', ast_revision, root }
 *  - marks 无独立槽，位于 attributes.marks（bold/italic/underline/strike/code 逗号串）
 *  - 列表：bullet_list + attributes.list_kind='ordered' + attributes.start
 *  - 公式：formula + node.text(TeX) + attributes.display='inline'|'block'
 *  - 图片：image + asset_id(必填) + asset_sha256(可选) + attributes.media_type/width/height/caption
 *  - 来源：evidence_ref + evidence_id + text(label) + 可选 asset_sha256 / page_*
 *
 * 不支持节点/格式显式诊断，绝不静默漏正文。
 */
import {AST_NODE_TYPES, NOTE_MARKS} from '../../../domain/notes/node-registry';
import {formulaRecognitionNotice} from '../../../domain/export/formula-provenance';
import type {NoteOrigin} from '../../../domain/notes/note-origin';
import type {
  ExportBlock,
  ExportCitation,
  ExportDiagnostic,
  ExportDocument,
  ExportInline,
  ExportSourceRef,
} from './types';

export interface RealAstNode {
  node_type: string;
  text?: string;
  level?: number;
  asset_sha256?: string;
  asset_id?: string;
  evidence_id?: string;
  href?: string;
  attributes?: Record<string, string>;
  children?: RealAstNode[];
}

export interface RealNoteSnapshot {
  origin?:NoteOrigin;
  noteId: string;
  title: string;
  revision: number;
  revisionHash: string;
  body: { ast_format: string; ast_revision: number; root: RealAstNode };
  citations: ExportCitation[];
  frozenAt: string;
  resolvedSources?: ExportSourceRef[];
  sourceDiagnostics?: ExportDiagnostic[];
}

export interface AdapterResult {
  document: ExportDocument;
  /** 致命错误码（如非 paperbus_ast_v1）；非空时调用方必须拒绝导出，不得静默降级。 */
  fatal?: string;
}

const KNOWN_NODES = new Set<string>(AST_NODE_TYPES);
const KNOWN_MARKS = new Set<string>(NOTE_MARKS);

function parseMarks(node: RealAstNode, diags: ExportDiagnostic[], where: string): string[] | undefined {
  const raw = node.attributes?.marks;
  if (!raw) return undefined;
  const marks = raw.split(',').map((m) => m.trim()).filter(Boolean);
  const known: string[] = [];
  for (const m of marks) {
    if (KNOWN_MARKS.has(m)) known.push(m);
    else diags.push({ code: 'unsupported-mark', severity: 'warn', detail: `${where} 未知标记 marks=${m}` });
  }
  return known.length > 0 ? known : undefined;
}

class RealAdapter {
  private readonly blocks: ExportBlock[] = [];
  private readonly sources: ExportSourceRef[] = [];
  private readonly sourceIds=new Set<string>();
  private readonly diags: ExportDiagnostic[] = [];
  private readonly recognizedFormulas=new Set<string>();
  private authoritativeSources=new Map<string,ExportSourceRef>();

  public convert(input: RealNoteSnapshot): AdapterResult {
    if (input.body?.ast_format !== 'paperbus_ast_v1' || !input.body.root) {
      return {
        document: this.emptyDoc(input),
        fatal: 'OFFICE_UNSUPPORTED_BODY_FORMAT',
      };
    }
    this.authoritativeSources=new Map((input.resolvedSources??[]).map(source=>[source.evidenceId,source]));
    this.diags.push(...(input.sourceDiagnostics??[]));
    if(input.origin&&input.origin.kind!=='user')this.blocks.push({kind:'paragraph',inlines:[{kind:'text',text:input.origin.label+(input.origin.model?' · 模型：'+(input.origin.model==='unknown'?'未声明':input.origin.model):'')+'。'+input.origin.detail}]});
    this.walk(input.body.root);
    if(this.recognizedFormulas.size){
      this.blocks.push({kind:'heading',level:1,text:'图片识别公式核对信息'});
      for(const text of this.recognizedFormulas)this.blocks.push({kind:'paragraph',inlines:[{kind:'text',text}]});
    }
    return { document: this.emptyDoc(input) };
  }

  private emptyDoc(input: RealNoteSnapshot): ExportDocument {
    return {
      meta: {
        noteId: input.noteId,
        title: input.title,
        revision: input.revision,
        revisionHash: input.revisionHash,
        frozenAt: input.frozenAt,
      },
      blocks: this.blocks,
      sources: this.sources,
      citations: input.citations,
      diagnostics: this.diags,
    };
  }

  private walk(node: RealAstNode): void {
    const index = this.blocks.length;
    if (!KNOWN_NODES.has(node.node_type)) {
      this.diags.push({ code: 'unsupported-ast-node', severity: 'warn', blockIndex: index, detail: `未知 node_type=${node.node_type}` });
      if (typeof node.text === 'string' && node.text.length > 0) {
        this.blocks.push({ kind: 'paragraph', inlines: [{ kind: 'text', text: node.text }] });
      }
      return;
    }
    switch (node.node_type) {
      case 'doc':
        for (const child of node.children ?? []) this.walk(child);
        return;
      case 'heading':
        if(this.hasStructuredContent(node)){this.paragraph(node,index,{headingLevel:this.headingLevel(node)});return;}
        this.blocks.push({ kind: 'heading', level: this.headingLevel(node), text: this.plainText(node) });
        return;
      case 'paragraph':
        this.paragraph(node,index);
        return;
      case 'text':
        this.blocks.push({ kind: 'paragraph', inlines: [{ kind: 'text', text: String(node.text ?? ''), marks: parseMarks(node, this.diags, `text#${index}`) }] });
        return;
      case 'formula':
        this.recordFormulaSource(node);
        // 顶层 formula 默认按独立公式；attributes.display='inline' 时也按独立块书写（顶层语义即块）
        this.blocks.push({ kind: 'formula-display', latex: String(node.text ?? '') });
        return;
      case 'image':
        this.image(node, index);
        return;
      case 'bullet_list':
        this.list(node);
        return;
      case 'list_item':
        if(this.hasStructuredContent(node)){this.list({node_type:'bullet_list',children:[node]});return;}
        this.blocks.push({ kind: 'list', ordered: false, items: [this.plainText(node)] });
        return;
      case 'blockquote':
        if(node.attributes?.source_kind==='ai_candidate'){
          this.blocks.push({kind:'quote',text:'AI 候选 · 未核验 · 模型：'+(node.attributes.model==='unknown'?'未声明':node.attributes.model??'未声明')+'。原文引用只表示关联出处。'});
          for(const child of node.children??[])this.walk(child);
          return;
        }
        if(this.hasStructuredContent(node)){
          const first=this.blocks.length;for(const child of node.children??[])this.walk(child);
          for(const block of this.blocks.slice(first))if(block.kind==='paragraph')block.quote=true;
          return;
        }
        this.blocks.push({ kind: 'quote', text: this.plainText(node) });
        return;
      case 'code_block':
        this.blocks.push({ kind: 'code', text: node.text ?? this.plainText(node) });
        return;
      case 'evidence_ref':
        this.blocks.push({ kind: 'paragraph', inlines: [this.evidence(node, index)] });
        return;
      case 'link':
        this.blocks.push({ kind: 'paragraph', inlines: [this.link(node,index)] });
        return;
      default:
        this.diags.push({ code: 'unhandled-ast-node', severity: 'warn', blockIndex: index, detail: `节点 ${node.node_type} 未处理` });
    }
  }

  private headingLevel(node: RealAstNode): number {
    const level = Number(node.level);
    if (!Number.isInteger(level) || level < 1 || level > 6) {
      this.diags.push({ code: 'heading-level-clamped', severity: 'warn', detail: `标题 level=${String(node.level)} 越界，按 1 处理` });
      return 1;
    }
    return level;
  }

  private hasStructuredContent(node:RealAstNode):boolean{
    return ['image','formula','evidence_ref','link'].includes(node.node_type)||Boolean(node.attributes?.marks)||(node.node_type==='blockquote'&&node.attributes?.source_kind==='ai_candidate')||(node.children??[]).some(child=>this.hasStructuredContent(child));
  }

  /** Office uses image blocks; split at each image without dropping adjacent runs. */
  private paragraph(node:RealAstNode,index:number,style:{headingLevel?:number;quote?:boolean}={}):void{
    const children=node.children??[];
    if(!children.some(child=>child.node_type==='image')){
      this.blocks.push({kind:'paragraph',inlines:this.inlines(node,index),marks:parseMarks(node,this.diags,`paragraph#${index}`),...style});return;
    }
    let pending:RealAstNode[]=[];
    const flush=()=>{if(pending.length){this.blocks.push({kind:'paragraph',inlines:this.inlines({...node,children:pending},this.blocks.length),marks:parseMarks(node,this.diags,`paragraph#${index}`),...style});pending=[];}};
    for(const child of children){if(child.node_type==='image'){flush();this.image(child,this.blocks.length);}else pending.push(child);}flush();
    this.diags.push({code:'inline-image-as-block',severity:'warn',blockIndex:index,detail:'段落图片按原内容顺序独立排版，前后文字/公式保留；不保证与笔记相同的环绕版式。'});
  }

  private recordFormulaSource(node:RealAstNode):void{
    const notice=formulaRecognitionNotice(node);if(notice)this.recognizedFormulas.add(notice);
  }

  private image(node: RealAstNode, index: number): void {
    const assetId = String(node.asset_id ?? '');
    const sha = String(node.asset_sha256 ?? '');
    const attrs = node.attributes ?? {};
    if (!assetId) {
      this.diags.push({ code: 'image-missing-asset-id', severity: 'error', blockIndex: index, detail: '图片缺少 asset_id，无法绑定来源资产' });
    }
    if (!sha) {
      this.diags.push({ code: 'image-missing-asset-sha', severity: 'warn', blockIndex: index, detail: `图片 ${assetId} 缺少 asset_sha256，导出后无法核对字节` });
    }
    this.blocks.push({
      kind: 'image',
      assetId,
      sha256: sha,
      mediaType: attrs.media_type === 'image/jpeg' ? 'image/jpeg' : 'image/png',
      width: Number(attrs.width) || 120,
      height: Number(attrs.height) || 80,
      caption: attrs.caption,
    });
  }

  private list(node: RealAstNode, level = 0): void {
    const attrs = node.attributes ?? {};
    const ordered = attrs.list_kind === 'ordered';
    const start = Number(attrs.start);
    const first = Number.isInteger(start) && start > 0 ? start : 1;
    const items = (node.children ?? []).filter(c => c.node_type === 'list_item');
    items.forEach((item, index) => {
      let numbered = false;
      let pending: RealAstNode[] = [];
      const flush = (): void => {
        if (!pending.length) return;
        const text = pending.map(child => this.plainText(child)).join('');
        if(pending.some(child=>this.hasStructuredContent(child))){
          const firstBlock=this.blocks.length;for(const child of pending)this.walk(child);
          if(!numbered){
            const firstRich=this.blocks[firstBlock];
            if(firstRich?.kind==='paragraph')this.blocks[firstBlock]={kind:'list',ordered,items:[text],inlineItems:[firstRich.inlines],start:ordered?first+index:undefined,level};
            else this.blocks.splice(firstBlock,0,{kind:'list',ordered,items:[''],start:ordered?first+index:undefined,level});
            numbered=true;
          }
          pending=[];return;
        }
        if (!numbered) {
          this.blocks.push({ kind: 'list', ordered, items: [text], start: ordered ? first + index : undefined, level });
          numbered = true;
        } else {
          // A paragraph after a nested list still belongs to the original item.
          this.blocks.push({ kind: 'paragraph', inlines: [{ kind: 'text', text }] });
        }
        pending = [];
      };
      for (const child of item.children ?? [{ node_type: 'text', text: item.text ?? '' }]) {
        if (child.node_type === 'bullet_list') {
          flush();
          if (!numbered) {
            this.blocks.push({ kind: 'list', ordered, items: [''], start: ordered ? first + index : undefined, level });
            numbered = true;
          }
          this.list(child, level + 1);
        } else if (child.node_type === 'paragraph' && pending.length) {
          flush();
          pending.push(child);
        } else pending.push(child);
      }
      flush();
    });
  }

  private evidence(node: RealAstNode, index: number): ExportInline {
    const evidenceId = String(node.evidence_id ?? '');
    const label = String(node.text ?? evidenceId ?? 'unknown');
    const resolved=this.authoritativeSources.get(evidenceId);
    const sha = resolved?.assetSha256 || (node.asset_sha256 ? String(node.asset_sha256) : undefined);
    if (!evidenceId) {
      this.diags.push({ code: 'evidence-missing-id', severity: 'warn', blockIndex: index, detail: 'evidence_ref 缺少 evidence_id' });
    }
    const source:ExportSourceRef={
      evidenceId: evidenceId || label,
      assetSha256: sha ?? '',
      pageIndex: node.attributes?.page_index ? Number(node.attributes.page_index) : undefined,
      pageLabel: node.attributes?.page_label,
      ...resolved,
      label,
    };
    if(!this.sourceIds.has(source.evidenceId)){this.sourceIds.add(source.evidenceId);this.sources.push(source);}
    return { kind: 'evidence', label, evidenceId: evidenceId || label, assetSha256: sha, pageIndex: source.pageIndex, pageLabel: source.pageLabel };
  }

  private inlines(node: RealAstNode, index: number): ExportInline[] {
    const children = node.children ?? [];
    if (children.length === 0) {
      return [{ kind: 'text', text: String(node.text ?? ''), marks: parseMarks(node, this.diags, `paragraph#${index}`) }];
    }
    const out: ExportInline[] = [];
    for (const child of children) {
      const marks = parseMarks(child, this.diags, `${child.node_type}#${index}`);
      switch (child.node_type) {
        case 'text':
          out.push({ kind: 'text', text: String(child.text ?? ''), marks });
          break;
        case 'link':
          out.push(this.link(child,index));
          break;
        case 'formula':
          this.recordFormulaSource(child);
          out.push({ kind: 'formula', latex: String(child.text ?? '') });
          break;
        case 'evidence_ref':
          out.push(this.evidence(child, index));
          break;
        default:
          this.diags.push({ code: 'unsupported-inline-node', severity: 'warn', blockIndex: index, detail: `段落内未知节点 node_type=${child.node_type}` });
          if (typeof child.text === 'string') out.push({ kind: 'text', text: child.text });
      }
    }
    return out;
  }

  private plainText(node: RealAstNode): string {
    if (node.children && node.children.length > 0) {
      return node.children.map((c) => this.plainText(c)).join('');
    }
    return String(node.text ?? '');
  }

  private link(node:RealAstNode,index:number):ExportInline{
    const marks=[...new Set([...(parseMarks(node,this.diags,`link#${index}`)??[]),...(node.children??[]).flatMap(child=>parseMarks(child,this.diags,`link-label#${index}`)??[])])];
    return{kind:'link',text:node.children?.length?this.plainText(node):String(node.text??node.href??''),href:String(node.href??''),...(marks.length?{marks}:{})};
  }
}

export function noteSnapshotToExportDocument(input: RealNoteSnapshot): AdapterResult {
  return new RealAdapter().convert(input);
}

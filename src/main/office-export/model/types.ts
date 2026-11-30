/**
 * 统一导出模型（office-export 模块内部权威结构）。
 *
 * 由已保存的 paperbus 笔记/来源对象转换而来，供 DOCX/PPTX writer 消费。
 * 冻结字段（noteId/revision/revisionHash/frozenAt/assetSha256）保证导出结果
 * 绑定原快照，导出期间原笔记变化不会悄悄替换输入。
 */

export type ExportInlineKind = 'text' | 'formula' | 'link' | 'evidence';

export interface ExportInlineText {
  kind: 'text';
  text: string;
  /** 真实 AST 的 text marks（attributes.marks）：bold/italic/underline/strike/code。 */
  marks?: string[];
}

export interface ExportInlineLink {
  kind: 'link';
  text: string;
  href: string;
  marks?: string[];
}

export interface ExportInlineFormula {
  kind: 'formula';
  latex: string;
}

/** evidence_ref：正文中的来源回指，写到 Word 脚注/来源表。 */
export interface ExportInlineEvidence {
  kind: 'evidence';
  label: string;
  evidenceId: string;
  assetSha256?: string;
  pageIndex?: number;
  pageLabel?: string;
}

export type ExportInline = ExportInlineText | ExportInlineLink | ExportInlineFormula | ExportInlineEvidence;

export interface ExportBlockHeading {
  kind: 'heading';
  level: number;
  text: string;
}

export interface ExportBlockParagraph {
  kind: 'paragraph';
  inlines: ExportInline[];
  /** 真实 AST paragraph 的 attributes.marks（块级标记）。 */
  marks?: string[];
  headingLevel?: number;
  quote?: boolean;
}

export interface ExportBlockFormulaDisplay {
  kind: 'formula-display';
  latex: string;
  number?: string;
}

export interface ExportBlockImage {
  kind: 'image';
  assetId: string;
  sha256: string;
  mediaType: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
  caption?: string;
  evidenceId?: string;
}

export interface ExportBlockList {
  kind: 'list';
  ordered: boolean;
  items: string[];
  /** Rich content is optional so older plain-string writer callers stay valid. */
  inlineItems?: ExportInline[][];
  /** 真实 AST 的 attributes.start（有序列表起始序号）。 */
  start?: number;
  /** Zero-based nesting depth; independent of the ordered list start. */
  level?: number;
}

export interface ExportBlockQuote {
  kind: 'quote';
  text: string;
}

export interface ExportBlockCode {
  kind: 'code';
  text: string;
}

export type ExportBlock =
  | ExportBlockHeading
  | ExportBlockParagraph
  | ExportBlockFormulaDisplay
  | ExportBlockImage
  | ExportBlockList
  | ExportBlockQuote
  | ExportBlockCode;

export interface ExportSourceRef {
  evidenceId: string;
  assetSha256: string;
  pageIndex?: number;
  pageLabel?: string;
  label: string;
  anchor?: import('../../../shared/domain').EvidenceAnchor;
  paperTitle?: string;
  fileName?: string;
  sourceStatus?: 'available'|'recycled'|'unavailable';
  verification?: 'source_checked'|'unreviewed';
}

export interface ExportCitation {
  id: string;
  type?: string;
  title?: string;
  authors?: string[];
  year?: string;
  venue?: string;
  doi?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  publisher?: string;
  publisherPlace?: string;
  url?: string;
  accessedDate?: string;
}

export interface ExportDiagnostic {
  code: string;
  severity: 'warn' | 'error';
  detail: string;
  blockIndex?: number;
  latex?: string;
}

export interface ExportDocumentMeta {
  noteId: string;
  title: string;
  revision: number;
  revisionHash: string;
  frozenAt: string;
}

export interface ExportDocument {
  meta: ExportDocumentMeta;
  blocks: ExportBlock[];
  sources: ExportSourceRef[];
  citations: ExportCitation[];
  diagnostics: ExportDiagnostic[];
}

/** paperbus 已保存笔记输入（revision 冻结快照）。 */
export interface PaperbusAstNode {
  node_type: string;
  text?: string;
  level?: number;
  asset_id?: string;
  asset_sha256?: string;
  evidence_id?: string;
  href?: string;
  attributes?: Record<string, unknown>;
  children?: PaperbusAstNode[];
}

export interface PaperbusNoteInput {
  noteId: string;
  title: string;
  revision: number;
  revisionHash: string;
  format: string;
  nodes: PaperbusAstNode[];
}

export interface NoteToExportInput {
  note: PaperbusNoteInput;
  citations: ExportCitation[];
  frozenAt: string;
}

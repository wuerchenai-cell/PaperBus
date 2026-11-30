/**
 * 引文/参考文献格式化（内置实现，非 citeproc）。
 *
 * 现行国内默认：GB/T 7714-2015 顺序编码制（numeric）。同时保留“机构明确旧模板”
 * 通道（institution-legacy），由调用方给出模板标识，避免把某次外部建议擅自升为
 * 必交样式。
 *
 * 缺作者/年份/题名/出处/页码时输出待补诊断，绝不编造作者、年份或 DOI。
 */
import type { ExportCitation, ExportDiagnostic } from '../model/types';

export const CITATION_STYLES = {
  'gbt7714-2015-numeric': {
    id: 'gbt7714-2015-numeric',
    processor: 'paperbus-citations-builtin@1',
    version: 'GB/T 7714-2015',
    note: '内置最小实现，非 citeproc-js；用于顺序编码制数字标注。',
  },
  'institution-legacy': {
    id: 'institution-legacy',
    processor: 'paperbus-citations-builtin@1',
    version: 'institution-provided-legacy',
    note: '机构提供的旧模板通道；须由调用方给出模板标识与版本。',
  },
  ieee: {
    id: 'ieee',
    processor: 'paperbus-citations-builtin@1',
    version: 'IEEE Reference Guide',
    note: '内置最小 IEEE 数字顺序实现（非 citeproc-js）；作者/题名/出版信息与标点顺序按 IEEE 参考格式。',
  },
} as const;

export type CitationStyleId = keyof typeof CITATION_STYLES;

const TYPE_MARKERS: Record<string, string> = {
  'article-journal': 'J',
  book: 'M',
  chapter: 'M',
  'paper-conference': 'C',
  thesis: 'D',
  report: 'R',
  webpage: 'EB/OL',
  dataset: 'DS',
  document: 'Z',
};

export interface BibliographyResult {
  style: string;
  processor: string;
  entries: { id: string; order: number; text: string }[];
  diagnostics: ExportDiagnostic[];
}

function authorText(authors: string[] | undefined, style: CitationStyleId): string {
  if (!authors || authors.length === 0) return '';
  if (authors.length <= 3) return authors.join(', ');
  if (style === 'institution-legacy') return `${authors.slice(0, 3).join(', ')}, 等`;
  return `${authors.slice(0, 3).join(', ')}, 等`;
}

function entryFor(citation: ExportCitation, order: number, style: CitationStyleId, diags: ExportDiagnostic[]): string {
  const marker = TYPE_MARKERS[citation.type ?? 'document'] ?? 'Z';
  const required = (value: string | undefined, code: string, detail: string): boolean => {
    if (!value) {
      diags.push({ code, severity: 'warn', detail: `题录 ${citation.id}: ${detail}`, blockIndex: order });
      return false;
    }
    return true;
  };

  const authors = authorText(citation.authors, style);
  required(authors, 'citation-missing-authors', '缺少作者（待补，不编造）');
  const title = citation.title ?? '';
  required(title, 'citation-missing-title', '缺少题名（待补）');
  required(citation.year, 'citation-missing-year', '缺少年份（待补）');

  if (style === 'ieee') {
    if (citation.type === 'webpage' && !citation.url) {
      diags.push({ code: 'citation-missing-url', severity: 'warn', detail: `题录 ${citation.id}: 电子资源缺少 URL（待补）`, blockIndex: order });
    }
    if (citation.type === 'article-journal' && !citation.pages) {
      diags.push({ code: 'citation-missing-pages', severity: 'warn', detail: `题录 ${citation.id}: 期刊文献缺少页码（待补）`, blockIndex: order });
    }
    if (citation.type === 'article-journal' && !citation.venue) {
      diags.push({ code: 'citation-missing-venue', severity: 'warn', detail: `题录 ${citation.id}: 期刊文献缺少刊名（待补）`, blockIndex: order });
    }
    if ((citation.type === 'book' || citation.type === 'chapter') && !citation.publisher) {
      diags.push({ code: 'citation-missing-publisher', severity: 'warn', detail: `题录 ${citation.id}: 专著缺少出版者（待补）`, blockIndex: order });
    }
    return ieeeEntry(citation, order);
  }

  const prefix = `[${order}] ${authors}${authors ? '. ' : ''}${title}`;
  if (style === 'institution-legacy') {
    const venuePart = citation.venue ? ` ${citation.venue},` : '';
    const pages = citation.pages ? `: ${citation.pages}` : '';
    const year = citation.year ?? '';
    return appendLocator(`${prefix}.${venuePart} ${year}${pages}.`, citation).replace(/\s+/g, ' ').trim();
  }

  const parts: string[] = [];
  if (citation.venue) parts.push(citation.venue);
  if (citation.year) parts.push(citation.year);
  if (citation.volume) parts.push(citation.volume + (citation.issue ? `(${citation.issue})` : ''));
  if (citation.publisherPlace || citation.publisher) {
    parts.push([citation.publisherPlace, citation.publisher].filter(Boolean).join(': '));
  }
  let body = `${prefix}[${marker}]`;
  if (parts.length > 0) body += `. ${parts.join(', ')}`;
  if (citation.pages) body += `: ${citation.pages}`;
  body += '.';
  if (citation.type === 'article-journal' && !citation.pages) {
    diags.push({ code: 'citation-missing-pages', severity: 'warn', detail: `题录 ${citation.id}: 期刊文献缺少页码（待补）`, blockIndex: order });
  }
  if (citation.type === 'webpage' && !citation.url) {
    diags.push({ code: 'citation-missing-url', severity: 'warn', detail: `题录 ${citation.id}: 电子资源缺少 URL（待补）`, blockIndex: order });
  }
  if (!citation.venue && citation.type === 'article-journal') {
    diags.push({ code: 'citation-missing-venue', severity: 'warn', detail: `题录 ${citation.id}: 期刊文献缺少刊名（待补）`, blockIndex: order });
  }
  if ((citation.type === 'book' || citation.type === 'chapter') && !citation.publisher) {
    diags.push({ code: 'citation-missing-publisher', severity: 'warn', detail: `题录 ${citation.id}: 专著缺少出版者（待补）`, blockIndex: order });
  }
  return appendLocator(body, citation).replace(/\s+/g, ' ').trim();
}

/** IEEE 作者串（≤6 全列并以 and 连末位；>6 用 et al.）。 */
function ieeeAuthors(authors?: string[]): string {
  if (!authors || authors.length === 0) return '';
  if (authors.length === 1) return authors[0];
  if (authors.length === 2) return authors[0] + ' and ' + authors[1];
  if (authors.length <= 6) return authors.slice(0, -1).join(', ') + ', and ' + authors[authors.length - 1];
  return authors[0] + ' et al.';
}

/** IEEE 参考条目（数字顺序制）。 */
function ieeeEntry(citation: ExportCitation, order: number): string {
  const type = citation.type ?? 'document';
  const authors = ieeeAuthors(citation.authors);
  const title = citation.title ?? '';
  let entry = `[${order}] ` + (authors ? authors + ', ' : '');
  if (type === 'article-journal' || type === 'paper-conference') {
    entry += `"${title}," `;
    if (citation.venue) entry += citation.venue;
    if (citation.volume) entry += `, vol. ${citation.volume}`;
    if (citation.issue) entry += `, no. ${citation.issue}`;
    if (citation.pages) entry += `, pp. ${citation.pages}`;
    if (citation.year) entry += `, ${citation.year}`;
    if (citation.doi) entry += `, doi: ${citation.doi}`;
    entry += '.';
  } else if (type === 'book' || type === 'chapter') {
    entry += `${title}. `;
    const publisher = [citation.publisherPlace, citation.publisher].filter(Boolean).join(': ');
    if (publisher) entry += `${publisher}, `;
    if (citation.year) entry += citation.year;
    if (citation.pages) entry += `, pp. ${citation.pages}`;
    entry += '.';
  } else if (type === 'webpage') {
    entry += `"${title}," ${citation.year ?? ''}. [Online].`;
    if (citation.url) entry += ` Available: ${citation.url}.`;
    if (citation.accessedDate) entry += ` [Accessed: ${citation.accessedDate}].`;
  } else {
    entry += `${title}.`;
    if (citation.year) entry += ` ${citation.year}.`;
  }
  if (citation.doi && !(type === 'article-journal' || type === 'paper-conference')) entry += ` doi: ${citation.doi}.`;
  if (type !== 'webpage' && citation.url) {
    entry += ` [Online]. Available: ${citation.url}`;
    if (citation.accessedDate) entry += ` [Accessed: ${citation.accessedDate}].`;
  }
  return entry.replace(/\s+/g, ' ').trim();
}

function appendLocator(text: string, citation: ExportCitation): string {
  if (citation.doi) text += ` DOI: ${citation.doi}.`;
  if (citation.url) text += ` ${citation.url}`;
  if (citation.accessedDate) text += ` [${citation.accessedDate}]`;
  return text;
}

/** 按首次出现顺序生成参考文献表（顺序编码制）。 */
export function formatBibliography(
  citations: ExportCitation[],
  style: CitationStyleId = 'gbt7714-2015-numeric',
): BibliographyResult {
  const diagnostics: ExportDiagnostic[] = [];
  const seen = new Map<string, number>();
  const entries: BibliographyResult['entries'] = [];
  for (const citation of citations) {
    if (seen.has(citation.id)) continue;
    const order = seen.size + 1;
    seen.set(citation.id, order);
    entries.push({ id: citation.id, order, text: entryFor(citation, order, style, diagnostics) });
  }
  const meta = CITATION_STYLES[style];
  return { style: meta.id, processor: meta.processor, entries, diagnostics };
}

/** 生成文内数字标注（[n] 或 [n-s]）。 */
export function inlineMarker(citationId: string, order: number, orderEnd?: number): string {
  if (orderEnd && orderEnd !== order) return `[${order}-${orderEnd}]`;
  return `[${order}]`;
}

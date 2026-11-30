import type { Snapshot } from '../store/VaultStore';
import {noteOriginOf} from '../../domain/notes/note-origin';
import { SEARCH_FIELD_LABELS, type SearchCoveragePaper, type SearchField, type SearchKind } from '../../shared/search-api';

export interface SearchDoc {
  docId: string;
  kind: SearchKind;
  field: SearchField;
  title: string;
  body: string;
  normalized: string;
  entityId: string;
  entityRevision: number;
  paperId: string | null;
  paperVersionId: string | null;
  assetSha256: string | null;
  noteId: string | null;
  parseId: string | null;
  goalId: string | null;
  dossierId: string | null;
  pageIndex: number | null;
  pageLabel: string | null;
  rectJson: string | null;
  verification: string;
  fieldRank: number;
  metaJson: string;
  contentHash: string;
}
export interface PageMetrics { width: number; height: number; rotation: number }
export type PageMetricsByVersion = Record<string, PageMetrics[]>;

const FIELD_RANK: Record<SearchField, number> = { title: 0, note_title: 1, goal_title: 2, dossier_title: 3, authors: 4, note_body: 5, goal_question: 6, dossier_description: 7, parse_text: 8, year: 9, venue: 10, doi: 11 };
const active = (entity: any) => entity && entity.lifecycle === 'active';
const str = (value: unknown): string => typeof value === 'string' ? value : '';
const arr = (value: unknown): string[] => Array.isArray(value) ? value.filter(item => typeof item === 'string') : [];

// Folding ASCII case and width preserves UTF-16 length. Both the index and
// its display excerpt use the same NFC text and collapsed whitespace.
export function searchDisplayText(value: string): string {
  return value.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/** NFC + fullwidth ASCII→ASCII + whitespace collapse + ASCII lowercase. τ≠t, no LaTeX alias folding. */
export function normalizeSearchText(value: string): { text: string; applied: string[] } {
  const applied: string[] = ['NFC', 'fullwidth_ascii_to_ascii', 'whitespace_collapsed', 'ascii_lowercase'];
  let text = searchDisplayText(value);
  let fullwidth = value.includes('　'), lower = false;
  const chars: string[] = [];
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (code >= 0xff01 && code <= 0xff5e) { chars.push(String.fromCodePoint(code - 0xfee0)); fullwidth = true; }
    else if (code >= 0x41 && code <= 0x5a) { chars.push(char); lower = true; }
    else chars.push(char);
  }
  text = chars.join('').replace(/[A-Z]/g, char => { lower = true; return char.toLowerCase(); });
  return { text, applied: applied.filter(name => name === 'NFC' || name === 'whitespace_collapsed' || (name === 'fullwidth_ascii_to_ascii' ? fullwidth : lower)) };
}

function bodyText(body: unknown): string {
  const out: string[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const record = node as {text?:unknown;children?:unknown;node_type?:unknown;attributes?:{source_kind?:unknown};source_kind?:unknown;ai_provenance?:unknown};
    if(record.node_type==='aiBlock'||record.node_type==='ai_block'||record.source_kind==='ai_candidate'||record.attributes?.source_kind==='ai_candidate'||record.ai_provenance)return;
    if (typeof record.text === 'string') out.push(record.text);
    if (Array.isArray(record.children)) for (const child of record.children) walk(child);
  };
  walk((body as { root?: unknown })?.root);
  return out.join('').replace(/\s+/g, ' ').trim();
}

function rectsForBlock(bbox: unknown, page: PageMetrics | undefined): [number, number, number, number][] | null {
  if (!page || page.rotation % 360 !== 0) return null;
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(value => typeof value === 'number' && Number.isFinite(value))) return null;
  if (page.width <= 0 || page.height <= 0) return null;
  const [x0, y0, x1, y1] = bbox as number[];
  const rect: [number, number, number, number] = [
    Math.max(0, Math.min(1, x0 / page.width)), Math.max(0, Math.min(1, y0 / page.height)),
    Math.max(0, Math.min(1, x1 / page.width)), Math.max(0, Math.min(1, y1 / page.height)),
  ];
  return rect[0] < rect[2] && rect[1] < rect[3] ? [rect] : null;
}

function doc(fields: Omit<SearchDoc, 'normalized' | 'fieldRank' | 'contentHash' | 'metaJson'> & { meta?: Record<string, unknown> }): SearchDoc {
  const normalized = normalizeSearchText(fields.body).text;
  const metaJson = JSON.stringify(fields.meta ?? {});
  return {
    ...fields,
    normalized,
    fieldRank: FIELD_RANK[fields.field],
    metaJson,
    contentHash: `${fields.entityId}:${fields.entityRevision}:${fields.docId}:${normalized.length}`,
  };
}

type SearchEntity=Snapshot['entities'][string];
type ParsePair={latest?:SearchEntity;parsed?:SearchEntity};
type SearchPaperInput=ParsePair&{version:SearchEntity;paper:SearchEntity;asset:SearchEntity};

function* searchPaperInputs(snapshot: Snapshot):Generator<SearchPaperInput> {
  const {entities}=snapshot;
  const parses=new Map<string,ParsePair>();
  const later=(candidate:SearchEntity,current:SearchEntity|undefined)=>
    !current||String(candidate.created_at).localeCompare(String(current.created_at))>0;
  for(const parse of Object.values(entities)){
    if(!active(parse)||parse.entity_type!=='parse_revision')continue;
    const pair=parses.get(parse.paper_version_id)??{};
    if(later(parse,pair.latest))pair.latest=parse;
    if(parse.parse_status==='parsed'&&later(parse,pair.parsed))pair.parsed=parse;
    parses.set(parse.paper_version_id,pair);
  }
  for(const version of Object.values(entities)){
    if(!active(version)||version.entity_type!=='paper_version')continue;
    const paper=entities[version.paper_id],asset=entities[version.asset_id];
    if(!active(paper)||paper.entity_type!=='paper'||!active(asset)||asset.entity_type!=='asset'||typeof asset.sha256!=='string')continue;
    yield {version,paper,asset,...parses.get(version.id)};
  }
}

function coverageFor({version,latest,parsed}:SearchPaperInput,regionAvailable:boolean): SearchCoveragePaper {
  const parseStatus = (latest?.parse_status ?? version.parse_state ?? 'not_parsed') as SearchCoveragePaper['parseStatus'];
  const coveredPages = Array.isArray(parsed?.covered_pages) ? parsed.covered_pages.filter((n: unknown) => Number.isInteger(n)) as number[] : [];
  const message = parsed
    ? (latest && latest.id !== parsed.id && latest.parse_status !== 'parsed' ? '最新解析失败，使用上一可读解析修订索引。' : coveredPages.length >= Number(version.page_count) ? '文字层已索引。' : `文字层覆盖 ${coveredPages.length}/${version.page_count} 页；未覆盖页不在检索范围。`)
    : (parseStatus === 'failed' ? '最近解析失败/无文字层，未索引正文；零命中不代表全文无此词。' : '尚未成功解析，未索引正文；零命中不代表全文无此词。');
  return {paperVersionId:version.id,fileName:str(version.original_filename),pageCount:Number(version.page_count)||0,parseStatus,latestParseId:latest?.id??null,parsedRevisionId:parsed?.id??null,coveredPages,regionAvailable,message};
}

export function buildSearchCoverage(snapshot:Snapshot):SearchCoveragePaper[]{
  return Array.from(searchPaperInputs(snapshot),paper=>coverageFor(paper,false));
}

function eligibleNote(note:SearchEntity,entities:Snapshot['entities']){
  return note.source_kind!=='ai_candidate'&&noteOriginOf(note as any,id=>entities[id] as any).eligibleForSearch;
}

export function isIndexedNote(note: SearchEntity, entities: Snapshot['entities']): boolean {
  return active(note) && (note.entity_type === 'note' || note.entity_type === 'insight') && eligibleNote(note, entities);
}

export function noteDocuments(note: SearchEntity, sha256: string | undefined): SearchDoc[] {
  const docs: SearchDoc[] = [];
  const noteTitle = str(note.title) || '未命名笔记';
  const noteBody = bodyText(note.body);
  const verification = note.ai_provenance ? `unreviewed:${str(note.ai_provenance.source_kind) || 'ai_candidate'}` : 'user_saved';
  if (noteTitle) docs.push(doc({ docId: `note:${note.id}:title`, kind: 'note', field: 'note_title', title: noteTitle, body: noteTitle, entityId: note.id, entityRevision: Number(note.revision), paperId: null, paperVersionId: note.paper_version_id ?? null, assetSha256: null, noteId: note.id, parseId: null, goalId: note.goal_id ?? null, dossierId: note.dossier_id ?? null, pageIndex: null, pageLabel: null, rectJson: null, verification, meta: { note_sha256: sha256 } }));
  if (noteBody) docs.push(doc({ docId: `note:${note.id}:body`, kind: 'note', field: 'note_body', title: noteTitle, body: noteBody, entityId: note.id, entityRevision: Number(note.revision), paperId: null, paperVersionId: note.paper_version_id ?? null, assetSha256: null, noteId: note.id, parseId: null, goalId: note.goal_id ?? null, dossierId: note.dossier_id ?? null, pageIndex: null, pageLabel: null, rectJson: null, verification }));
  return docs;
}

/** Revalidate ownership and provenance before a previous index can supply hits.
 * Current text can differ, so callers still label any retained hits stale. */
export function retainedSearchSources(snapshot:Snapshot){
  const ids:string[]=[];
  const versions=new Map<string,string>();
  for(const {version,paper,asset,parsed} of searchPaperInputs(snapshot)){
    versions.set(version.id,asset.sha256 as string);
    ids.push(paper.id);
    if(parsed)ids.push(parsed.id);
  }
  for(const item of Object.values(snapshot.entities)){
    if(!active(item))continue;
    if(item.entity_type==='goal'||item.entity_type==='dossier'||
      (item.entity_type==='note'||item.entity_type==='insight')&&eligibleNote(item,snapshot.entities))ids.push(item.id);
  }
  return {ids,versions};
}

export function buildSearchDocuments(snapshot: Snapshot, metrics: PageMetricsByVersion = {}): { docs: SearchDoc[]; coverage: SearchCoveragePaper[] } {
  const entities = snapshot.entities;
  const docs: SearchDoc[] = [];
  const coverage: SearchCoveragePaper[] = [];

  for (const input of searchPaperInputs(snapshot)) {
    const {version,paper,asset,parsed}=input;
    const paperVersionId = version.id, paperId = paper.id, assetSha256 = asset.sha256;
    const title = str(paper.title) || str(version.original_filename);
    if (title) docs.push(doc({ docId: `paper:${paperVersionId}:title`, kind: 'paper', field: 'title', title, body: title, entityId: paper.id, entityRevision: Number(paper.revision), paperId, paperVersionId, assetSha256, noteId: null, parseId: null, goalId: null, dossierId: null, pageIndex: 0, pageLabel: null, rectJson: null, verification: 'user_recorded_unverified' }));
    const authors = arr(paper.authors).join('；');
    if (authors) docs.push(doc({ docId: `paper:${paperVersionId}:authors`, kind: 'paper', field: 'authors', title, body: authors, entityId: paper.id, entityRevision: Number(paper.revision), paperId, paperVersionId, assetSha256, noteId: null, parseId: null, goalId: null, dossierId: null, pageIndex: 0, pageLabel: null, rectJson: null, verification: 'user_recorded_unverified' }));
    for (const [field, value] of [['year', paper.year == null ? '' : String(paper.year)], ['venue', str(paper.venue)], ['doi', str(paper.doi)]] as [SearchField, string][]) {
      if (value) docs.push(doc({ docId: `paper:${paperVersionId}:${field}`, kind: 'paper', field, title, body: value, entityId: paper.id, entityRevision: Number(paper.revision), paperId, paperVersionId, assetSha256, noteId: null, parseId: null, goalId: null, dossierId: null, pageIndex: 0, pageLabel: null, rectJson: null, verification: 'user_recorded_unverified' }));
    }

    const pageMetrics = metrics[paperVersionId] ?? [];
    let regionAvailable = false;
    if (parsed) {
      for (const block of Array.isArray(parsed.blocks) ? parsed.blocks : []) {
        const text = str(block?.text).trim();
        if (!text || !Number.isInteger(block?.page_index)) continue;
        const rects = rectsForBlock(block.bbox, pageMetrics[block.page_index]);
        if (rects) regionAvailable = true;
        docs.push(doc({
          docId: `parse:${parsed.id}:${Number(block.order)}`, kind: 'parse', field: 'parse_text',
          title, body: text.slice(0, 8000), entityId: parsed.id, entityRevision: Number(parsed.revision ?? 1),
          paperId, paperVersionId, assetSha256, noteId: null, parseId: parsed.id, goalId: null, dossierId: null,
          pageIndex: block.page_index, pageLabel: null, rectJson: rects ? JSON.stringify(rects) : null,
          verification: `parsed:${parsed.adapter_id ?? 'local'}@${parsed.adapter_version ?? '1'}`,
          meta: { covered_pages: parsed.covered_pages ?? [], parse_status: parsed.parse_status },
        }));
      }
    }
    coverage.push(coverageFor(input,regionAvailable));
  }

  for (const note of Object.values(entities)) {
    if (isIndexedNote(note, entities)) docs.push(...noteDocuments(note, snapshot.objects?.[note.id]?.sha256));
  }

  for (const goal of Object.values(entities).filter(active).filter((e: any) => e.entity_type === 'goal') as any[]) {
    const goalTitle = str(goal.title) || '未命名目标';
    const question = str(goal.core_question);
    docs.push(doc({ docId: `goal:${goal.id}:title`, kind: 'goal', field: 'goal_title', title: goalTitle, body: goalTitle, entityId: goal.id, entityRevision: Number(goal.revision), paperId: null, paperVersionId: null, assetSha256: null, noteId: null, parseId: null, goalId: goal.id, dossierId: null, pageIndex: null, pageLabel: null, rectJson: null, verification: 'user_recorded' }));
    if (question) docs.push(doc({ docId: `goal:${goal.id}:question`, kind: 'goal', field: 'goal_question', title: goalTitle, body: question, entityId: goal.id, entityRevision: Number(goal.revision), paperId: null, paperVersionId: null, assetSha256: null, noteId: null, parseId: null, goalId: goal.id, dossierId: null, pageIndex: null, pageLabel: null, rectJson: null, verification: 'user_recorded' }));
  }
  for (const dossier of Object.values(entities).filter(active).filter((e: any) => e.entity_type === 'dossier') as any[]) {
    const dossierTitle = str(dossier.title) || '未命名专题';
    const description = str(dossier.description);
    docs.push(doc({ docId: `dossier:${dossier.id}:title`, kind: 'dossier', field: 'dossier_title', title: dossierTitle, body: dossierTitle, entityId: dossier.id, entityRevision: Number(dossier.revision), paperId: null, paperVersionId: null, assetSha256: null, noteId: null, parseId: null, goalId: null, dossierId: dossier.id, pageIndex: null, pageLabel: null, rectJson: null, verification: 'user_recorded' }));
    if (description) docs.push(doc({ docId: `dossier:${dossier.id}:description`, kind: 'dossier', field: 'dossier_description', title: dossierTitle, body: description, entityId: dossier.id, entityRevision: Number(dossier.revision), paperId: null, paperVersionId: null, assetSha256: null, noteId: null, parseId: null, goalId: null, dossierId: dossier.id, pageIndex: null, pageLabel: null, rectJson: null, verification: 'user_recorded' }));
  }
  return { docs, coverage };
}

export function fieldLabel(field: SearchField): string {
  return SEARCH_FIELD_LABELS[field];
}

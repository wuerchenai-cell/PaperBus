import { z } from 'zod';

export const SEARCH_SCOPES = ['all', 'titles', 'metadata', 'notes', 'parse', 'targets'] as const;
export type SearchScope = (typeof SEARCH_SCOPES)[number];
export const SEARCH_FIELD_LABELS = {
  title: '论文题名', authors: '作者', year: '年份', venue: '期刊/会议', doi: 'DOI',
  note_title: '笔记题名', note_body: '笔记正文', parse_text: '解析正文',
  goal_title: '目标题名', goal_question: '目标问题', dossier_title: '专题题名', dossier_description: '专题说明',
} as const;
export type SearchField = keyof typeof SEARCH_FIELD_LABELS;
export type SearchKind = 'paper' | 'note' | 'parse' | 'goal' | 'dossier';

const Id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,95}$/);
const N = z.number().finite().min(0).max(1);
const SearchRect = z.tuple([N, N, N, N]).refine(rect => rect[0] < rect[2] && rect[1] < rect[3]);

export const SearchRequestSchema = z.object({
  query: z.string().min(1).max(200).refine(value => value.trim().length > 0, 'enter a search term').refine(value => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value), 'control characters are not supported'),
  scope: z.enum(SEARCH_SCOPES).optional(),
  goalId: Id.nullable().optional(),
  dossierId: Id.nullable().optional(),
  limit: z.number().int().min(1).max(50).optional(),
  offset: z.number().int().min(0).max(100000).optional(),
  requestId: Id.optional(),
}).strict();
export type SearchRequest = z.infer<typeof SearchRequestSchema>;

export interface SearchHit {
  id: string;
  kind: SearchKind;
  field: SearchField;
  fieldLabel: string;
  title: string;
  snippet: string;
  /** Substring over normalized text; no semantic score or trusted probability. */
  match: 'exact' | 'substring';
  paperId: string | null;
  paperVersionId: string | null;
  assetSha256: string | null;
  noteId: string | null;
  parseId: string | null;
  goalId: string | null;
  dossierId: string | null;
  pageIndex: number | null;
  pageLabel: string | null;
  rectangles: [number, number, number, number][] | null;
  entityRevision: number;
  verification: string;
}

export interface SearchCoveragePaper {
  paperVersionId: string;
  fileName: string;
  pageCount: number;
  parseStatus: 'not_parsed' | 'parsing' | 'parsed' | 'partial' | 'failed' | 'cancelled';
  latestParseId: string | null;
  parsedRevisionId: string | null;
  coveredPages: number[];
  regionAvailable: boolean;
  message: string;
}

export interface SearchIndexInfo {
  state: 'fresh' | 'stale' | 'missing' | 'corrupt' | 'rebuilding' | 'error' | 'read_only';
  commitId: string | null;
  revision: number;
  indexedCommitId: string | null;
  indexedRevision: number | null;
  builtAt: string | null;
  message: string;
}

export interface SearchReady {
  status: 'ready';
  query: string;
  normalizedQuery: string;
  normalization: string[];
  scope: SearchScope;
  hits: SearchHit[];
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  index: SearchIndexInfo;
  coverage: SearchCoveragePaper[];
  notices: string[];
  rebuilt: boolean;
  requestId: string | null;
}
export type SearchFailure = { status: 'error' | 'read_only'; code: string; message: string; index?: SearchIndexInfo };
export type SearchResponse = SearchReady | SearchFailure;

export interface SearchStatus {
  status: 'ready';
  index: SearchIndexInfo;
  coverage: SearchCoveragePaper[];
  documents: number;
}
export type SearchStatusResult = SearchStatus | SearchFailure;
export interface SearchRebuildResult {
  status: 'ready';
  index: SearchIndexInfo;
  documents: number;
  coverage: SearchCoveragePaper[];
}
export type SearchRebuildResponse = SearchRebuildResult | SearchFailure;

export interface SearchApi {
  searchLocal(request: SearchRequest): Promise<SearchResponse>;
  rebuildLocalSearch(): Promise<SearchRebuildResponse>;
  localSearchStatus(): Promise<SearchStatusResult>;
}

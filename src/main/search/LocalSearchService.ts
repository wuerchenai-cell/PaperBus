import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync } from 'node:fs';
import {readBoundedFile} from '../store/bounded-file';
import {assetEntityLocation} from '../store/asset-location';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { StoreError,digest,encode,checkedPath } from '../store/storage-io';
import { PDFDocument } from 'pdf-lib';
import { VaultStore, snapshotManifestSha, type Snapshot } from '../store/VaultStore';
import { SearchRequestSchema, type SearchScope, type SearchCoveragePaper, type SearchFailure, type SearchHit, type SearchIndexInfo, type SearchReady, type SearchRebuildResponse, type SearchResponse, type SearchStatusResult } from '../../shared/search-api';
import { buildSearchCoverage, buildSearchDocuments, normalizeSearchText, searchDisplayText, retainedSearchSources, type PageMetrics, type PageMetricsByVersion } from './SearchDocuments';
import { documentWriter, updateNoteRows, visibleNoteHashes } from './SearchIndexWriter';
import { SEARCH_FIELD_LABELS } from '../../shared/search-api';

const INDEX_FORMAT = 'paperbus-search-v5-integer-join';
const MAX_SNIPPET = 180;
const DB_FILE = 'search.sqlite';
const scopeFilter: Record<SearchScope,string> = {
  all: '',
  titles: "d.field IN ('title','note_title','goal_title','dossier_title')",
  metadata: "d.field IN ('authors','year','venue','doi')",
  notes: "d.kind = 'note'",
  parse: "d.kind = 'parse'",
  targets: "d.kind IN ('goal','dossier')",
};

interface NoteIndexBase { source: string; other: string }
interface IndexInspection { noteBase?: NoteIndexBase; info: SearchIndexInfo; documents: number; readable: boolean }
interface RebuildOutcome { info: SearchIndexInfo; coverage: SearchCoveragePaper[]; documents: number; maintenanceNotice?: string }

const SEARCH_ENTITY_TYPES=new Set(['paper','paper_version','asset','parse_revision','note','insight','goal','dossier']);
function sourceFingerprint(snapshot:Snapshot,excludeNotes=false):string{
  // Every member of this dependency set is read by buildSearchDocuments or
  // pageMetrics. Scope membership is evaluated from the current snapshot.
  const entries=Object.values(snapshot.entities).filter(e=>SEARCH_ENTITY_TYPES.has(e.entity_type) && (!excludeNotes || (e.entity_type!=='note' && e.entity_type!=='insight')))
    .sort((a,b)=>a.id.localeCompare(b.id)).map(e=>[e.id,snapshot.objects[e.id]?.sha256??digest(encode(e))]);
  return digest(encode(entries));
}

export class LocalSearchService {
  private queue: Promise<unknown> = Promise.resolve();
  private legacyNotes?: NoteIndexBase & { hashes: Map<string,string> };
  private lastFingerprint?: {manifest: string; fingerprint: string};

  private fingerprint(snapshot: Snapshot): string {
    const manifest = snapshotManifestSha(snapshot);
    if (manifest && this.lastFingerprint?.manifest === manifest) return this.lastFingerprint.fingerprint;
    const fingerprint = sourceFingerprint(snapshot);
    if (manifest) this.lastFingerprint = {manifest, fingerprint};
    return fingerprint;
  }
  private readonly pageMetricsCache=new Map<string,PageMetrics[]>();
  private constructor(private readonly root: string) {}

  static async open(root: string): Promise<LocalSearchService> {
    return new LocalSearchService(path.resolve(root));
  }

  private get dbPath() { return path.join(this.root, 'index', DB_FILE); }

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async snapshot(): Promise<Snapshot> {
    return VaultStore.inspectExisting(this.root, {}, 'display');
  }

  private readMeta(db: DatabaseSync): Record<string, string> {
    const rows = db.prepare('SELECT k, v FROM meta').all() as { k: string; v: string }[];
    return Object.fromEntries(rows.map(row => [String(row.k), String(row.v)]));
  }

  private async inspect(snapshot: Snapshot, reader?: DatabaseSync): Promise<IndexInspection> {
    const base: SearchIndexInfo = { state: 'missing', commitId: snapshot.commit_id, revision: snapshot.revision, indexedCommitId: null, indexedRevision: null, builtAt: null, message: '本地检索索引尚未建立。' };
    if (!reader && !existsSync(this.dbPath)) return { info: base, documents: 0, readable: false };
    let db: DatabaseSync | null = reader ?? null;
    try {
      db ??= new DatabaseSync(path.toNamespacedPath(this.dbPath), { readOnly: true });
      const meta = this.readMeta(db);
      const documents = Number(meta.documents ?? 0);
      if(meta.format==='paperbus-search-v4-copy-origin-isolation'&&/^c_[a-f0-9]{32}$/.test(meta.commit_id??'')&&Number.isSafeInteger(Number(meta.revision)))return{info:{...base,state:'stale',indexedCommitId:meta.commit_id,indexedRevision:Number(meta.revision),builtAt:meta.built_at??null,message:'本地检索索引需要升级；旧文件保留，升级失败时明确展示陈旧结果。'},documents,readable:true};
      if(['paperbus-search-v1','paperbus-search-v2'].includes(meta.format)&&/^c_[a-f0-9]{32}$/.test(meta.commit_id??'')&&Number.isSafeInteger(Number(meta.revision))){
        return{info:{...base,state:'stale',indexedCommitId:meta.commit_id,indexedRevision:Number(meta.revision),builtAt:meta.built_at??null,message:'旧索引尚未应用AI候选隔离，须先重建；升级保留旧文件，失败不返回旧候选正文。'},documents,readable:false};
      }
      if (meta.format !== INDEX_FORMAT || !/^c_[a-f0-9]{32}$/.test(meta.commit_id ?? '') || !Number.isSafeInteger(Number(meta.revision))) {
        return { info: { ...base, state: 'corrupt', indexedCommitId: meta.commit_id ?? null, indexedRevision: Number.isFinite(Number(meta.revision)) ? Number(meta.revision) : null, builtAt: meta.built_at ?? null, message: '索引格式未知或已损坏；将按当前提交重建。' }, documents, readable: false };
      }
      if (meta.source_fingerprint !== this.fingerprint(snapshot)) {
        const noteBase = meta.note_base && meta.note_base_source===meta.source_fingerprint
          ? {other:meta.note_base,source:meta.source_fingerprint}
          : this.legacyNotes?.source===meta.source_fingerprint ? this.legacyNotes : undefined;
        return { noteBase, info: { state: 'stale', commitId: snapshot.commit_id, revision: snapshot.revision, indexedCommitId: meta.commit_id, indexedRevision: Number(meta.revision), builtAt: meta.built_at ?? null, message: '索引落后于当前提交；查询会先重建。' }, documents, readable: true };
      }
      if (!meta.note_base && this.legacyNotes?.source!==meta.source_fingerprint) {
        this.legacyNotes={source:meta.source_fingerprint,other:sourceFingerprint(snapshot,true),hashes:visibleNoteHashes(snapshot)};
      }
      return { info: { state: 'fresh', commitId: snapshot.commit_id, revision: snapshot.revision, indexedCommitId: meta.commit_id, indexedRevision: Number(meta.revision), builtAt: meta.built_at ?? null, message: meta.commit_id===snapshot.commit_id?'本地检索索引与当前提交一致。':'检索内容未变化，复用现有完整索引；当前项目提交已核对。' }, documents, readable: true };
    } catch {
      return { info: { ...base, state: 'corrupt', message: '索引无法读取；将按当前提交重建。' }, documents: 0, readable: false };
    } finally {
      if (!reader) try { db?.close(); } catch { /* read-only inspects best effort */ }
    }
  }

  private async pageMetrics(snapshot: Snapshot): Promise<PageMetricsByVersion> {
    const out: PageMetricsByVersion = {};
    for (const version of Object.values(snapshot.entities) as any[]) {
      if (version?.entity_type !== 'paper_version' || version.lifecycle !== 'active') continue;
      const asset = snapshot.entities[version.asset_id];
      if (!asset || asset.entity_type !== 'asset' || !/^[a-f0-9]{64}$/.test(String(asset.sha256))) continue;
      // snapshot() has just verified every asset byte. This cache only skips
      // PDF geometry decoding; it never substitutes for integrity validation.
      const cached=this.pageMetricsCache.get(asset.sha256);
      if(cached){this.pageMetricsCache.delete(asset.sha256);this.pageMetricsCache.set(asset.sha256,cached);out[version.id]=structuredClone(cached);continue;}
      // The verified snapshot authenticates the expected identity, not a later
      // read of the pathname. Decode exactly the bytes checked here, so a
      // replacement cannot poison the geometry cache for the original SHA.
      let bytes: Buffer;
      try {
        const relative = assetEntityLocation(asset);
        if (!relative) throw new StoreError('INVALID_ASSET_LOCATION');
        bytes = await readBoundedFile(await checkedPath(this.root, relative), Math.max(1, asset.byte_size), asset.byte_size);
        if (digest(bytes) !== asset.sha256) throw new StoreError('ASSET_MISMATCH');
      } catch { throw new StoreError('SEARCH_SOURCE_CHANGED'); }
      try {
        const document = await PDFDocument.load(bytes, { ignoreEncryption: true });
        out[version.id] = document.getPages().map(page => {
          const crop = page.getCropBox();
          const size = page.getSize();
          const width = Number.isFinite(crop.width) && crop.width > 0 ? crop.width : size.width;
          const height = Number.isFinite(crop.height) && crop.height > 0 ? crop.height : size.height;
          const angle = Number(page.getRotation?.().angle ?? 0);
          return { width, height, rotation: ((Math.round(angle / 90) * 90) % 360 + 360) % 360 };
        });
        this.pageMetricsCache.set(asset.sha256,structuredClone(out[version.id]));
        if(this.pageMetricsCache.size>128)this.pageMetricsCache.delete(this.pageMetricsCache.keys().next().value!);
      } catch { /* unreadable/encrypted assets still get text index; regions are omitted */ }
    }
    return out;
  }

  private async updateNotes(snapshot: Snapshot, base: NoteIndexBase): Promise<RebuildOutcome | undefined> {
    if (sourceFingerprint(snapshot,true) !== base.other) return undefined;
    const missingGeometry = Object.values(snapshot.entities).some(version => {
      if (version.entity_type !== 'paper_version' || version.lifecycle !== 'active') return false;
      const sha = snapshot.entities[version.asset_id]?.sha256;
      return typeof sha === 'string' && !this.pageMetricsCache.has(sha);
    });
    if (missingGeometry) await this.pageMetrics(snapshot);

    const db = new DatabaseSync(path.toNamespacedPath(this.dbPath));
    try {
      db.exec('BEGIN IMMEDIATE');
      const meta = this.readMeta(db);
      if (meta.format !== INDEX_FORMAT || meta.source_fingerprint !== base.source ||
          Number(meta.revision) > snapshot.revision) throw new StoreError('SEARCH_INDEX_CHANGED');
      const legacy = this.legacyNotes?.source === base.source ? this.legacyNotes : undefined;
      if (meta.note_base !== base.other || meta.note_base_source !== base.source) {
        if (!legacy || legacy.other !== base.other) throw new StoreError('SEARCH_INDEX_CHANGED');
      }
      const difference = updateNoteRows(db,snapshot,legacy?.hashes);
      const documents = Number(meta.documents) + difference;
      const coverage = JSON.parse(meta.coverage) as SearchCoveragePaper[];
      const builtAt = new Date().toISOString();
      const source = this.fingerprint(snapshot);
      const set = db.prepare('INSERT OR REPLACE INTO meta(k,v) VALUES (?,?)');
      for (const [key,value] of Object.entries({commit_id:snapshot.commit_id,revision:String(snapshot.revision),
        documents:String(documents),built_at:builtAt,source_fingerprint:source,note_base:base.other,note_base_source:source})) {
        set.run(key,value);
      }
      db.exec('COMMIT');
      this.legacyNotes = undefined;
      return {documents,coverage,info:{state:'fresh',commitId:snapshot.commit_id,revision:snapshot.revision,
        indexedCommitId:snapshot.commit_id,indexedRevision:snapshot.revision,builtAt,message:'本地检索已同步本次笔记变更。'}};
    } finally {
      // SQLite rolls back any unfinished transaction when its owner closes.
      db.close();
    }
  }

  private async rebuildWithSnapshot(snapshot: Snapshot, noteBase?: NoteIndexBase): Promise<RebuildOutcome> {
    if (noteBase) {
      const update = await this.updateNotes(snapshot,noteBase);
      if (update) return update;
    }
    let preservePreviousFormat=false;
    if(existsSync(this.dbPath)){
      let previous:DatabaseSync|null=null;
      try{previous=new DatabaseSync(path.toNamespacedPath(this.dbPath),{readOnly:true});preservePreviousFormat=this.readMeta(previous).format!==INDEX_FORMAT;}
      catch(error){
        const sqlite=error as {errcode?:number;message?:string};
        if(![11,26].includes(sqlite.errcode??-1)&&!/^no such table: meta\b/.test(sqlite.message??''))throw error;
        // This is a disposable projection, not the vault. Keep the complete
        // damaged file as a backup while building the replacement separately.
        preservePreviousFormat=true;
      }
      finally{previous?.close();}
    }
    const metrics = await this.pageMetrics(snapshot);
    const { docs, coverage } = buildSearchDocuments(snapshot, metrics);
    const directory = path.dirname(this.dbPath);
    mkdirSync(directory, { recursive: true });
    const temporary = path.join(directory, `search.sqlite.tmp-${randomUUID()}`);
    const backup = path.join(directory, `search.sqlite.bak-${randomUUID()}`);
    let builtAt = '';
    // SQLite receives Win32 paths directly; unlike node:fs it does not add the
    // long-path prefix. Temporary index names can exceed MAX_PATH after restore.
    let database: DatabaseSync | null = null;
    let buildFailed = false;
    let buildError: unknown;
    try {
      const db = database = new DatabaseSync(path.toNamespacedPath(temporary));
      db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
        CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;
        CREATE TABLE docs(doc_id TEXT PRIMARY KEY, kind TEXT NOT NULL, field TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
          normalized TEXT NOT NULL, entity_id TEXT NOT NULL, entity_revision INTEGER NOT NULL, paper_id TEXT, paper_version_id TEXT,
          asset_sha256 TEXT, note_id TEXT, parse_id TEXT, goal_id TEXT, dossier_id TEXT, page_index INTEGER, page_label TEXT,
          rect_json TEXT, verification TEXT NOT NULL, field_rank INTEGER NOT NULL, content_hash TEXT NOT NULL, meta_json TEXT NOT NULL);
        CREATE INDEX docs_scope ON docs(kind, field, field_rank);
        CREATE VIRTUAL TABLE docs_fts USING fts5(doc_id UNINDEXED,normalized,tokenize='trigram');`);
      db.exec('BEGIN IMMEDIATE');
      const insert = documentWriter(db);
      for (const document of docs) insert(document);
      builtAt = new Date().toISOString();
      const meta = db.prepare('INSERT INTO meta(k,v) VALUES (?,?)');
      for (const [k, v] of Object.entries({ format: INDEX_FORMAT, source_fingerprint:this.fingerprint(snapshot), note_base_source:this.fingerprint(snapshot), note_base:sourceFingerprint(snapshot,true), commit_id: snapshot.commit_id, revision: String(snapshot.revision), built_at: builtAt, documents: String(docs.length), coverage: JSON.stringify(coverage), parse_ids: JSON.stringify([...new Set(docs.filter(document => document.kind === 'parse' && document.parseId).map(document => document.parseId))]) })) meta.run(k, v);
      db.exec('COMMIT');
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } catch (error) {
      buildFailed = true;
      buildError = error;
    } finally {
      try { database?.close(); }
      catch (error) {
        if (!buildFailed) { buildFailed = true; buildError = error; }
      }
    }
    if (buildFailed) {
      // Only this attempt's unpublished projection and its SQLite sidecars.
      // Never touch the previous complete index or replace the primary error
      // with a failed best-effort cleanup (for example an open Windows handle).
      for (const suffix of ['', '-wal', '-shm', '-journal']) {
        try { rmSync(temporary + suffix, { force: true }); }
        catch { /* The original build failure remains the actionable result. */ }
      }
      throw buildError;
    }
    // Atomic-ish swap: keep the previous complete DB until the new one is closed and verified.
    try {
      if (existsSync(this.dbPath)) renameSync(this.dbPath, backup);
      renameSync(temporary, this.dbPath);
    } catch (error) {
      // Cleanup must not prevent restoration or replace the publication error.
      try { rmSync(temporary, { force: true }); } catch { /* Keep unpublished bytes if occupied. */ }
      try {
        if (existsSync(backup) && !existsSync(this.dbPath)) renameSync(backup, this.dbPath);
      } catch { /* The complete backup remains available; never claim success. */ }
      throw error;
    }
    let maintenanceNotice: string | undefined;
    if (!preservePreviousFormat) {
      try { rmSync(backup, { force: true }); }
      catch { maintenanceNotice = '新索引可用；旧索引备份暂未清理，仍保留在项目中。'; }
    }
    const info: SearchIndexInfo = { state: 'fresh', commitId: snapshot.commit_id, revision: snapshot.revision, indexedCommitId: snapshot.commit_id, indexedRevision: snapshot.revision, builtAt, message: '本地检索索引已按当前提交重建。' + (maintenanceNotice ?? '') };
    return { info, coverage, documents: docs.length, ...(maintenanceNotice ? { maintenanceNotice } : {}) };
  }

  private allowedVersions(snapshot: Snapshot, goalId?: string | null, dossierId?: string | null): { paperIds: Set<string>; versionIds: Set<string>; targetGoalId: string | null; targetDossierId: string | null } {
    const paperIds = new Set<string>(), versionIds = new Set<string>();
    if (!goalId && !dossierId) return { paperIds, versionIds, targetGoalId: null, targetDossierId: null };
    for (const entity of Object.values(snapshot.entities) as any[]) {
      if (entity.entity_type !== 'membership' || entity.lifecycle !== 'active') continue;
      if (goalId && entity.goal_id !== goalId) continue;
      if (dossierId && entity.dossier_id !== dossierId) continue;
      if (typeof entity.paper_id === 'string') paperIds.add(entity.paper_id);
      if (typeof entity.paper_version_id === 'string') versionIds.add(entity.paper_version_id);
    }
    return { paperIds, versionIds, targetGoalId: goalId ?? null, targetDossierId: dossierId ?? null };
  }

  private snippet(body: string, normalized: string, query: string): { snippet: string; match: 'exact' | 'substring' } {
    const display = searchDisplayText(body);
    const index = normalized.indexOf(query);
    const context = Math.max(0, MAX_SNIPPET - query.length);
    let start = Math.max(0, index - Math.min(40, context));
    let end = Math.min(display.length, index + query.length + 100, start + Math.max(MAX_SNIPPET, query.length));
    // A UTF-16 slice should not split a supplementary character.
    if (start > 0 && /[\uDC00-\uDFFF]/.test(display.charAt(start))) start--;
    if (/[\uDC00-\uDFFF]/.test(display.charAt(end))) end++;
    return { snippet: display.slice(start, end), match: normalized === query ? 'exact' : 'substring' };
  }

  private async query(snapshot: Snapshot, request: ReturnType<typeof SearchRequestSchema.parse>, index: SearchIndexInfo, rebuilt: boolean, notices: string[], reader?: DatabaseSync): Promise<SearchReady> {
    const normalized = normalizeSearchText(request.query);
    const db = reader ?? new DatabaseSync(path.toNamespacedPath(this.dbPath), { readOnly: true });
    const scope = request.scope ?? 'all';
    const limit = request.limit ?? 20, offset = request.offset ?? 0;
    const allowed = this.allowedVersions(snapshot, request.goalId, request.dossierId);
    let rows: any[],total: number;
    let coverage: SearchCoveragePaper[];
    let queryFailed = false;
    try {
      if (!reader) {
        db.exec('BEGIN');
        // Rebuild/fallback opens a new file. Its format and freshness must be
        // checked in this very transaction, never inherited from an older file.
        const actual = await this.inspect(snapshot, db);
        if (!actual.readable) throw new StoreError('SEARCH_INDEX_UNAVAILABLE');
        const changed = index.indexedCommitId !== actual.info.indexedCommitId ||
          index.indexedRevision !== actual.info.indexedRevision || index.builtAt !== actual.info.builtAt ||
          index.state !== actual.info.state;
        index = actual.info;
        if (changed) {
          rebuilt = false;
          notices.push('检索期间索引现场已变化，本次按实际读取的完整索引显示。');
        }
        if (index.state !== 'fresh' && !notices.some(text => text.includes('陈旧'))) {
          notices.push('本次读取的索引落后于当前资料，显示陈旧结果；请重试更新索引。');
        }
      }
      const meta = this.readMeta(db);
      const indexed = meta.format === INDEX_FORMAT && [...normalized.text].length >= 3;
      const from = indexed ? 'docs d JOIN docs_fts f ON d.rowid=f.rowid' : 'docs d';
      const conditions = indexed ? ['docs_fts MATCH ?', 'instr(d.normalized,?)>0'] : ['instr(d.normalized,?)>0'];
      const parameters: (string|null)[] = indexed ? ['"' + normalized.text.replaceAll('"', '""') + '"', normalized.text] : [normalized.text];
      if (scopeFilter[scope]) conditions.push(scopeFilter[scope]);
      if (allowed.targetGoalId || allowed.targetDossierId) {
        conditions.push(`(d.goal_id=? OR d.dossier_id=?
          OR d.paper_id IN (SELECT value FROM json_each(?))
          OR d.paper_version_id IN (SELECT value FROM json_each(?)))`);
        parameters.push(allowed.targetGoalId,allowed.targetDossierId,
          JSON.stringify([...allowed.paperIds]),JSON.stringify([...allowed.versionIds]));
      }

      const retained=index.state==='stale'?retainedSearchSources(snapshot):null;
      if(retained){
        conditions.push("d.entity_id IN (SELECT value FROM json_each(?))");
        conditions.push("(d.kind NOT IN ('paper','parse') OR (d.paper_version_id,d.asset_sha256) IN (SELECT key,value FROM json_each(?)))");
        parameters.push(JSON.stringify(retained.ids),JSON.stringify(Object.fromEntries(retained.versions)));
      }
      // Keep only ordering keys in the shared match set. Even when the page
      // is empty the left join returns its complete count from the same scan.
      const page = db.prepare(`WITH matches AS MATERIALIZED (
        SELECT d.doc_id,d.field_rank FROM ${from} WHERE ${conditions.join(' AND ')}
      ), page AS (
        SELECT doc_id,field_rank FROM matches ORDER BY field_rank,doc_id LIMIT ? OFFSET ?
      ), totals AS (SELECT count(*) AS total FROM matches)
      SELECT totals.total,d.* FROM totals LEFT JOIN page ON 1
      LEFT JOIN docs d ON d.doc_id=page.doc_id ORDER BY page.field_rank,page.doc_id`)
        .all(...parameters,limit,offset);
      total = Number(page[0]?.total ?? 0);
      rows = page.filter(row=>row.doc_id!==null);
      coverage = JSON.parse(meta.coverage ?? '[]') as SearchCoveragePaper[];
      if(retained)coverage=coverage.filter(item=>retained.versions.has(item.paperVersionId));
    } catch (error) {
      queryFailed = true;
      throw error;
    } finally {
      if (!reader) {
        try { db.close(); }
        catch (error) { if (!queryFailed) throw error; }
      }
    }
    const hits: SearchHit[] = rows.map(row => {
      let rectangles: [number, number, number, number][] | null = null;
      try { const parsed = row.rect_json ? JSON.parse(row.rect_json) : null; if (Array.isArray(parsed) && parsed.length) rectangles = parsed; } catch { rectangles = null; }
      const { snippet, match } = this.snippet(String(row.body), String(row.normalized), normalized.text);
      return {
        id: String(row.doc_id), kind: row.kind, field: row.field,
        fieldLabel: fieldLabel(String(row.field)), title: String(row.title), snippet, match,
        paperId: row.paper_id ?? null, paperVersionId: row.paper_version_id ?? null, assetSha256: row.asset_sha256 ?? null,
        noteId: row.note_id ?? null, parseId: row.parse_id ?? null, goalId: row.goal_id ?? null, dossierId: row.dossier_id ?? null,
        pageIndex: row.page_index === null ? null : Number(row.page_index), pageLabel: row.page_label ?? null,
        rectangles, entityRevision: Number(row.entity_revision), verification: String(row.verification),
      } as SearchHit;
    });
    const missingCoverage = coverage.filter(item => item.parseStatus !== 'parsed' || item.coveredPages.length < item.pageCount);
    if (missingCoverage.length) notices.push(`${missingCoverage.length} 篇论文的正文未完整索引；零命中不代表全文无此词。`);
    return {
      status: 'ready', query: request.query, normalizedQuery: normalized.text, normalization: normalized.applied,
      scope, hits, total, offset, limit, hasMore: offset + limit < total,
      index, coverage, notices, rebuilt, requestId: request.requestId ?? null,
    };
  }

  async search(raw: unknown): Promise<SearchResponse> {
    return this.serialize(async () => {
      let reader: DatabaseSync | null = null;
      let primaryFailed = false;
      try {
        const request = SearchRequestSchema.parse(raw);
        const snapshot = await this.snapshot();
        if (snapshot.recovered) return { status: 'read_only', code: 'SEARCH_RECOVERY_READ_ONLY', message: '工作区处于恢复只读状态；本地检索不重建索引，原资料保持。' };
        let inspection: IndexInspection;
        if (existsSync(this.dbPath)) {
          try {
            reader = new DatabaseSync(path.toNamespacedPath(this.dbPath), { readOnly: true });
            reader.exec('BEGIN');
            inspection = await this.inspect(snapshot, reader);
          } catch {
            // Preserve the existing corruption/rebuild classification if the
            // file could not be opened as a reader at all.
            if (reader) { const failed = reader; reader = null; failed.close(); }
            inspection = await this.inspect(snapshot);
          }
        } else inspection = await this.inspect(snapshot);
        let rebuilt = false;
        const notices: string[] = [];
        if (inspection.info.state !== 'fresh') {
          // Windows cannot safely replace an index held open by this query.
          if (reader) { const previous = reader; reader = null; previous.close(); }
          try {
            const outcome = await this.rebuildWithSnapshot(snapshot, inspection.noteBase);
            inspection = { info: outcome.info, documents: outcome.documents, readable: true };
            rebuilt = true;
            notices.push('索引已按当前提交更新。');
            if (outcome.maintenanceNotice) notices.push(outcome.maintenanceNotice);
          } catch (error) {
            if ((error as {code?:string}).code === 'SEARCH_SOURCE_CHANGED') throw error;
            if (inspection.readable) {
              notices.push('索引更新失败，当前显示上一完整索引的陈旧结果；原资料未改。');
              return await this.query(snapshot, request, { ...inspection.info, state: 'stale', message: '索引更新失败；显示上一完整索引。' }, false, notices);
            }
            return { status: 'error', code: 'SEARCH_INDEX_UNAVAILABLE', message: '本地检索索引无法建立或读取；普通阅读、笔记和原件不受影响。', index: inspection.info };
          }
        }
        // Await here so SQL failures become the existing structured response
        // and the shared reader remains owned until row collection finishes.
        return await this.query(snapshot, request, inspection.info, rebuilt, notices, reader ?? undefined);
      } catch (error) {
        primaryFailed = true;
        return this.failure(error);
      } finally {
        if (reader) {
          try { reader.close(); }
          catch (error) { if (!primaryFailed) return this.failure(error); }
        }
      }
    });
  }

  async status(): Promise<SearchStatusResult> {
    return this.serialize(async () => {
      try {
        const snapshot = await this.snapshot();
        if (snapshot.recovered) return { status: 'read_only', code: 'SEARCH_RECOVERY_READ_ONLY', message: '工作区处于恢复只读状态；不重建本地检索索引。' };
        const inspection = await this.inspect(snapshot);
        const coverage = buildSearchCoverage(snapshot);
        return { status: 'ready', index: inspection.info, coverage, documents: inspection.documents };
      } catch (error) { return this.failure(error); }
    });
  }

  /** Explicit rebuild preserves a corrupt existing projection for diagnosis. */
  private ensureOpenable(): void {
    if (existsSync(this.dbPath)) {
      const fd = openSync(this.dbPath, 'r');
      const head = Buffer.alloc(16);
      let n: number;
      try { n = readSync(fd, head, 0, 16, 0); } finally { closeSync(fd); }
      if (n !== 16 || !head.equals(Buffer.from('SQLite format 3\0', 'latin1'))) {
        throw new StoreError('SEARCH_INDEX_CORRUPT');
      }
      let db: DatabaseSync | null = null;
      try {
        db = new DatabaseSync(path.toNamespacedPath(this.dbPath), { readOnly: true });
        const checks = db.prepare('PRAGMA quick_check').all();
        if (checks.length !== 1 || Object.values(checks[0]).length !== 1 || Object.values(checks[0])[0] !== 'ok') {
          throw new StoreError('SEARCH_INDEX_CORRUPT');
        }
      } catch {
        throw new StoreError('SEARCH_INDEX_CORRUPT');
      } finally { db?.close(); }
    }
  }

  async rebuild(): Promise<SearchRebuildResponse> {
    return this.serialize(async () => {
      try {
        const snapshot = await this.snapshot();
        if (snapshot.recovered) return { status: 'read_only', code: 'SEARCH_RECOVERY_READ_ONLY', message: '工作区处于恢复只读状态；不重建本地检索索引。' };
        this.ensureOpenable();
        const outcome = await this.rebuildWithSnapshot(snapshot);
        return { status: 'ready', index: outcome.info, documents: outcome.documents, coverage: outcome.coverage };
      } catch (error) { return this.failure(error); }
    });
  }

  private failure(error: unknown): SearchFailure {
    const code = (error as { code?: string }).code ?? 'SEARCH_INVALID_REQUEST';
    return { status: 'error', code, message: code === 'SEARCH_SOURCE_CHANGED' ? '建立检索时原件发生变化，未发布新索引。请保留原文件，核对资料后重试。' : code === 'SEARCH_RECOVERY_READ_ONLY' ? '工作区处于恢复只读状态。' : '检索请求未完成，原资料保持；请核对查询和索引状态或稍后重试。' };
  }
}

function fieldLabel(field: string): SearchHit['fieldLabel'] {
  return (SEARCH_FIELD_LABELS as Record<string, string>)[field] ?? field;
}

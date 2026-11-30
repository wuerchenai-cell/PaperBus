import { ExperimentTaskInputSchema, EXPERIMENT_LIMITS } from '../../shared/experiment-api';
import { digest, StoreError } from '../store/storage-io';
import { parseReturnDocument } from './ExperimentContract';
import { applyIdValid, returnIdValid, experimentRelative, shaValid } from './ExperimentArchive';
import type { JournalTask } from './ExperimentJournal';
import { isDeepStrictEqual } from 'node:util';
const bad = (): never => { throw new StoreError('EXPERIMENT_JOURNAL_INVALID'); };
const unique = (values: string[]) => new Set(values.map(v => v.toLowerCase())).size === values.length;
export function validatePortableJournalTask(t: JournalTask): void {
  if (!ExperimentTaskInputSchema.safeParse(t.input).success || !Array.isArray(t.history) || !t.entities || !Array.isArray(t.returns) || !Array.isArray(t.applies) || !Array.isArray(t.results) || t.returns.length > EXPERIMENT_LIMITS.maxReturns || t.applies.length > EXPERIMENT_LIMITS.maxApplies || t.results.length > 1000) bad();
  if (!unique(t.returns.map(r => r.returnId)) || !unique(t.applies.map(a => a.applyId))) bad();
  for (const r of t.returns) {
    if (!returnIdValid(r.returnId) || !shaValid(r.sha256) || r.returnId !== 'ret_' + digest(r.sha256).slice(0, 20) || Buffer.byteLength(r.content) > 4 * 1024 * 1024 || !['plan', 'patch', 'results'].includes(r.kind) || !Array.isArray(r.previews) || r.previews.length > 8) bad();
    const c = parseReturnDocument(r.content);
    if (!c.ok || c.value.kind !== r.kind) bad();
    for (const p of r.previews) if (!p || !/^pvt_[a-f0-9]{40}$/.test(p.token) || !Array.isArray(p.blocking) || !Number.isSafeInteger(p.applicableFiles) || p.applicableFiles < 0) bad();
  }
  for (const a of t.applies) {
    if (!applyIdValid(a.applyId) || !t.returns.some(r => r.returnId === a.returnId && r.kind === 'patch') || !Array.isArray(a.files) || !a.files.length || a.files.length > 50 || !unique(a.files.map(f => f.path))) bad();
    for (const f of a.files) if (!experimentRelative(f.path) || f.preSha256 !== null && !shaValid(f.preSha256) || !shaValid(f.postSha256)) bad();
    const ret = t.returns.find(r => r.returnId === a.returnId)!;
    const c = parseReturnDocument(ret.content);
    if (!c.ok || !c.value.patch || c.value.task_id !== t.taskId || c.value.task_sha256 !== t.packageSha256 || c.value.patch.files.length !== a.files.length) bad();
    if (c.ok && c.value.patch) for (const f of a.files) {
      const raw = c.value.patch.files.find(r => r.path === f.path);
      if (!raw || raw.base_sha256 !== f.preSha256 || raw.post_sha256 !== null && raw.post_sha256 !== f.postSha256 || raw.operation === 'add' && f.preSha256 !== null) bad();
    }
  }
  for (const result of t.results) {
    if (!result || !/^res_[a-f0-9]{20}$/.test(result.resultId) || !t.returns.some(r => r.returnId === result.returnId && r.kind === 'results') || !Array.isArray(result.runs) || result.runs.length > 1000) bad();
    for (const run of result.runs) {
      if (!['not_run', 'external_claimed', 'external_evidence_verified'].includes(run.evidenceLevel) || !Array.isArray(run.evidence) || run.evidence.length > 1000) bad();
      // Unverified external claims are retained verbatim but never read as paths.
      for (const e of run.evidence) if (!e || typeof e.path !== 'string' || !e.path.length || e.path.length > 400 || !shaValid(e.sha256) || !Number.isSafeInteger(e.bytes) || e.bytes < 0 || e.bytes > 2 ** 30 || typeof e.verified !== 'boolean' || e.verified && (!experimentRelative(e.path) || e.bytes > 32 * 1024 * 1024)) bad();
    }
    const ret = t.returns.find(r => r.returnId === result.returnId)!;
    const c = parseReturnDocument(ret.content);
    if (!c.ok || !c.value.results || c.value.task_id !== t.taskId || c.value.task_sha256 !== t.packageSha256 || c.value.results.runs.length !== result.runs.length) bad();
    if (c.ok && c.value.results) for (let i = 0; i < result.runs.length; i++) {
      const raw = c.value.results.runs[i], stored = result.runs[i];
      if (!raw || raw.variantId !== stored.variantId || raw.status !== stored.status || raw.notes !== stored.notes || !isDeepStrictEqual(raw.metrics, stored.metrics) || !isDeepStrictEqual(raw.evidence, stored.evidence.map(({ verified, ...e }) => e))) bad();
      const expected = stored.status === 'not_run' ? 'not_run' : stored.evidence.length && stored.evidence.every(e => e.verified) ? 'external_evidence_verified' : 'external_claimed';
      if (stored.evidenceLevel !== expected) bad();
    }
  }
}

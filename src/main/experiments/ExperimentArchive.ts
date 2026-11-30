import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { digest, encode, immutable, checkedPath, StoreError } from '../store/storage-io';
import type { ExperimentJournalDoc, JournalTask, JournalReturn } from './ExperimentJournal';
import { EXPERIMENT_LIMITS } from '../../shared/experiment-api';
import { parseReturnDocument } from './ExperimentContract';
import { parseUnifiedDiff, applyHunks } from './PatchParser';

export const EXPERIMENT_ARCHIVE = 'experiments/portable-archive.json';
export const EXPERIMENT_RESTORED = 'experiments/restored-history.json';
export const taskIdValid = (v: unknown): v is string => typeof v === 'string' && /^exp_[a-f0-9]{24}$/.test(v);
export const applyIdValid = (v: unknown): v is string => typeof v === 'string' && /^ap_[a-f0-9]{32}$/.test(v);
export const returnIdValid = (v: unknown): v is string => typeof v === 'string' && /^ret_[a-f0-9]{20}$/.test(v);
export const shaValid = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const credential = /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|credentials(?:\.json)?|secrets?(?:\.json)?|.*\.(?:pem|key|pfx|p12|keystore))$/i;
/** The same Windows-safe relative names are checked before reading and unpacking. */
export function experimentRelative(v: unknown): boolean {
  return typeof v === 'string' && v.length > 0 && v.length <= 400 && !/[\\<>:"|?*\x00-\x1f]/.test(v) && v.split('/').every(s => s !== '' && s !== '.' && s !== '..' && !/[. ]$/.test(s) && !/^\.git$/i.test(s) && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(s) && !credential.test(s));
}
export function experimentOwnedPath(v: string): boolean {
  const m = /^experiments\/(exp_[a-f0-9]{24})\/(?:(?:work|backups)\/(ap_[a-f0-9]{32})\/(.+)|returns\/(ret_[a-f0-9]{20})\/(return\.json|evidence\/[a-f0-9]{64}\.bin))$/.exec(v);
  return !!m && experimentRelative(v) && v.length <= 240;
}
/** The longest derived name is the backup pre-image; reject before acceptance. */
export function patchFitsArchive(taskId: string, file: string): boolean {
  const apply = 'ap_' + '0'.repeat(32);
  return taskIdValid(taskId) && experimentRelative(file) &&
    experimentOwnedPath(`experiments/${taskId}/work/${apply}/${file}`) &&
    experimentOwnedPath(`experiments/${taskId}/backups/${apply}/files/${file}`);
}
export const returnArchivePath = (task: string, ret: string) => `experiments/${task}/returns/${ret}/return.json`;
export const evidenceArchivePath = (task: string, ret: string, sha: string) => `experiments/${task}/returns/${ret}/evidence/${sha}.bin`;
export type ArchiveReader = (relative: string) => Promise<Buffer | undefined>;
const invalid = (reason: string): never => { throw new StoreError('EXPERIMENT_ARCHIVE_' + reason); };

/** Explicit selection only. Never walk an external return directory, including its parents' junctions. */
export async function readExplicitEvidence(base: string, relative: string, size: number, sha: string): Promise<Buffer> {
  if (!path.isAbsolute(base) || !experimentRelative(relative) || !shaValid(sha) || !Number.isSafeInteger(size) || size < 0 || size > 32 * 1024 * 1024) return invalid('EVIDENCE_INVALID');
  let cursor = path.parse(path.resolve(base)).root;
  for (const part of path.resolve(base).slice(cursor.length).split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, part); const s = await lstat(cursor);
    if (s.isSymbolicLink() || !s.isDirectory()) return invalid('LINK_NOT_ALLOWED');
  }
  const target = await checkedPath(base, relative), info = await lstat(target);
  if (!info.isFile() || info.isSymbolicLink() || info.size !== size) return invalid('EVIDENCE_SIZE');
  const bytes = await readFile(target);
  if (bytes.length !== size || digest(bytes) !== sha) return invalid('EVIDENCE_SHA');
  return bytes;
}

/** Copy only accepted, freshly checked evidence, before recording canonical success. */
export async function archiveVerifiedResults(root: string, task: JournalTask, entry: JournalReturn, runs: { evidence: { path: string; bytes: number; sha256: string; verified: boolean }[] }[]): Promise<void> {
  for (const run of runs) for (const item of run.evidence) if (item.verified) {
    const bytes = await readExplicitEvidence(entry.dir, item.path, item.bytes, item.sha256);
    await immutable(root, evidenceArchivePath(task.taskId, entry.returnId, item.sha256), bytes);
  }
}

/** Pure, bounded graph walk. Journal absolute paths are deliberately never used. */
export async function collectExperimentArchive(doc: ExperimentJournalDoc, journalBytes: Buffer, read: ArchiveReader): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>(), names = new Set<string>(); let total = 0;
  function put(p: string, b: Buffer, expected?: string, size?: number) {
    if (!experimentOwnedPath(p)) return invalid('PATH');
    if (expected && digest(b) !== expected || size !== undefined && b.length !== size) return invalid('BYTES_MISMATCH');
    if (files.has(p)) { if (!files.get(p)!.equals(b)) return invalid('COLLISION'); return; }
    if (names.has(p.toLowerCase())) return invalid('COLLISION');
    if (b.length > 32 * 1024 * 1024 || files.size >= 4096 || total + b.length > 128 * 1024 * 1024) return invalid('LIMIT');
    names.add(p.toLowerCase()); files.set(p, b); total += b.length;
  }
  async function required(p: string, sha?: string, size?: number) {
    if (!experimentOwnedPath(p)) return invalid('PATH');
    const b = await read(p); if (!b) return invalid('MISSING_ATTACHMENT'); put(p, b, sha, size); return b;
  }
  for (const task of doc.tasks) {
    for (const ret of task.returns) put(returnArchivePath(task.taskId, ret.returnId), Buffer.from(ret.content), ret.sha256);
    for (const apply of task.applies) {
      if (apply.state === 'unknown') return invalid('UNRESOLVED_APPLY');
      const returned = task.returns.find(r => r.returnId === apply.returnId);
      const parsedReturn = returned && parseReturnDocument(returned.content);
      if (!parsedReturn || !parsedReturn.ok || !parsedReturn.value.patch) return invalid('PATCH_REPLAY');
      const base = `experiments/${task.taskId}/backups/${apply.applyId}`;
      const manifestBytes = await required(base + '/manifest.json'); let m: any;
      try { m = JSON.parse(manifestBytes.toString('utf8')); } catch { return invalid('MANIFEST'); }
      if (m?.format !== 'paperbus_experiment_apply' || m.version !== 1 || m.taskId !== task.taskId || m.returnId !== apply.returnId || !Array.isArray(m.files) || m.files.length !== apply.files.length) return invalid('MANIFEST');
      for (let i = 0; i < apply.files.length; i++) {
        const f = apply.files[i], mf = m.files[i];
        if (!mf || mf.path !== f.path || mf.preSha256 !== f.preSha256 || mf.postSha256 !== f.postSha256 || !Number.isSafeInteger(mf.bytes) || mf.bytes < 0 || mf.bytes > EXPERIMENT_LIMITS.maxFileBytes + EXPERIMENT_LIMITS.maxPatchBytes) return invalid('MANIFEST');
        const original = f.preSha256 ? await required(base + '/files/' + f.path, f.preSha256) : null;
        const raw = parsedReturn.value.patch.files.find(p => p.path === f.path);
        if (!raw || raw.base_sha256 !== f.preSha256) return invalid('PATCH_REPLAY');
        const parsed = parseUnifiedDiff(raw.unified_diff), one = parsed.files[0];
        if (parsed.problems.length || parsed.files.length !== 1 || !one || one.path !== f.path || one.operation !== raw.operation) return invalid('PATCH_REPLAY');
        const replay = applyHunks(original ? original.toString('utf8') : null, one);
        if (!replay.ok) return invalid('PATCH_REPLAY');
        const expectedPost = Buffer.from(replay.text, 'utf8');
        if (digest(expectedPost) !== f.postSha256 || expectedPost.length !== mf.bytes) return invalid('PATCH_REPLAY');
        const work = `experiments/${task.taskId}/work/${apply.applyId}/${f.path}`;
        if (apply.state === 'applied') await required(work, f.postSha256, mf.bytes);
        else if (f.preSha256) await required(work, f.preSha256);
        else if (await read(work)) return invalid('REVERTED_ADD_PRESENT');
      }
      if (apply.state === 'reverted') {
        const b = await required(base + '/reverted.json'); let r: any;
        try { r = JSON.parse(b.toString('utf8')); } catch { return invalid('REVERT'); }
        if (!Array.isArray(r?.files) || JSON.stringify(r.files) !== JSON.stringify(apply.files.map(f => f.path))) return invalid('REVERT');
      }
    }
    for (const result of task.results) for (const run of result.runs) for (const e of run.evidence) if (e.verified) await required(evidenceArchivePath(task.taskId, result.returnId, e.sha256), e.sha256, e.bytes);
  }
  const manifest = { format: 'paperbus_experiment_archive', version: 1, journalSha256: digest(journalBytes), entries: [...files].map(([path, b]) => ({ path, sha256: digest(b), bytes: b.length })) };
  files.set(EXPERIMENT_ARCHIVE, Buffer.from(encode(manifest))); return files;
}

/** Capture and decode use the same derived closure, not the archive's claims. */
export async function verifyExperimentArchive(doc: ExperimentJournalDoc, journal: Buffer, read: ArchiveReader): Promise<Map<string, Buffer> | null> {
  const raw = await read(EXPERIMENT_ARCHIVE); if (!raw) return null; // legacy packages are historical only
  let m: any; try { m = JSON.parse(raw.toString('utf8')); } catch { return invalid('MANIFEST'); }
  if (m?.format !== 'paperbus_experiment_archive' || m.version !== 1 || m.journalSha256 !== digest(journal) || !Array.isArray(m.entries)) return invalid('MANIFEST');
  const collected = await collectExperimentArchive(doc, journal, read);
  const expected = JSON.parse(collected.get(EXPERIMENT_ARCHIVE)!.toString('utf8'));
  if (JSON.stringify(m) !== JSON.stringify(expected)) return invalid('MANIFEST');
  // return JSON must really exist in the package; generated virtual bytes are only a capture convenience.
  for (const [p, bytes] of collected) if (p !== EXPERIMENT_ARCHIVE) { const actual = await read(p); if (!actual || !actual.equals(bytes)) return invalid('BYTES_MISMATCH'); }
  return collected;
}

export function restoredTaskIds(raw: Buffer): Set<string> {
  let value: any; try { value = JSON.parse(raw.toString('utf8')); } catch { return invalid('RESTORE_CONTEXT'); }
  if (value?.format !== 'paperbus_restored_experiment_history' || value.version !== 1 || !Array.isArray(value.taskIds) || value.taskIds.some((id: unknown) => !taskIdValid(id)) || new Set(value.taskIds).size !== value.taskIds.length) return invalid('RESTORE_CONTEXT');
  return new Set(value.taskIds);
}

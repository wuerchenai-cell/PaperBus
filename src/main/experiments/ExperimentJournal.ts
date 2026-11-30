import { validatePortableJournalTask } from './ExperimentJournalValidation';
import { lstat, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { EvidenceLevel, ExperimentState, ExperimentTaskInput, RepoFileBinding, RepoProblem } from '../../shared/experiment-api';
import { EXPERIMENT_JOURNAL, EXPERIMENT_LIMITS } from '../../shared/experiment-api';
import { atomic, checkedPath, digest, encode, StoreError } from '../store/storage-io';

export interface JournalPreview {
  token: string;
  at: string;
  blocking: string[];
  applicableFiles: number;
}

export interface JournalReturn {
  returnId: string;
  sha256: string;
  kind: 'plan' | 'patch' | 'results';
  receivedAt: string;
  /** 原始返回文件路径与所在目录；证据文件只允许相对该目录解析。 */
  filePath: string;
  dir: string;
  content: string;
  previews: JournalPreview[];
  decision: { kind: 'accepted' | 'rejected'; at: string; reason: string } | null;
}

export interface JournalApply {
  applyId: string;
  returnId: string;
  at: string;
  state: 'applied' | 'reverted' | 'unknown';
  dir: string;
  backupDir: string;
  files: { path: string; preSha256: string | null; postSha256: string }[];
}

export interface JournalResult {
  resultId: string;
  returnId: string;
  at: string;
  runs: { variantId: string; status: string; evidenceLevel: EvidenceLevel; metrics?: { criterionId: string; value: number }[]; evidence: { kind?: 'log' | 'result_file' | 'stdout'; path: string; sha256: string; bytes: number; verified: boolean }[]; notes?: string }[];
  entityIds: string[];
}

export interface JournalTask {
  taskId: string;
  requestId: string;
  state: ExperimentState;
  createdAt: string;
  updatedAt: string;
  input: ExperimentTaskInput;
  packagePath: string | null;
  packageSha256: string | null;
  repo: {
    repoId: string;
    root: string;
    displayPath: string;
    commit: string;
    gitVersion: string;
    files: RepoFileBinding[];
    problems: RepoProblem[];
    dirty: string[];
    checkedAt: string;
  } | null;
  returns: JournalReturn[];
  applies: JournalApply[];
  results: JournalResult[];
  entities: { modelId: string | null; implementationId: string | null; runIds: Record<string, string> };
  history: { at: string; event: string; detail: string }[];
}

export interface ExperimentJournalDoc {
  format: 'paperbus_experiment_journal';
  version: 1;
  updatedAt: string;
  tasks: JournalTask[];
}

const STATES = new Set(['draft', 'exported', 'return_previewed', 'plan_accepted', 'patch_accepted', 'applied', 'result_recorded', 'closed']);

export function emptyJournal(): ExperimentJournalDoc {
  return { format: 'paperbus_experiment_journal', version: 1, updatedAt: new Date(0).toISOString(), tasks: [] };
}

/** 研究包校验与本地读取共用同一份结构判定。 */
export function parseExperimentJournal(text: string): ExperimentJournalDoc {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new StoreError('EXPERIMENT_JOURNAL_INVALID');
  }
  const doc = raw as ExperimentJournalDoc;
  if (!doc || typeof doc !== 'object' || doc.format !== 'paperbus_experiment_journal' || doc.version !== 1 || !Array.isArray(doc.tasks)) {
    throw new StoreError('EXPERIMENT_JOURNAL_INVALID');
  }
  if (doc.tasks.length > EXPERIMENT_LIMITS.maxTasks) throw new StoreError('EXPERIMENT_JOURNAL_TOO_LARGE');
  if (new Set(doc.tasks.map(t => t?.taskId)).size !== doc.tasks.length) throw new StoreError('EXPERIMENT_JOURNAL_INVALID');
  for (const task of doc.tasks) {
    if (!task || typeof task.taskId !== 'string' || !/^exp_[a-f0-9]{24}$/.test(task.taskId)) throw new StoreError('EXPERIMENT_JOURNAL_INVALID');
    if (!STATES.has(task.state)) throw new StoreError('EXPERIMENT_JOURNAL_INVALID');
    if (!task.input || typeof task.input !== 'object' || typeof task.input.title !== 'string') throw new StoreError('EXPERIMENT_JOURNAL_INVALID');
    if (!Array.isArray(task.returns) || !Array.isArray(task.applies) || !Array.isArray(task.results)) throw new StoreError('EXPERIMENT_JOURNAL_INVALID');
    for (const entry of task.returns) {
      if (!entry || typeof entry.content !== 'string' || typeof entry.sha256 !== 'string') throw new StoreError('EXPERIMENT_JOURNAL_INVALID');
      if (digest(entry.content) !== entry.sha256) throw new StoreError('EXPERIMENT_JOURNAL_CONTENT_MISMATCH');
    }
    for (const apply of task.applies) {
      if (!apply || typeof apply.dir !== 'string' || typeof apply.backupDir !== 'string') throw new StoreError('EXPERIMENT_JOURNAL_INVALID');
      if (!['applied', 'reverted', 'unknown'].includes(apply.state)) throw new StoreError('EXPERIMENT_JOURNAL_INVALID');
    }
  }
  for (const task of doc.tasks) validatePortableJournalTask(task);
  return doc;
}

/**
 * 单一 journal：主进程串行写入，绝不与外部进程共享。写入失败不改动原文件。
 */
export class ExperimentJournal {
  private doc: ExperimentJournalDoc = emptyJournal();
  private chain: Promise<unknown> = Promise.resolve();
  private constructor(private readonly root: string) {}

  static async open(vaultRoot: string): Promise<ExperimentJournal> {
    const journal = new ExperimentJournal(path.resolve(vaultRoot));
    await mkdir(path.join(journal.root, 'experiments'), { recursive: true });
    const target = await checkedPath(journal.root, EXPERIMENT_JOURNAL);
    try {
      const info = await lstat(target);
      if (info.isSymbolicLink() || !info.isFile()) throw new StoreError('EXPERIMENT_JOURNAL_INVALID');
      journal.doc = parseExperimentJournal(await readFile(target, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    return journal;
  }

  snapshot(): ExperimentJournalDoc {
    return structuredClone(this.doc);
  }

  task(taskId: string): JournalTask | null {
    return this.doc.tasks.find(task => task.taskId === taskId) ?? null;
  }

  /** 串行变更 + 原子落盘：先写盘成功再替换内存状态。 */
  async mutate<T>(work: (doc: ExperimentJournalDoc) => T | Promise<T>): Promise<T> {
    const next = this.chain.then(async () => {
      const draft = structuredClone(this.doc);
      const value = await work(draft);
      draft.updatedAt = new Date().toISOString();
      if (draft.tasks.length > EXPERIMENT_LIMITS.maxTasks) draft.tasks.splice(0, draft.tasks.length - EXPERIMENT_LIMITS.maxTasks);
      await atomic(this.root, EXPERIMENT_JOURNAL, encode(draft));
      this.doc = draft;
      return value;
    });
    this.chain = next.catch(() => undefined);
    return next;
  }
}

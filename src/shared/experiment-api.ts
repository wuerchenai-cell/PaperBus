import { z } from 'zod';

/**
 * 实验包 / 外部返回 / 结果回收 的唯一契约层。
 * 只描述数据形状，不引入任何 Node 能力；主进程与渲染进程共用。
 */

const Sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const EntityId = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,95}$/);

/** 仓库内相对路径：拒绝绝对路径、盘符、反斜杠、`.`/`..` 段与 `.git` 内部。 */
export const RepoRelativePath = z
  .string()
  .min(1)
  .max(400)
  .refine(value => !value.includes('\\'), 'repo path must use forward slashes')
  .refine(value => !value.includes('\0'), 'repo path must not contain NUL')
  .refine(value => !value.startsWith('/') && !/^[A-Za-z]:/.test(value), 'repo path must be relative')
  .refine(value => value.split('/').every(segment => segment !== '' && segment !== '.' && segment !== '..'), 'repo path must not traverse')
  .refine(value => !/^\.git(\/|$)/i.test(value), 'repo internals are not selectable');

export const ExperimentStateSchema = z.enum([
  'draft',
  'exported',
  'return_previewed',
  'plan_accepted',
  'patch_accepted',
  'applied',
  'result_recorded',
  'closed',
]);
export type ExperimentState = z.infer<typeof ExperimentStateSchema>;

export const EvidenceLevelSchema = z.enum([
  'not_run',
  'external_claimed',
  'external_evidence_verified',
  'local_executed',
]);
export type EvidenceLevel = z.infer<typeof EvidenceLevelSchema>;

export const ExperimentRepoSchema = z
  .object({
    repoId: EntityId,
    paths: z.array(RepoRelativePath).min(1).max(50),
  })
  .strict();

export const ExperimentTaskInputSchema = z
  .object({
    requestId: EntityId,
    title: z.string().min(1).max(300),
    question: z.string().min(1).max(4000),
    papers: z.array(z.object({ paperVersionId: EntityId, assetSha256: Sha256 }).strict()).max(20),
    evidence: z
      .array(
        z
          .object({
            paperVersionId: EntityId,
            assetSha256: Sha256,
            page: z.number().int().min(0).max(100000),
            quote: z.string().min(1).max(2000),
          })
          .strict(),
      )
      .max(200),
    algorithm: z
      .object({
        name: z.string().min(1).max(120),
        description: z.string().max(4000),
        parameters: z.record(z.union([z.string().max(300), z.number(), z.boolean()])),
      })
      .strict(),
    conditions: z.string().max(4000),
    inputs: z
      .array(
        z
          .object({
            label: z.string().min(1).max(200),
            kind: z.enum(['dataset', 'config', 'log', 'result']),
            sha256: Sha256,
            bytes: z.number().int().min(0).max(2 ** 30),
          })
          .strict(),
      )
      .max(50),
    baselines: z
      .array(z.object({ id: EntityId, name: z.string().min(1).max(120), description: z.string().max(1000) }).strict())
      .min(1)
      .max(20),
    variants: z
      .array(
        z
          .object({
            id: EntityId,
            name: z.string().min(1).max(120),
            change: z.string().max(2000),
            expectedEffect: z.string().max(1000),
          })
          .strict(),
      )
      .max(20),
    criteria: z
      .array(
        z
          .object({
            id: EntityId,
            metric: z.string().min(1).max(120),
            direction: z.enum(['higher_better', 'lower_better', 'exact']),
            threshold: z.number().nullable(),
            note: z.string().max(1000),
          })
          .strict(),
      )
      .min(1)
      .max(30),
    dependencies: z
      .array(
        z
          .object({
            name: z.string().min(1).max(120),
            version: z.string().max(60).nullable(),
            license: z.string().max(60).nullable(),
          })
          .strict(),
      )
      .max(50),
    environment: z
      .object({ os: z.string().max(120), runtime: z.string().max(120), notes: z.string().max(2000) })
      .strict(),
    unknowns: z.array(z.string().min(1).max(1000)).max(50),
    repo: ExperimentRepoSchema.nullable(),
    /** 用户对“只读选择 / 仅在隔离副本应用”的显式授权，未确认不得导出。 */
    authorization: z.object({ scope: z.enum(['read_only_selection', 'isolated_copy_only']), confirmed: z.boolean() }).strict(),
  })
  .strict();
export type ExperimentTaskInput = z.infer<typeof ExperimentTaskInputSchema>;

export const ReturnPlanSchema = z
  .object({
    summary: z.string().max(4000),
    steps: z.array(z.string().max(2000)).max(50),
    risks: z.array(z.string().max(2000)).max(50),
    assumptions: z.array(z.string().max(2000)).max(50),
  })
  .strict();

export const ReturnPatchFileSchema = z
  .object({
    path: RepoRelativePath,
    operation: z.enum(['modify', 'add']),
    base_sha256: Sha256.nullable(),
    post_sha256: Sha256.nullable(),
    unified_diff: z.string().min(1).max(400000),
  })
  .strict();

export const ReturnPatchSchema = z
  .object({
    base_commit: z.string().regex(/^[a-f0-9]{40}$/),
    files: z.array(ReturnPatchFileSchema).min(1).max(50),
  })
  .strict();

export const ReturnEvidenceSchema = z
  .object({
    kind: z.enum(['log', 'result_file', 'stdout']),
    path: z.string().min(1).max(400),
    sha256: Sha256,
    bytes: z.number().int().min(0).max(2 ** 30),
  })
  .strict();

export const ReturnRunSchema = z
  .object({
    id: EntityId,
    variantId: EntityId,
    status: z.enum(['succeeded', 'failed', 'cancelled', 'not_run']),
    metrics: z.array(z.object({ criterionId: EntityId, value: z.number() }).strict()).max(50),
    evidence: z.array(ReturnEvidenceSchema).max(50),
    notes: z.string().max(4000),
  })
  .strict();

export const ReturnResultsSchema = z
  .object({ runs: z.array(ReturnRunSchema).min(1).max(50), notes: z.string().max(4000) })
  .strict();

export const ExperimentReturnSchema = z
  .object({
    format: z.literal('paperbus_experiment_return'),
    version: z.literal(1),
    task_id: z.string().min(1).max(120),
    task_sha256: Sha256,
    kind: z.enum(['plan', 'patch', 'results']),
    plan: ReturnPlanSchema.nullable(),
    patch: ReturnPatchSchema.nullable(),
    results: ReturnResultsSchema.nullable(),
  })
  .strict();
export type ExperimentReturn = z.infer<typeof ExperimentReturnSchema>;

export interface RepoFileBinding {
  path: string;
  blobSha1: string;
  sha256: string;
  bytes: number;
}

export interface RepoProblem {
  path: string;
  code: string;
  detail: string;
}

export interface RepoBaselineView {
  repoId: string;
  displayPath: string;
  commit: string;
  gitVersion: string;
  files: RepoFileBinding[];
  problems: RepoProblem[];
  dirty: string[];
}

export interface HunkRange {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
}

export interface PatchFilePreview {
  path: string;
  operation: 'modify' | 'add';
  hunks: HunkRange[];
  added: number;
  removed: number;
  baseSha256: string | null;
  expectedPostSha256: string | null;
  computedPostSha256: string | null;
  applicable: boolean;
  reasons: string[];
}

export interface PreviewRun {
  id: string;
  variantId: string;
  status: 'succeeded' | 'failed' | 'cancelled' | 'not_run';
  metrics: { criterionId: string; value: number }[];
  evidence: { kind: 'log' | 'result_file' | 'stdout'; path: string; sha256: string; bytes: number; verified: boolean }[];
  notes: string;
  evidenceLevel: EvidenceLevel;
}

export interface ReturnPreview {
  previewToken: string;
  taskId: string;
  returnSha256: string;
  kind: 'plan' | 'patch' | 'results';
  plan: { summary: string; steps: string[]; risks: string[]; assumptions: string[] } | null;
  patch: {
    baseCommit: string;
    commitMatches: boolean;
    files: PatchFilePreview[];
    added: number;
    removed: number;
    applicableFiles: number;
  } | null;
  results: { runs: PreviewRun[]; notes: string } | null;
  blocking: string[];
  warnings: string[];
}

export interface ExperimentTaskSummary {
  title: string;
  algorithm: string;
  baselineCount: number;
  variantCount: number;
  criterionCount: number;
}

export interface ExperimentTaskView {
  taskId: string;
  requestId: string;
  state: ExperimentState;
  createdAt: string;
  updatedAt: string;
  summary: ExperimentTaskSummary;
  packageSha256: string | null;
  papers: { paperVersionId: string; assetSha256: string }[];
  baselines: { id: string; name: string }[];
  variants: { id: string; name: string }[];
  criteria: { id: string; metric: string; direction: 'higher_better' | 'lower_better' | 'exact'; threshold: number | null; note: string }[];
  repo: { repoId: string; displayPath: string; commit: string; fileCount: number; dirty: string[]; problems: RepoProblem[] } | null;
  returns: { returnId: string; kind: 'plan' | 'patch' | 'results'; sha256: string; receivedAt: string; decision: 'accepted' | 'rejected' | null }[];
  applies: { applyId: string; state: 'applied' | 'reverted' | 'unknown'; at: string; files: { path: string; preSha256: string | null; postSha256: string }[] }[];
  results: {
    resultId: string;
    at: string;
    runs: {
      variantId: string;
      status: string;
      evidenceLevel: EvidenceLevel;
      metrics: { criterionId: string; value: number }[];
      evidence: { kind: 'log' | 'result_file' | 'stdout'; path: string; sha256: string; bytes: number; verified: boolean }[];
      notes: string;
    }[];
  }[];
  history: { at: string; event: string; detail: string }[];
}

export type ExpResult<T> =
  | ({ status: 'ok' } & T)
  | { status: 'error'; code: string; message: string }
  | { status: 'cancelled' };

export type ExpAck<T> = ExpResult<T>;

/** 渲染层可见的最小接口；不含任意路径读写、不含 shell、不含仓库内部路径。 */
export interface ExperimentApi {
  chooseRepo(): Promise<ExpResult<{ repo: RepoBaselineView }>>;
  listTasks(): Promise<{ tasks: ExperimentTaskView[] }>;
  createTask(input: ExperimentTaskInput): Promise<ExpResult<{ task: ExperimentTaskView }>>;
  exportTask(request: { taskId: string }): Promise<ExpResult<{ task: ExperimentTaskView; taskPath: string; taskSha256: string }>>;
  importReturn(request: { taskId: string }): Promise<ExpResult<{ preview: ReturnPreview; task: ExperimentTaskView }>>;
  acceptPlan(request: { taskId: string; previewToken: string; confirmed: true }): Promise<ExpResult<{ task: ExperimentTaskView }>>;
  acceptPatch(request: { taskId: string; previewToken: string; confirmed: true }): Promise<ExpResult<{ task: ExperimentTaskView; implementationId: string; runIds: string[] }>>;
  applyPatch(request: { taskId: string; previewToken: string; confirmed: true }): Promise<ExpResult<{ task: ExperimentTaskView; applyId: string; files: { path: string; postSha256: string }[] }>>;
  undoApply(request: { taskId: string; applyId: string }): Promise<ExpResult<{ task: ExperimentTaskView; reverted: string[] }>>;
  recordResults(request: { taskId: string; previewToken: string; confirmed: true }): Promise<ExpResult<{ task: ExperimentTaskView }>>;
  rejectReturn(request: { taskId: string; previewToken: string; reason: string }): Promise<ExpResult<{ task: ExperimentTaskView }>>;
  readTask(request: { taskId: string }): Promise<ExpResult<{ task: ExperimentTaskView }>>;
}

declare global {
  interface Window {
    paperbusExperiment?: ExperimentApi;
  }
}

export const EXPERIMENT_JOURNAL = 'experiments/journal.json';
export const EXPERIMENT_LIMITS = {
  maxTasks: 60,
  maxReturns: 12,
  maxApplies: 8,
  maxHistory: 200,
  /** 单文件上限：超过即视为超大目标，拒绝进入补丁通道。 */
  maxFileBytes: 2 * 1024 * 1024,
  maxTotalBytes: 8 * 1024 * 1024,
  maxFiles: 50,
  maxPatchBytes: 400 * 1024,
  maxEvidenceBytes: 32 * 1024 * 1024,
} as const;

import { archiveVerifiedResults, experimentRelative, patchFitsArchive, EXPERIMENT_RESTORED, restoredTaskIds } from './ExperimentArchive';
import { checkedPath } from '../store/storage-io';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  EXPERIMENT_LIMITS,
  type ExperimentTaskInput,
  type ExperimentTaskView,
  type PatchFilePreview,
  type PreviewRun,
  type ReturnPreview,
  type RepoBaselineView,
} from '../../shared/experiment-api';
import { VaultStore } from '../store/VaultStore';
import { CommandService } from '../store/CommandService';
import { digest, encode, StoreError } from '../store/storage-io';
import schema from '../../shared/schemas/entities.schema.json';
import { ExperimentJournal, type JournalReturn, type JournalTask, parseExperimentJournal } from './ExperimentJournal';
import { bindBaseline, inspectRepo, readBaselineFile, verifyBaselineUnchanged, type RepoRef } from './RepoBaseline';
import { applyHunks, parseUnifiedDiff, type ParsedPatchFile } from './PatchParser';
import { IsolatedApplyService, type ApplyFilePlan } from './IsolatedApply';
import { compareCriteria, deriveEvidenceLevel, verifyEvidenceFiles } from './ResultIntake';
import { parseReturnDocument, parseTaskInput } from './ExperimentContract';

export interface ExperimentDialogs {
  chooseRepoRoot?: () => Promise<string | null>;
  savePackage?: (suggestedName: string) => Promise<string | null>;
  openReturn?: () => Promise<string | null>;
}

type Failure = { status: 'error'; code: string; message: string };

const fail = (code: string, message: string): Failure => ({ status: 'error', code, message });
const nowIso = () => new Date().toISOString();
const short = (value: string, length = 20) => digest(value).slice(0, length);

function summarize(input: ExperimentTaskInput): ExperimentTaskView['summary'] {
  return {
    title: input.title,
    algorithm: input.algorithm.name,
    baselineCount: input.baselines.length,
    variantCount: input.variants.length,
    criterionCount: input.criteria.length,
  };
}

function toView(task: JournalTask, restored = false): ExperimentTaskView {
  return {
    taskId: task.taskId,
    requestId: task.requestId,
    state: task.state,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    summary: summarize(task.input),
    packageSha256: task.packageSha256,
    papers: task.input.papers.map(item => ({ paperVersionId: item.paperVersionId, assetSha256: item.assetSha256 })),
    baselines: task.input.baselines.map(item => ({ id: item.id, name: item.name })),
    variants: task.input.variants.map(item => ({ id: item.id, name: item.name })),
    criteria: task.input.criteria.map(item => ({ id: item.id, metric: item.metric, direction: item.direction, threshold: item.threshold, note: item.note })),
    repo: task.repo
      ? {
          repoId: task.repo.repoId,
          displayPath: task.repo.displayPath,
          commit: task.repo.commit,
          fileCount: task.repo.files.length,
          dirty: [...task.repo.dirty],
          problems: [...task.repo.problems],
        }
      : null,
    returns: task.returns.map(entry => ({
      returnId: entry.returnId,
      kind: entry.kind,
      sha256: entry.sha256,
      receivedAt: entry.receivedAt,
      decision: entry.decision ? entry.decision.kind : null,
    })),
    applies: task.applies.map(entry => ({ applyId: entry.applyId, state: entry.state, at: entry.at, files: entry.files })),
    results: task.results.map(entry => ({
      resultId: entry.resultId,
      at: entry.at,
      runs: entry.runs.map(run => ({ variantId: run.variantId, status: run.status, evidenceLevel: run.evidenceLevel, metrics: run.metrics ?? [], evidence: run.evidence.map(item => ({ kind: item.kind ?? 'log', path: item.path, sha256: item.sha256, bytes: item.bytes, verified: item.verified })), notes: run.notes ?? '' })),
    })),
    history: [...task.history.slice(-20), ...(restored ? [{ at: task.updatedAt, event: 'restored_history_read_only', detail: '恢复的实验历史仅供查看；附件以研究包中实际保存的内容为准。旧路径、授权及预览票据不再可用。继续实验请重新选择仓库并创建新实验包；旧包若未包含附件需重新选取原始返回。' }] : [])],
  };
}

function countLines(file: ParsedPatchFile) {
  let added = 0;
  let removed = 0;
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.startsWith('+')) added += 1;
      else if (line.startsWith('-')) removed += 1;
    }
  }
  return { added, removed };
}

interface PatchReview {
  files: PatchFilePreview[];
  plans: ApplyFilePlan[];
  blocking: string[];
  warnings: string[];
  added: number;
  removed: number;
}

export class ExperimentService {
  private readonly repos = new Map<string, RepoRef>();

  private constructor(
    private readonly vaultRoot: string,
    private readonly journal: ExperimentJournal,
    private readonly dialogs: ExperimentDialogs,
    private readonly applier: IsolatedApplyService,
    private readonly vault: VaultStore,
    private readonly commands: CommandService,
    private readonly restored: Set<string>,
  ) {}

  static async open(vaultRoot: string, dialogs: ExperimentDialogs = {}): Promise<ExperimentService> {
    let restored = new Set<string>();
    try { restored = restoredTaskIds(await readFile(await checkedPath(vaultRoot, EXPERIMENT_RESTORED))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const journal = await ExperimentJournal.open(vaultRoot);
    const vault = await VaultStore.openExisting(path.resolve(vaultRoot));
    const service = new ExperimentService(vaultRoot, journal, dialogs, new IsolatedApplyService(vaultRoot), vault, new CommandService(vault, schema), restored);
    await service.reconcileApplies();
    return service;
  }

  /** 研究包校验用：与本地读取完全同一份判定。 */
  static parseJournal = parseExperimentJournal;

  /** 只读核对：重开时把“提交中断”的应用标成 unknown，绝不自动重放补丁。 */
  private async reconcileApplies(): Promise<void> {
    const doc = this.journal.snapshot();
    const changes: { taskId: string; applyId: string; state: 'applied' | 'reverted' | 'unknown' }[] = [];
    for (const task of doc.tasks) {
      if (this.restored.has(task.taskId)) continue;
      for (const apply of task.applies) {
        if (apply.state === 'reverted') continue;
        const verdict = await this.applier.reconcile({ taskId: task.taskId, applyId: apply.applyId, files: apply.files });
        if (verdict !== apply.state) changes.push({ taskId: task.taskId, applyId: apply.applyId, state: verdict });
      }
    }
    if (!changes.length) return;
    await this.journal.mutate(draft => {
      for (const change of changes) {
        const task = draft.tasks.find(item => item.taskId === change.taskId);
        const apply = task?.applies.find(item => item.applyId === change.applyId);
        if (task && apply && apply.state !== change.state) {
          apply.state = change.state;
          task.history.push({ at: nowIso(), event: 'apply_reconciled', detail: `隔离副本实际状态：${change.state}` });
        }
      }
    });
  }

  private requireTask(taskId: string): JournalTask {
    if (typeof taskId !== 'string') throw new StoreError('EXPERIMENT_TASK_INVALID');
    const task = this.journal.task(taskId);
    if (!task) throw new StoreError('EXPERIMENT_TASK_NOT_FOUND');
    return task;
  }

  private requireReturn(task: JournalTask, previewToken: string): { entry: JournalReturn; token: string } {
    if (typeof previewToken !== 'string' || !/^pvt_[a-f0-9]{40}$/.test(previewToken)) throw new StoreError('EXPERIMENT_PREVIEW_REQUIRED');
    for (const entry of task.returns) {
      if (entry.previews.some(preview => preview.token === previewToken)) return { entry, token: previewToken };
    }
    throw new StoreError('EXPERIMENT_PREVIEW_REQUIRED');
  }

  async chooseRepo(): Promise<{ status: 'ok'; repo: RepoBaselineView } | Failure | { status: 'cancelled' }> {
    if (!this.dialogs.chooseRepoRoot) return fail('REPO_DIALOG_UNAVAILABLE', '当前环境没有选择仓库的入口。');
    const chosen = await this.dialogs.chooseRepoRoot();
    if (!chosen) return { status: 'cancelled' };
    try {
      const ref = await inspectRepo(chosen);
      this.repos.set(ref.repoId, ref);
      return {
        status: 'ok',
        repo: { repoId: ref.repoId, displayPath: ref.displayPath, commit: ref.commit, gitVersion: ref.gitVersion, files: [], problems: [], dirty: [] },
      };
    } catch (error) {
      const code = (error as StoreError).code ?? 'REPO_INSPECT_FAILED';
      const messages: Record<string, string> = {
        REPO_NOT_GIT: '所选目录不是 git 仓库。',
        REPO_NOT_TOPLEVEL: '请选择仓库根目录，而不是其中的子目录。',
        REPO_LINK_NOT_ALLOWED: '不接受软链接目录。',
        REPO_PATH_INVALID: '仓库路径无效。',
      };
      return fail(code, messages[code] ?? '无法读取该仓库，请检查后重试。');
    }
  }

  listTasks(): { tasks: ExperimentTaskView[] } {
    const tasks = this.journal.snapshot().tasks.map(t => toView(t, this.restored.has(t.taskId)));
    tasks.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { tasks };
  }

  readTask(input: { taskId: string }): { status: 'ok'; task: ExperimentTaskView } | Failure {
    try {
      return { status: 'ok', task: toView(this.requireTask(input?.taskId), this.restored.has(input?.taskId)) };
    } catch (error) {
      return fail((error as StoreError).code ?? 'EXPERIMENT_TASK_NOT_FOUND', '找不到该实验包。');
    }
  }

  async createTask(raw: unknown): Promise<{ status: 'ok'; task: ExperimentTaskView } | Failure> {
    const parsedInput = parseTaskInput(raw);
    if (!parsedInput.ok) return fail('EXPERIMENT_INPUT_INVALID', `实验包内容不完整或格式不正确：${parsedInput.detail}`);
    const input: ExperimentTaskInput = parsedInput.value;
    const existing = this.journal.snapshot().tasks.find(task => task.requestId === input.requestId);
    if (existing) return isDeepStrictEqual(existing.input, input)
      ? { status: 'ok', task: toView(existing) }
      : fail('EXPERIMENT_REQUEST_REUSED', '该创建请求已用于不同内容，请先核对原任务；未修改原任务。');

    let repo: JournalTask['repo'] = null;
    if (input.repo) {
      const ref = this.repos.get(input.repo.repoId);
      if (!ref) return fail('REPO_SELECTION_REQUIRED', '请重新选择基准仓库：仅在本次会话内保留只读选择。');
      try {
        const bound = await bindBaseline(ref, input.repo.paths);
        repo = {
          repoId: bound.repoId,
          root: bound.root,
          displayPath: bound.displayPath,
          commit: bound.commit,
          gitVersion: bound.gitVersion,
          files: bound.files,
          problems: bound.problems,
          dirty: bound.dirty,
          checkedAt: nowIso(),
        };
      } catch (error) {
        return fail((error as StoreError).code ?? 'REPO_BIND_FAILED', '无法绑定仓库基准，请检查文件权限与路径。');
      }
    }
    const at = nowIso();
    const taskId = 'exp_' + short(input.requestId + '|' + at + '|' + randomUUID(), 24);
    const created = await this.journal.mutate<JournalTask | Failure>(draft => {
      // The journal queue is the single creation boundary, including concurrent IPC calls.
      const concurrent = draft.tasks.find(task => task.requestId === input.requestId);
      if (concurrent) return isDeepStrictEqual(concurrent.input, input)
        ? concurrent
        : fail('EXPERIMENT_REQUEST_REUSED', '该创建请求已用于不同内容，请先核对原任务；未修改原任务。');
      const task: JournalTask = {
        taskId,
        requestId: input.requestId,
        state: 'draft',
        createdAt: at,
        updatedAt: at,
        input,
        packagePath: null,
        packageSha256: null,
        repo,
        returns: [],
        applies: [],
        results: [],
        entities: { modelId: null, implementationId: null, runIds: {} },
        history: [{ at, event: 'created', detail: repo ? `绑定仓库 ${repo.commit.slice(0, 12)}，${repo.files.length} 个文件` : '独立实验草案（未绑定仓库）' }],
      };
      draft.tasks.push(task);
      return task;
    });
    if ('status' in created) return created;
    return { status: 'ok', task: toView(created) };
  }

  private buildPackage(task: JournalTask): Record<string, unknown> {
    const { input } = task;
    return {
      format: 'paperbus_experiment_task',
      version: 1,
      task_id: task.taskId,
      request_id: task.requestId,
      created_at: task.createdAt,
      title: input.title,
      question: input.question,
      papers: input.papers,
      evidence: input.evidence,
      algorithm: input.algorithm,
      conditions: input.conditions,
      inputs: input.inputs,
      baselines: input.baselines,
      variants: input.variants,
      criteria: input.criteria,
      dependencies: input.dependencies,
      environment: input.environment,
      unknowns: input.unknowns,
      repo: task.repo
        ? {
            repo_id: task.repo.repoId,
            commit: task.repo.commit,
            files: task.repo.files.map(file => ({ path: file.path, blob_sha1: file.blobSha1, sha256: file.sha256, bytes: file.bytes })),
            dirty: task.repo.dirty,
          }
        : null,
      patch_contract: task.repo
        ? {
            allowed_operations: ['modify', 'add'],
            base_commit: task.repo.commit,
            max_files: EXPERIMENT_LIMITS.maxFiles,
            max_file_bytes: EXPERIMENT_LIMITS.maxFileBytes,
            max_patch_bytes: EXPERIMENT_LIMITS.maxPatchBytes,
            file_sha256: Object.fromEntries(task.repo.files.map(file => [file.path, file.sha256])),
          }
        : null,
      authorization: {
        scope: input.authorization.scope,
        user_confirmed: input.authorization.confirmed,
        granted_at: task.createdAt,
      },
      state_machine: ['draft', 'exported', 'return_previewed', 'plan_accepted', 'patch_accepted', 'applied', 'result_recorded'],
      notes: '计划与运行状态不得混称：PaperBus 只把带证据文件且摘要核验通过的结果标为 external_evidence_verified，本机从不执行外部代码。',
    };
  }

  async exportTask(input: { taskId: string }): Promise<{ status: 'ok'; task: ExperimentTaskView; taskPath: string; taskSha256: string } | Failure | { status: 'cancelled' }> {
    let task: JournalTask;
    try {
      task = this.requireTask(input?.taskId);
    } catch {
      return fail('EXPERIMENT_TASK_NOT_FOUND', '找不到该实验包。');
    }
    if (this.restored.has(task.taskId)) return fail('EXPERIMENT_RESTORED_HISTORY_READ_ONLY', '恢复的实验历史仅供查看；请重新选择仓库并创建新实验包，旧授权与预览票据不再可用。');

    if (!task.input.authorization.confirmed) return fail('AUTHORIZATION_REQUIRED', '请先确认只读选择与隔离副本的授权范围。');
    if (task.repo?.problems.length) return fail('REPO_BASELINE_INVALID', '基准文件仍有被拒绝的目标，请先修正后再导出。');
    if (task.repo?.dirty.length) return fail('BASELINE_DIRTY', `以下文件与提交不一致，需先提交或还原：${task.repo.dirty.join('、')}`);
    if (task.repo) {
      // 绑定时的 dirty 只是快照：导出前必须再核对一次真实字节，否则会把漂移后的工作区当成外部 Agent 的基准。
      const unchanged = await verifyBaselineUnchanged(task.repo);
      if (!unchanged.ok) return fail(unchanged.code, `基准仓库在绑定后发生变化：${unchanged.detail}。请提交或还原后重新创建实验包。`);
    }
    if (!this.dialogs.savePackage) return fail('PACKAGE_DIALOG_UNAVAILABLE', '当前环境没有保存入口。');
    const content = encode(this.buildPackage(task));
    const suggested = `PaperBus-实验包-${task.input.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 50)}.json`;
    const chosen = await this.dialogs.savePackage(suggested);
    if (!chosen) return { status: 'cancelled' };
    if (!path.isAbsolute(chosen) || chosen.includes('\0')) return fail('PACKAGE_PATH_INVALID', '保存路径无效。');
    try {
      await writeFile(chosen, content, 'utf8');
    } catch {
      return fail('PACKAGE_WRITE_FAILED', '无法写入实验包文件，请检查目标文件夹。');
    }
    const sha = digest(content);
    await this.journal.mutate(draft => {
      const target = draft.tasks.find(item => item.taskId === task.taskId)!;
      target.packagePath = chosen;
      target.packageSha256 = sha;
      if (target.state === 'draft') target.state = 'exported';
      target.updatedAt = nowIso();
      target.history.push({ at: nowIso(), event: 'exported', detail: `${content.length} 字节 / ${sha.slice(0, 12)}` });
    });
    return { status: 'ok', task: toView(this.journal.task(task.taskId)!), taskPath: chosen, taskSha256: sha };
  }

  private async reviewPatch(task: JournalTask, patch: { base_commit: string; files: { path: string; operation: 'modify' | 'add'; base_sha256: string | null; post_sha256: string | null; unified_diff: string }[] }): Promise<PatchReview> {
    const blocking: string[] = [];
    const warnings: string[] = [];
    const files: PatchFilePreview[] = [];
    const plans: ApplyFilePlan[] = [];
    if (!task.repo) return { files, plans, blocking: ['NO_REPO_BASELINE'], warnings: ['本任务没有绑定仓库，只能接受计划，不接受补丁。'], added: 0, removed: 0 };
    if (task.repo.problems.length) blocking.push('BASELINE_HAS_PROBLEMS');
    if (task.repo.dirty.length) blocking.push('BASELINE_DIRTY');
    if (patch.base_commit !== task.repo.commit) blocking.push('PATCH_BASE_COMMIT_MISMATCH');
    const unchanged = await verifyBaselineUnchanged(task.repo);
    if (!unchanged.ok) blocking.push(unchanged.code);
    if (patch.files.length > EXPERIMENT_LIMITS.maxFiles) blocking.push('PATCH_FILE_COUNT_EXCEEDED');
    const seen = new Set<string>();
    let added = 0;
    let removed = 0;

    for (const file of patch.files) {
      if (!experimentRelative(file.path)) {
        files.push({ path: file.path, operation: file.operation, hunks: [], added: 0, removed: 0, baseSha256: file.base_sha256, expectedPostSha256: file.post_sha256, computedPostSha256: null, applicable: false, reasons: ['PATCH_PATH_INVALID'] });
        continue;
      }
      if (!patchFitsArchive(task.taskId, file.path)) {
        files.push({ path: file.path, operation: file.operation, hunks: [], added: 0, removed: 0, baseSha256: file.base_sha256, expectedPostSha256: file.post_sha256, computedPostSha256: null, applicable: false, reasons: ['PATCH_OWNED_PATH_TOO_LONG'] });
        continue;
      }
      if (seen.has(file.path)) {
        blocking.push('PATCH_DUPLICATE_PATH');
        continue;
      }
      seen.add(file.path);
      const reasons: string[] = [];
      const parsed = parseUnifiedDiff(file.unified_diff);
      if (parsed.problems.length) reasons.push(...parsed.problems);
      if (parsed.files.length !== 1) reasons.push('PATCH_MULTI_FILE_UNSUPPORTED');
      const parsedFile = parsed.files[0];
      if (!parsedFile) {
        files.push({ path: file.path, operation: file.operation, hunks: [], added: 0, removed: 0, baseSha256: file.base_sha256, expectedPostSha256: file.post_sha256, computedPostSha256: null, applicable: false, reasons });
        continue;
      }
      if (parsedFile.path !== file.path) reasons.push('PATCH_PATH_MISMATCH');
      if (parsedFile.operation !== file.operation) reasons.push('PATCH_OPERATION_MISMATCH');
      const counts = countLines(parsedFile);
      added += counts.added;
      removed += counts.removed;

      const binding = task.repo.files.find(item => item.path === file.path);
      let base: Buffer | null = null;
      if (file.operation === 'modify') {
        if (!binding) {
          reasons.push('PATCH_PATH_OUTSIDE_BASELINE');
        } else {
          if (file.base_sha256 !== binding.sha256) reasons.push('PATCH_BASE_SHA_MISMATCH');
          try {
            base = await readBaselineFile(task.repo, binding);
          } catch {
            reasons.push('BASELINE_FILE_CHANGED');
          }
        }
      } else {
        if (binding) reasons.push('PATCH_ADD_EXISTING_FILE');
        try {
          const info = await lstat(path.join(task.repo.root, ...file.path.split('/')));
          if (info.isSymbolicLink() || !info.isFile()) reasons.push('PATCH_ADD_TARGET_NOT_FILE');
          else reasons.push('PATCH_ADD_EXISTING_IN_WORKTREE');
        } catch {
          // 不存在是正确的：新增文件必须真的不存在。
        }
        if (file.base_sha256 !== null) reasons.push('PATCH_ADD_BASE_NOT_NULL');
      }

      let computed: string | null = null;
      if (!reasons.length) {
        const applied = applyHunks(base ? base.toString('utf8') : null, parsedFile);
        if (!applied.ok) reasons.push(...applied.reasons);
        else {
          const post = Buffer.from(applied.text, 'utf8');
          computed = digest(post);
          if (computed === (base ? digest(base) : '')) reasons.push('PATCH_NO_CHANGE');
          if (file.post_sha256 !== null && file.post_sha256 !== computed) reasons.push('PATCH_POST_SHA_MISMATCH');
          if (!reasons.length) plans.push({ path: file.path, base, post });
        }
      }
      files.push({
        path: file.path,
        operation: file.operation,
        hunks: parsedFile.hunks.map(hunk => ({ oldStart: hunk.oldStart, oldLines: hunk.oldLines, newStart: hunk.newStart, newLines: hunk.newLines })),
        added: counts.added,
        removed: counts.removed,
        baseSha256: file.base_sha256,
        expectedPostSha256: file.post_sha256,
        computedPostSha256: computed,
        applicable: reasons.length === 0,
        reasons: [...new Set(reasons)],
      });
    }
    if (files.some(file => !file.applicable)) blocking.push('PATCH_NOT_APPLICABLE');
    return { files, plans, blocking: [...new Set(blocking)], warnings, added, removed };
  }

  private async computePreview(task: JournalTask, entry: JournalReturn): Promise<ReturnPreview> {
    const blocking: string[] = [];
    const warnings: string[] = [];
    const contract = parseReturnDocument(entry.content);
    if (!contract.ok) return { previewToken: '', taskId: task.taskId, returnSha256: entry.sha256, kind: entry.kind, plan: null, patch: null, results: null, blocking: [contract.code], warnings: [] };
    const parsed = contract.value;
    if (parsed.task_id !== task.taskId) blocking.push('TASK_ID_MISMATCH');
    if (parsed.task_sha256 !== task.packageSha256) blocking.push('TASK_SHA_MISMATCH');
    if (parsed.kind === 'plan' && !parsed.plan) blocking.push('PLAN_SECTION_MISSING');
    if (parsed.kind === 'patch' && !parsed.patch) blocking.push('PATCH_SECTION_MISSING');
    if (parsed.kind === 'results' && !parsed.results) blocking.push('RESULTS_SECTION_MISSING');

    let patch: ReturnPreview['patch'] = null;
    if (parsed.kind === 'patch' && parsed.patch) {
      const review = await this.reviewPatch(task, parsed.patch);
      blocking.push(...review.blocking);
      warnings.push(...review.warnings);
      const applicableFiles = review.files.filter(file => file.applicable).length;
      patch = {
        baseCommit: parsed.patch.base_commit,
        commitMatches: Boolean(task.repo && parsed.patch.base_commit === task.repo.commit),
        files: review.files,
        added: review.added,
        removed: review.removed,
        applicableFiles,
      };
    }

    let results: ReturnPreview['results'] = null;
    if (parsed.kind === 'results' && parsed.results) {
      const runnableIds = new Set([...task.input.baselines, ...task.input.variants].map(item => item.id));
      const runs: PreviewRun[] = [];
      for (const run of parsed.results.runs) {
        if (!runnableIds.has(run.variantId)) blocking.push(`UNKNOWN_VARIANT:${run.variantId}`);
        const verdict = await verifyEvidenceFiles(entry.dir, run.evidence);
        for (const problem of verdict.problems) {
          if (problem.startsWith('EVIDENCE_MISSING') || problem.startsWith('EVIDENCE_NOT_A_FILE') || problem.startsWith('EVIDENCE_PATH_INVALID')) {
            warnings.push(problem);
          } else blocking.push(problem);
        }
        const level = deriveEvidenceLevel({ status: run.status, evidenceCount: run.evidence.length, evidenceVerified: verdict.verified });
        if (run.status === 'succeeded' && level === 'external_claimed') warnings.push(`UNVERIFIED_CLAIM:${run.variantId}`);
        if (run.status === 'cancelled') warnings.push(`CANCELLED_RUN_KEPT:${run.variantId}`);
        runs.push({
          id: run.id,
          variantId: run.variantId,
          status: run.status,
          metrics: run.metrics,
          evidence: run.evidence.map(item => ({ ...item, verified: verdict.resolved.includes(item.path) })),
          notes: run.notes,
          evidenceLevel: level,
        });
      }
      const criteria = compareCriteria(runs, task.input.criteria.map(criterion => ({ id: criterion.id, direction: criterion.direction, threshold: criterion.threshold })));
      warnings.push(...criteria.warnings);
      results = { runs, notes: parsed.results.notes };
    }

    return {
      previewToken: '',
      taskId: task.taskId,
      returnSha256: entry.sha256,
      kind: parsed.kind,
      plan: parsed.plan ?? null,
      patch,
      results,
      blocking: [...new Set(blocking)],
      warnings: [...new Set(warnings)],
    };
  }

  async importReturn(input: { taskId: string }): Promise<{ status: 'ok'; preview: ReturnPreview; task: ExperimentTaskView } | Failure | { status: 'cancelled' }> {
    let task: JournalTask;
    try {
      task = this.requireTask(input?.taskId);
    } catch {
      return fail('EXPERIMENT_TASK_NOT_FOUND', '找不到该实验包。');
    }
    if (this.restored.has(task.taskId)) return fail('EXPERIMENT_RESTORED_HISTORY_READ_ONLY', '恢复的实验历史仅供查看；请重新选择仓库并创建新实验包，旧授权与预览票据不再可用。');

    if (!task.packageSha256) return fail('PACKAGE_NOT_EXPORTED', '请先导出实验包，再导入外部返回。');
    if (!this.dialogs.openReturn) return fail('RETURN_DIALOG_UNAVAILABLE', '当前环境没有导入入口。');
    const chosen = await this.dialogs.openReturn();
    if (!chosen) return { status: 'cancelled' };
    if (!path.isAbsolute(chosen) || chosen.includes('\0')) return fail('RETURN_PATH_INVALID', '返回文件路径无效。');
    let content: string;
    try {
      const info = await lstat(chosen);
      if (info.isSymbolicLink() || !info.isFile()) return fail('RETURN_NOT_A_FILE', '请选择普通 JSON 文件。');
      if (info.size > 4 * 1024 * 1024) return fail('RETURN_TOO_LARGE', '返回文件超过 4 MiB 上限。');
      content = await readFile(chosen, 'utf8');
    } catch {
      return fail('RETURN_READ_FAILED', '无法读取该返回文件。');
    }
    const contract = parseReturnDocument(content);
    if (!contract.ok) {
      const code = contract.code === 'EXPERIMENT_JSON_DUPLICATE_KEY' ? 'RETURN_DUPLICATE_KEY' : 'RETURN_INVALID';
      return fail(code, code === 'RETURN_DUPLICATE_KEY' ? '返回文件里有重复键，无法判断哪份内容为准，已拒绝。' : `返回文件不符合 PaperBus 实验返回契约：${contract.detail}`);
    }
    const parsed = contract.value;
    const sha = digest(content);
    const entry: JournalReturn = {
      returnId: 'ret_' + short(sha, 20),
      sha256: sha,
      kind: parsed.kind,
      receivedAt: nowIso(),
      filePath: chosen,
      dir: path.dirname(chosen),
      content,
      previews: [],
      decision: null,
    };
    const preview = await this.computePreview(task, entry);
    const token = 'pvt_' + digest(task.taskId + '|' + sha + '|' + randomUUID()).slice(0, 40);
    preview.previewToken = token;
    try { await this.journal.mutate(draft => {
      const target = draft.tasks.find(item => item.taskId === task.taskId)!;
      let stored = target.returns.find(item => item.sha256 === sha);
      if (stored) {
        stored.filePath = chosen;
        stored.dir = path.dirname(chosen);
        stored.receivedAt = entry.receivedAt;
      } else {
        if (target.returns.length >= EXPERIMENT_LIMITS.maxReturns) {
          const referenced = new Set([...target.applies.map(a => a.returnId), ...target.results.map(r => r.returnId)]);
          const disposable = target.returns.findIndex(r => !referenced.has(r.returnId) && r.decision === null);
          if (disposable < 0) throw new StoreError('EXPERIMENT_RETURN_LIMIT');
          target.returns.splice(disposable, 1);
        }
        stored = { ...entry, previews: [] };
        target.returns.push(stored);
      }
      stored.previews.push({ token, at: nowIso(), blocking: preview.blocking, applicableFiles: preview.patch?.applicableFiles ?? 0 });
      if (stored.previews.length > 8) stored.previews.splice(0, stored.previews.length - 8);
      if (target.state === 'draft' || target.state === 'exported') target.state = 'return_previewed';
      target.updatedAt = nowIso();
      target.history.push({ at: nowIso(), event: 'return_imported', detail: `${parsed.kind} / ${sha.slice(0, 12)} / 阻断 ${preview.blocking.length} 项` });
    }); } catch (error) {
      if (error instanceof StoreError && error.code === 'EXPERIMENT_RETURN_LIMIT') return fail('EXPERIMENT_RETURN_LIMIT', '已保留的返回均被已采用计划、隔离补丁或结果引用，不能淘汰；本次未导入，原记录保持。请建立新的实验包继续。');
      throw error;
    }
    return { status: 'ok', preview, task: toView(this.journal.task(task.taskId)!) };
  }

  async acceptPlan(input: { taskId: string; previewToken: string; confirmed: true }): Promise<{ status: 'ok'; task: ExperimentTaskView } | Failure> {
    let task: JournalTask;
    try {
      task = this.requireTask(input?.taskId);
    } catch {
      return fail('EXPERIMENT_TASK_NOT_FOUND', '找不到该实验包。');
    }
    if (this.restored.has(task.taskId)) return fail('EXPERIMENT_RESTORED_HISTORY_READ_ONLY', '恢复的实验历史仅供查看；请重新选择仓库并创建新实验包，旧授权与预览票据不再可用。');

    if (input?.confirmed !== true) return fail('CONFIRMATION_REQUIRED', '必须由用户明确接受计划。');
    const { entry } = this.requireReturn(task, input.previewToken);
    const preview = await this.computePreview(task, entry);
    if (preview.blocking.length) return fail('PLAN_NOT_ADOPTABLE', `预览仍有阻断项：${preview.blocking.join('、')}`);
    if (!preview.plan) return fail('PLAN_SECTION_MISSING', '该返回没有计划内容。');
    await this.journal.mutate(draft => {
      const target = draft.tasks.find(item => item.taskId === task.taskId)!;
      const stored = target.returns.find(item => item.sha256 === entry.sha256)!;
      stored.decision = { kind: 'accepted', at: nowIso(), reason: '' };
      if (target.state === 'return_previewed' || target.state === 'exported') target.state = 'plan_accepted';
      target.updatedAt = nowIso();
      target.history.push({ at: nowIso(), event: 'plan_accepted', detail: `计划已由用户接受（${entry.sha256.slice(0, 12)}）` });
    });
    return { status: 'ok', task: toView(this.journal.task(task.taskId)!) };
  }

  async acceptPatch(input: { taskId: string; previewToken: string; confirmed: true }): Promise<{ status: 'ok'; task: ExperimentTaskView; implementationId: string; runIds: string[] } | Failure> {
    let task: JournalTask;
    try {
      task = this.requireTask(input?.taskId);
    } catch {
      return fail('EXPERIMENT_TASK_NOT_FOUND', '找不到该实验包。');
    }
    if (this.restored.has(task.taskId)) return fail('EXPERIMENT_RESTORED_HISTORY_READ_ONLY', '恢复的实验历史仅供查看；请重新选择仓库并创建新实验包，旧授权与预览票据不再可用。');

    if (input?.confirmed !== true) return fail('CONFIRMATION_REQUIRED', '必须由用户明确接受补丁。');
    const { entry } = this.requireReturn(task, input.previewToken);
    if (task.entities.implementationId) {
      return { status: 'ok', task: toView(task), implementationId: task.entities.implementationId, runIds: Object.values(task.entities.runIds) };
    }
    const preview = await this.computePreview(task, entry);
    if (preview.kind !== 'patch' || !preview.patch) return fail('PATCH_SECTION_MISSING', '该返回不是补丁。');
    if (preview.blocking.length) return fail('PATCH_NOT_APPLICABLE', `补丁仍有阻断项：${preview.blocking.join('、')}`);
    if (!task.repo) return fail('NO_REPO_BASELINE', '没有仓库基准，不能接受补丁。');

    const modelId = 'mdl_exp_' + short(task.input.algorithm.name, 20);
    const implementationId = 'imp_exp_' + short(task.taskId + '|' + entry.sha256, 20);
    const runIds: Record<string, string> = {};
    for (const target of [...task.input.baselines, ...task.input.variants]) runIds[target.id] = 'run_exp_' + short(task.taskId + '|' + target.id, 20);

    let snapshot;
    try {
      snapshot = await this.vault.readSnapshot();
    } catch {
      return fail('EXPERIMENT_VAULT_UNREADABLE', '无法读取当前研究库。');
    }
    if (snapshot.recovered) return fail('RECOVERY_REVIEW_REQUIRED', '研究库处于恢复只读状态，需先完成恢复核对。');
    const at = entry.receivedAt;
    const entities: Record<string, unknown>[] = [];
    if (!snapshot.entities[modelId]) {
      entities.push({
        schema_version: '1.0',
        entity_type: 'model',
        id: modelId,
        revision: 1,
        created_at: at,
        updated_at: at,
        lifecycle: 'active',
        name: task.input.algorithm.name.slice(0, 300),
        formula_ref: null,
        assumptions: [task.input.algorithm.description.slice(0, 1000) || '外部 Agent 计划中的算法描述', `条件：${task.input.conditions.slice(0, 900) || '未声明'}`],
      });
    }
    if (!snapshot.entities[implementationId]) {
      entities.push({
        schema_version: '1.0',
        entity_type: 'implementation',
        id: implementationId,
        revision: 1,
        created_at: at,
        updated_at: at,
        lifecycle: 'active',
        model_id: modelId,
        language: 'unified-diff',
        code_ref: `repo:${task.repo.repoId}@${task.repo.commit}#patch:${entry.sha256}`,
        implementation_version: `commit:${task.repo.commit.slice(0, 12)}+patch:${entry.sha256.slice(0, 12)}`,
      });
    }
    for (const variant of [...task.input.baselines, ...task.input.variants]) {
      const runId = runIds[variant.id];
      if (!runId || snapshot.entities[runId]) continue;
      entities.push({
        schema_version: '1.0',
        entity_type: 'run',
        id: runId,
        revision: 1,
        created_at: at,
        updated_at: at,
        lifecycle: 'active',
        model_id: modelId,
        implementation_id: implementationId,
        data_ref: `experiment:${task.taskId}:inputs:${short(task.input.inputs.map(item => item.sha256).join('') || 'none', 16)}`,
        parameters: {
          variant_id: variant.id,
          criterion_count: task.input.criteria.length,
          patch_files: preview.patch.files.length,
          baseline_count: task.input.baselines.length,
        },
        run_status: 'planned',
        result_ref: null,
        notes: `计划已接受，尚未收到运行证据。变体：${variant.name.slice(0, 80)}`.slice(0, 4000),
      });
    }

    if (entities.length) {
      const receipt = await this.commands.execute({
        type: 'put_entities',
        origin: 'local_user',
        base_revision: snapshot.revision,
        idempotency_key: 'exp_accept_' + short(task.taskId + '|' + entry.sha256, 32),
        entities: entities as never,
      });
      if (receipt.status !== 'applied') return fail(receipt.error_code ?? 'EXPERIMENT_ACCEPT_FAILED', '接受补丁未写入研究库，请保留现场后重试。');
    }
    await this.journal.mutate(draft => {
      const target = draft.tasks.find(item => item.taskId === task.taskId)!;
      const stored = target.returns.find(item => item.sha256 === entry.sha256)!;
      stored.decision = { kind: 'accepted', at: nowIso(), reason: '' };
      target.entities = { modelId, implementationId, runIds };
      if (!['applied', 'result_recorded'].includes(target.state)) target.state = 'patch_accepted';
      target.updatedAt = nowIso();
      target.history.push({ at: nowIso(), event: 'patch_accepted', detail: `写入 implementation ${implementationId} 与 ${Object.keys(runIds).length} 条 planned run` });
    });
    return { status: 'ok', task: toView(this.journal.task(task.taskId)!), implementationId, runIds: Object.values(runIds) };
  }

  async applyPatch(input: { taskId: string; previewToken: string; confirmed: true }): Promise<{ status: 'ok'; task: ExperimentTaskView; applyId: string; files: { path: string; postSha256: string }[] } | Failure> {
    let task: JournalTask;
    try {
      task = this.requireTask(input?.taskId);
    } catch {
      return fail('EXPERIMENT_TASK_NOT_FOUND', '找不到该实验包。');
    }
    if (this.restored.has(task.taskId)) return fail('EXPERIMENT_RESTORED_HISTORY_READ_ONLY', '恢复的实验历史仅供查看；请重新选择仓库并创建新实验包，旧授权与预览票据不再可用。');

    if (input?.confirmed !== true) return fail('CONFIRMATION_REQUIRED', '必须由用户明确确认在隔离副本应用。');
    const { entry } = this.requireReturn(task, input.previewToken);
    if (!task.entities.implementationId) return fail('PATCH_NOT_ACCEPTED', '请先预览并由用户接受补丁，再在隔离副本应用。');
    const contract = parseReturnDocument(entry.content);
    if (!contract.ok) return fail('RETURN_INVALID', `返回文件已不合法：${contract.detail}`);
    const parsed = contract.value;
    if (parsed.kind !== 'patch' || !parsed.patch) return fail('PATCH_SECTION_MISSING', '该返回不是补丁。');
    const review = await this.reviewPatch(task, parsed.patch);
    if (review.blocking.length) return fail('PATCH_NOT_APPLICABLE', `补丁已不可应用：${review.blocking.join('、')}`);
    let record;
    try {
      record = await this.applier.apply({ taskId: task.taskId, returnId: entry.returnId, files: review.plans });
    } catch (error) {
      const code = (error as StoreError).code ?? 'APPLY_FAILED';
      const messages: Record<string, string> = {
        APPLY_PARTIAL_ROLLED_BACK: '多文件应用中途失败，已整体回滚，隔离副本未留下半成品。',
        APPLY_DRIFT: '隔离副本内容已被改动，未覆盖。',
        APPLY_NO_CHANGE: '补丁没有产生实际变化。',
      };
      return fail(code, messages[code] ?? '无法在隔离副本应用补丁。');
    }
    await this.journal.mutate(draft => {
      const target = draft.tasks.find(item => item.taskId === task.taskId)!;
      target.applies.push({ applyId: record.applyId, returnId: entry.returnId, at: nowIso(), state: 'applied', dir: record.dir, backupDir: record.backupDir, files: record.files });
      if (target.applies.length > EXPERIMENT_LIMITS.maxApplies) target.applies.splice(0, target.applies.length - EXPERIMENT_LIMITS.maxApplies);
      target.state = 'applied';
      target.updatedAt = nowIso();
      target.history.push({ at: nowIso(), event: 'applied_isolated', detail: `${record.files.length} 个文件写入隔离副本 ${record.applyId}` });
    });
    return { status: 'ok', task: toView(this.journal.task(task.taskId)!), applyId: record.applyId, files: record.files.map(file => ({ path: file.path, postSha256: file.postSha256 })) };
  }

  async undoApply(input: { taskId: string; applyId: string }): Promise<{ status: 'ok'; task: ExperimentTaskView; reverted: string[] } | Failure> {
    let task: JournalTask;
    try {
      task = this.requireTask(input?.taskId);
    } catch {
      return fail('EXPERIMENT_TASK_NOT_FOUND', '找不到该实验包。');
    }
    if (this.restored.has(task.taskId)) return fail('EXPERIMENT_RESTORED_HISTORY_READ_ONLY', '恢复的实验历史仅供查看；请重新选择仓库并创建新实验包，旧授权与预览票据不再可用。');

    const apply = task.applies.find(item => item.applyId === input?.applyId);
    if (!apply) return fail('APPLY_NOT_FOUND', '找不到这次隔离应用记录。');
    if (apply.state !== 'applied') return fail('APPLY_NOT_ACTIVE', '这次应用已不在可撤销状态。');
    let result;
    try {
      result = await this.applier.revert({ taskId: task.taskId, applyId: apply.applyId, files: apply.files });
    } catch (error) {
      const code = (error as StoreError).code ?? 'APPLY_REVERT_FAILED';
      return fail(code, code === 'APPLY_DRIFT' ? '隔离副本已被改动，撤销会覆盖新内容，已拒绝。' : '撤销未完成，隔离副本保持原状。');
    }
    await this.journal.mutate(draft => {
      const target = draft.tasks.find(item => item.taskId === task.taskId)!;
      const stored = target.applies.find(item => item.applyId === apply.applyId)!;
      stored.state = 'reverted';
      target.updatedAt = nowIso();
      target.history.push({ at: nowIso(), event: 'apply_reverted', detail: `${result.reverted.length} 个文件恢复到基准原像` });
    });
    return { status: 'ok', task: toView(this.journal.task(task.taskId)!), reverted: result.reverted };
  }

  async recordResults(input: { taskId: string; previewToken: string; confirmed: true }): Promise<{ status: 'ok'; task: ExperimentTaskView } | Failure> {
    let task: JournalTask;
    try {
      task = this.requireTask(input?.taskId);
    } catch {
      return fail('EXPERIMENT_TASK_NOT_FOUND', '找不到该实验包。');
    }
    if (this.restored.has(task.taskId)) return fail('EXPERIMENT_RESTORED_HISTORY_READ_ONLY', '恢复的实验历史仅供查看；请重新选择仓库并创建新实验包，旧授权与预览票据不再可用。');

    if (input?.confirmed !== true) return fail('CONFIRMATION_REQUIRED', '必须由用户确认记录这份结果。');
    const { entry } = this.requireReturn(task, input.previewToken);
    if (task.results.some(result => result.returnId === entry.returnId)) return fail('RESULT_ALREADY_RECORDED', '这份结果已经回收过，不会重复累加；原记录保持。');
    const preview = await this.computePreview(task, entry);
    if (preview.kind !== 'results' || !preview.results) return fail('RESULTS_SECTION_MISSING', '该返回不是运行结果。');
    if (preview.blocking.length) return fail('RESULTS_NOT_RECORDABLE', `证据核验未通过：${preview.blocking.join('、')}`);
    if (!task.entities.implementationId) return fail('PATCH_NOT_ACCEPTED', '结果必须对应到已接受的实现。请先导入并预览实现补丁，确认后点击“接受补丁”，再重新导入这份结果。仅接受计划不会创建实现；本次结果未写入。');

    let snapshot;
    try {
      snapshot = await this.vault.readSnapshot();
    } catch {
      return fail('EXPERIMENT_VAULT_UNREADABLE', '无法读取当前研究库。');
    }
    if (snapshot.recovered) return fail('RECOVERY_REVIEW_REQUIRED', '研究库处于恢复只读状态，需先完成恢复核对。');
    try { await archiveVerifiedResults(this.vaultRoot, task, entry, preview.results.runs); }
    catch { return fail('EXPERIMENT_ARCHIVE_EVIDENCE_FAILED', '结果附件无法安全入库或已变化；未记录成功，请重新选择返回并核对。'); }
    const updates: Record<string, unknown>[] = [];
    const grouped = new Map<string, PreviewRun[]>();
    for (const run of preview.results.runs) {
      const list = grouped.get(run.variantId) ?? [];
      list.push(run);
      grouped.set(run.variantId, list);
    }
    for (const [variantId, group] of grouped) {
      const runId = task.entities.runIds[variantId];
      if (!runId) return fail(`UNKNOWN_VARIANT:${variantId}`, '该变体没有对应的已接受运行记录。');
      const current = snapshot.entities[runId];
      if (!current) return fail('RUN_ENTITY_MISSING', '运行记录不在当前研究库中。');
      // 同一变体可能有多条声明（成功/取消/未运行）：实体只取其最可信的一条，其余如实写进 notes。
      const run = group.find(item => item.evidenceLevel === 'external_evidence_verified') ?? group[0];
      const verified = run.evidenceLevel === 'external_evidence_verified';
      const status = verified
        ? run.status === 'succeeded'
          ? 'succeeded'
          : run.status === 'failed'
            ? 'failed'
            : run.status === 'cancelled'
              ? 'cancelled'
              : 'planned'
        : 'planned';
      const evidenceText = run.evidence.map(item => `${item.path}${item.verified ? '✓' : '✗'}`).join('；') || '无证据文件';
      const allText = group.map(item => `${item.status}/${item.evidenceLevel}`).join('，');
      updates.push({
        ...current,
        revision: (current.revision as number) + 1,
        updated_at: entry.receivedAt,
        run_status: status,
        result_ref: `experiment:${task.taskId}:${entry.sha256}`,
        notes: `外部提供，未独立重跑；证据等级 ${run.evidenceLevel}；本变体共 ${group.length} 条声明：${allText}；证据：${evidenceText}`.slice(0, 4000),
      });
    }
    const receipt = await this.commands.execute({
      type: 'put_entities',
      origin: 'local_user',
      base_revision: snapshot.revision,
      idempotency_key: 'exp_result_' + short(task.taskId + '|' + entry.sha256, 32),
      entities: updates as never,
    });
    if (receipt.status !== 'applied') {
      if (receipt.error_code === 'IDEMPOTENCY_REUSE') return fail('RESULT_ALREADY_RECORDED', '同一份结果已用不同载荷记录过，请核对后再决定。');
      return fail(receipt.error_code ?? 'RESULT_RECORD_FAILED', '结果未写入研究库，请保留现场后重试。');
    }
    await this.journal.mutate(draft => {
      const target = draft.tasks.find(item => item.taskId === task.taskId)!;
      const stored = target.returns.find(item => item.sha256 === entry.sha256)!;
      stored.decision = { kind: 'accepted', at: nowIso(), reason: '' };
      target.results.push({
        resultId: 'res_' + short(entry.sha256, 20),
        returnId: entry.returnId,
        at: nowIso(),
        runs: preview.results!.runs.map(run => ({ variantId: run.variantId, status: run.status, evidenceLevel: run.evidenceLevel, metrics: run.metrics, evidence: run.evidence, notes: run.notes })),
        entityIds: Object.values(target.entities.runIds),
      });
      target.state = 'result_recorded';
      target.updatedAt = nowIso();
      target.history.push({ at: nowIso(), event: 'results_recorded', detail: `${preview.results!.runs.length} 条运行记录（含更差与未运行）` });
    });
    return { status: 'ok', task: toView(this.journal.task(task.taskId)!) };
  }

  async rejectReturn(input: { taskId: string; previewToken: string; reason: string }): Promise<{ status: 'ok'; task: ExperimentTaskView } | Failure> {
    let task: JournalTask;
    try {
      task = this.requireTask(input?.taskId);
    } catch {
      return fail('EXPERIMENT_TASK_NOT_FOUND', '找不到该实验包。');
    }
    if (this.restored.has(task.taskId)) return fail('EXPERIMENT_RESTORED_HISTORY_READ_ONLY', '恢复的实验历史仅供查看；请重新选择仓库并创建新实验包，旧授权与预览票据不再可用。');

    const reason = typeof input?.reason === 'string' ? input.reason.trim() : '';
    if (!reason) return fail('REJECT_REASON_REQUIRED', '拒绝外部返回必须写明理由。');
    if (reason.length > 500) return fail('REJECT_REASON_TOO_LONG', '理由请控制在 500 字以内。');
    const { entry } = this.requireReturn(task, input.previewToken);
    if (entry.decision?.kind === 'accepted') return fail('DECISION_LOCKED', '这份返回已被接受，不能改判为拒绝。');
    await this.journal.mutate(draft => {
      const target = draft.tasks.find(item => item.taskId === task.taskId)!;
      const stored = target.returns.find(item => item.sha256 === entry.sha256)!;
      stored.decision = { kind: 'rejected', at: nowIso(), reason };
      target.updatedAt = nowIso();
      target.history.push({ at: nowIso(), event: 'return_rejected', detail: reason.slice(0, 200) });
    });
    return { status: 'ok', task: toView(this.journal.task(task.taskId)!) };
  }
}

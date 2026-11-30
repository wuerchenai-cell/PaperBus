/** 受控计算服务：固定模板 + 受限参数 + 真实 worker 运行 + 单一写入/CAS 留痕。
 * renderer 不能提交表达式、脚本、路径或任意命令；本服务只执行应用内固定模板。 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import entitySchema from '../../shared/schemas/entities.schema.json';
import {
  COMPUTE_LIMITS,
  COMPUTE_RESULT_FORMAT,
  COMPUTE_RESULT_VERSION,
  type ComputeCancelResult,
  type ComputeCompareResult,
  type ComputeCompareRow,
  type ComputeFailure,
  type ComputePoint,
  type ComputePrepareResult,
  type ComputeResultArtifact,
  type ComputeRunStatus,
  type ComputeRunSummary,
  type ComputeStartResult,
  type ComputeTemplateInfo,
} from '../../shared/compute-api';
import { AssetStore } from '../store/AssetStore';
import { CommandService } from '../store/CommandService';
import { checkedPath, digest, encode, StoreError } from '../store/storage-io';
import { VaultStore, type Entity, type Snapshot } from '../store/VaultStore';
import type { WorkerOutcome, WorkerPayload } from './euler-worker';
import {
  ComputeValidationError,
  computeTemplateInfos,
  computeTheory,
  isComputeTemplateId,
  validateComputeRequest,
  type ValidatedComputeRequest,
} from './templates';

const RUN_ID = /^compute_run_[a-f0-9]{32}$/;
const ASSET_REF = /^asset:(compute_artifact_[a-f0-9]{32})$/;
const failureMessage = (code: string): string => {
  if (code === 'UNKNOWN_TEMPLATE') return '未知计算模板；只允许应用内固定模板。';
  if (code === 'READ_ONLY') return '当前项目处于恢复/只读状态，计算记录不会被改写。';
  if (code === 'STEP_GRID_MISMATCH') return '终止时间必须是步长的整数倍；请调整步长或终止时间。';
  if (code === 'COMPUTE_FINALIZING') return '计算已结束，结果正在提交保存；此阶段无法取消，请等待最终回执。';
  if (code === 'STEP_LIMIT') return '步数超过限制，请增大步长或缩短终止时间。';
  if (code === 'OUTPUT_LIMIT') return '结果超过输出上限，未保存。';
  if (code === 'TIME_LIMIT') return '计算超过时间上限，已停止并保留真实的部分结果。';
  if (code === 'MEMORY_LIMIT') return '计算超过内存上限，已停止并保留真实的部分结果。';
  if (code === 'NON_FINITE') return '计算出现非有限值；已停止并保留此前真实点。';
  if (code === 'CANCELLED') return '计算已取消。';
  if (code === 'REQUEST_KEY_REUSE') return '同一请求键已用于不同输入；请生成新的请求键。';
  if (code === 'NOT_FOUND') return '找不到该计算记录。';
  if (code === 'NO_RESULT') return '该运行没有保存结果。';
  if (code === 'RESULT_UNAVAILABLE') return '结果文件缺失或校验失败；记录保持只读。';
  if (code === 'PARAMETER_OUT_OF_RANGE') return '参数超出模板允许范围；请修正后再运行。';
  if (code === 'INVALID_PARAMETER' || code === 'INVALID_PARAMETERS') return '参数必须是模板要求的有限数值。';
  if (code === 'MISSING_PARAMETER') return '缺少模板必需参数；请补全后再运行。';
  if (code === 'UNKNOWN_PARAMETER') return '参数包含模板未定义的键；请移除未定义参数。';
  if (code === 'UNKNOWN_REQUEST_FIELD') return '计算请求包含未允许的字段；不接受表达式、脚本或路径。';
  if (code === 'TOO_MANY_PARAMETERS') return '参数数量超过限制。';
  if (code === 'INVALID_VARIANT_LABEL') return '变体标签须为 1–100 个字符。';
  if (code === 'INVALID_REQUEST_KEY') return '请求键须为 8–128 位字母、数字、下划线或短横线。';
  if (code === 'INVALID_STEP_COUNT') return '步数必须是正整数。';
  return '计算请求未完成，原记录保持，请核对输入后重试。';
};

interface ProgressMessage {
  step: number;
  t: number;
  y: number;
  max_abs: number;
  memory_bytes: number;
}

interface InflightRun {
  cancelRequested: boolean;
  finalizing: boolean;
  terminate: (() => void) | null;
  lastProgress: ProgressMessage | null;
  progressPoints: ComputePoint[];
  startedMs: number;
  promise: Promise<ComputeStartResult> | null;
}

export interface ComputeServiceOptions {
  /** 仅测试注入：worker 脚本路径；生产默认为同目录 euler-worker.js。 */
  workerPath?: string;
  /** 仅测试注入：默认真实 worker_threads。不得用于生产替代计算。 */
  spawnWorker?: (
    payload: WorkerPayload,
    callbacks: { onProgress: (message: ProgressMessage) => void; registerTerminate: (fn: () => void) => void },
  ) => Promise<WorkerOutcome>;
}

type CommitOutcome = { status: 'applied'; entity: Entity } | { status: 'retry' } | { status: 'missing' } | { status: 'read_only' };
type TransitionAction = 'running' | 'final' | 'cancel-planned' | 'reconcile';

export class ControlledComputeService {
  private readonly vault: VaultStore;
  private readonly commands: CommandService;
  private readonly spawnWorker: NonNullable<ComputeServiceOptions['spawnWorker']>;
  private readonly workerPath: string;
  private readonly inflight = new Map<string, InflightRun>();
  private reconcileTask: Promise<void> | null = null;

  private constructor(vault: VaultStore, options: ComputeServiceOptions = {}) {
    this.vault = vault;
    this.commands = new CommandService(vault, entitySchema as unknown as Record<string, unknown>);
    this.workerPath = options.workerPath ?? path.join(__dirname, 'euler-worker.js');
    this.spawnWorker = options.spawnWorker ?? ((payload, callbacks) => this.spawnRealWorker(payload, callbacks));
  }

  static async open(root: string, options: ComputeServiceOptions = {}): Promise<ControlledComputeService> {
    const vault = await VaultStore.open(root);
    const service = new ControlledComputeService(vault, options);
    await service.reconcile();
    return service;
  }

  templates(): ComputeTemplateInfo[] {
    return computeTemplateInfos();
  }

  async listRuns(): Promise<ComputeRunSummary[]> {
    await this.reconcile();
    const snapshot = await this.vault.readSnapshot();
    return this.runs(snapshot)
      .map((run) => this.summary(run))
      .sort((a, b) => (b.started_at ?? '').localeCompare(a.started_at ?? '') || b.run_id.localeCompare(a.run_id));
  }

  async prepare(raw: unknown): Promise<ComputePrepareResult> {
    let validated: ReturnType<typeof validateComputeRequest>;
    try {
      validated = validateComputeRequest(raw);
    } catch (error) {
      // No reconcile/read/write has started: this request was never registered.
      return { ...this.fromError(error), definitive: true };
    }
    try {
      await this.reconcile();
      const inputSha = this.inputSha(validated);
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const snapshot = await this.vault.readSnapshot();
        if (snapshot.recovered) return this.readOnly();
        const existing = this.runs(snapshot).find((run) => run.request_key === validated.request_key);
        if (existing) {
          if (existing.template_id !== validated.template.template_id || existing.input_sha256 !== inputSha) {
            return this.fail('REQUEST_KEY_REUSE');
          }
          return { status: 'existing', run: this.summary(existing) };
        }
        const now = new Date().toISOString();
        const runId = 'compute_run_' + digest(validated.request_key).slice(0, 32);
        const entities: Entity[] = [...this.ensureTemplateEntities(snapshot, validated, now)];
        entities.push({
          schema_version: '1.0',
          entity_type: 'run',
          id: runId,
          revision: 1,
          created_at: now,
          updated_at: now,
          lifecycle: 'active',
          model_id: this.modelId(validated.template.template_id),
          implementation_id: this.implementationId(validated.template.template_id),
          data_ref: null,
          parameters: { ...validated.parameters },
          run_status: 'planned',
          result_ref: null,
          notes: '计划已登记；尚未运行，不能给出性能或误差结果。',
          template_id: validated.template.template_id,
          template_version: validated.template.template_version,
          variant_label: validated.variant_label,
          request_key: validated.request_key,
          comparison_key: digest(validated.comparison_key),
          input_sha256: inputSha,
          result_sha256: null,
          started_at: null,
          finished_at: null,
          error_code: null,
          partial: false,
          theory_stable: validated.theory_stable,
          step_count: validated.steps,
          actual_end_time: validated.parameters.t_end,
          metrics: {},
          limits: COMPUTE_LIMITS,
        });
        const receipt = await this.commands.execute({
          type: 'put_entities',
          origin: 'local_user',
          base_revision: snapshot.revision,
          idempotency_key: 'compute_prepare_' + digest(validated.request_key).slice(0, 40),
          entities,
        });
        if (receipt.status === 'applied') {
          const run = entities.find((entity) => entity.id === runId)!;
          return { status: 'prepared', run: this.summary(run) };
        }
        if (receipt.status === 'conflict' && ['STALE_REVISION', 'IDEMPOTENCY_REUSE'].includes(receipt.error_code ?? '')) continue;
        return this.fail(receipt.error_code ?? 'COMPUTE_FAILED');
      }
      return this.fail('COMPUTE_BUSY');
    } catch (error) {
      return this.fromError(error);
    }
  }

  async start(raw: unknown): Promise<ComputeStartResult> {
    try {
      const runId = this.parseRunId(raw);
      await this.reconcile();
      const active = this.inflight.get(runId);
      if (active) return { status: 'running', run: await this.summaryById(runId) };
      const snapshot = await this.vault.readSnapshot();
      if (snapshot.recovered) return this.readOnly();
      const current = this.run(snapshot, runId);
      if (!current) return this.fail('NOT_FOUND');
      const status = current.run_status as ComputeRunStatus;
      if (status === 'running') return { status: 'running', run: this.summary(current) };
      if (status !== 'planned') {
        return { status: status as 'succeeded' | 'failed' | 'cancelled', run: this.summary(current), result: await this.resultOrNull(current) };
      }
      if (!isComputeTemplateId(current.template_id)) return this.readOnly();
      const validated = validateComputeRequest({
        template_id: current.template_id,
        parameters: current.parameters,
        variant_label: current.variant_label,
        request_key: current.request_key,
      });
      const startedAt = new Date();
      const context: InflightRun = {
        cancelRequested: false,
        finalizing: false,
        terminate: null,
        lastProgress: null,
        progressPoints: [{ step: 0, t: 0, y: validated.template.initial(validated.parameters).y }],
        startedMs: startedAt.getTime(),
        promise: null,
      };
      // 先登记在途上下文：从点击运行到 running 落盘之间到达的取消也必须被记住。
      this.inflight.set(runId, context);
      try {
        const running = await this.transition(runId, (latest) => ({
          ...latest,
          revision: latest.revision + 1,
          updated_at: startedAt.toISOString(),
          run_status: 'running',
          started_at: startedAt.toISOString(),
          error_code: null,
          partial: false,
          notes: '真实计算进行中。',
        }), 'running');
        if (running.status === 'read_only') return this.readOnly();
        if (running.status === 'missing') return this.fail('NOT_FOUND');
        if (running.status === 'retry') return this.fail('COMPUTE_BUSY');
        if (running.entity.run_status !== 'running') {
          const currentStatus = running.entity.run_status as 'succeeded' | 'failed' | 'cancelled';
          return { status: currentStatus, run: this.summary(running.entity), result: await this.resultOrNull(running.entity) };
        }
        const promise = this.execute(runId, validated, context);
        context.promise = promise;
        return await promise;
      } finally {
        this.inflight.delete(runId);
      }
    } catch (error) {
      return this.fromError(error);
    }
  }

  async cancel(raw: unknown): Promise<ComputeCancelResult> {
    try {
      const runId = this.parseRunId(raw);
      const active = this.inflight.get(runId);
      if (active) {
        if (active.finalizing) return this.fail('COMPUTE_FINALIZING');
        active.cancelRequested = true;
        active.terminate?.();
        return { status: 'cancel_requested', run: await this.summaryById(runId) };
      }
      const snapshot = await this.vault.readSnapshot();
      if (snapshot.recovered) return this.readOnly();
      const current = this.run(snapshot, runId);
      if (!current) return this.fail('NOT_FOUND');
      if (current.run_status === 'planned') {
        if (!isComputeTemplateId(current.template_id)) return this.readOnly();
        const cancelled = await this.transition(runId, (latest) => ({
          ...latest,
          revision: latest.revision + 1,
          updated_at: new Date().toISOString(),
          run_status: 'cancelled',
          finished_at: new Date().toISOString(),
          error_code: 'CANCELLED',
          partial: false,
          notes: '计划已取消，未执行计算。',
        }), 'cancel-planned');
        if (cancelled.status === 'read_only') return this.readOnly();
        if (cancelled.status === 'missing') return this.fail('NOT_FOUND');
        if (cancelled.status === 'retry') return this.fail('COMPUTE_BUSY');
        // The planned->cancelled transition can lose to a concurrent start. The
        // transition helper returns the untouched entity in that case; never
        // report "cancelled" unless the canonical record really is cancelled.
        if (cancelled.entity.run_status !== 'cancelled') {
          const nowActive = this.inflight.get(runId);
          if (nowActive) {
            if (nowActive.finalizing) return this.fail('COMPUTE_FINALIZING');
            nowActive.cancelRequested = true;
            nowActive.terminate?.();
            return { status: 'cancel_requested', run: await this.summaryById(runId) };
          }
          return { status: 'not_running', run: this.summary(cancelled.entity) };
        }
        return { status: 'cancelled', run: this.summary(cancelled.entity) };
      }
      return { status: 'not_running', run: this.summary(current) };
    } catch (error) {
      return this.fromError(error);
    }
  }

  async readResult(raw: unknown): Promise<{ status: 'ready'; result: ComputeResultArtifact } | ComputeFailure> {
    try {
      const runId = this.parseRunId(raw);
      const snapshot = await this.vault.readSnapshot();
      const current = this.run(snapshot, runId);
      if (!current) return this.fail('NOT_FOUND');
      const result = await this.resultOrNull(current);
      if (!result) return this.fail('NO_RESULT');
      return { status: 'ready', result };
    } catch (error) {
      return this.fromError(error);
    }
  }

  async compare(raw: unknown): Promise<ComputeCompareResult> {
    try {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some((key) => key !== 'run_ids')) {
        return this.fail('INVALID_REQUEST');
      }
      const ids = (raw as { run_ids?: unknown }).run_ids;
      if (!Array.isArray(ids) || ids.length < 2 || ids.length > 5 || new Set(ids).size !== ids.length || ids.some((id) => typeof id !== 'string' || !RUN_ID.test(id))) {
        return this.fail('INVALID_REQUEST');
      }
      const snapshot = await this.vault.readSnapshot();
      const runs = ids.map((id) => this.run(snapshot, id));
      if (runs.some((run) => !run)) return this.fail('NOT_FOUND');
      const rows = runs.map((run) => this.compareRow(run!));
      const reasons: string[] = [];
      if (runs.some((run) => !['succeeded', 'failed', 'cancelled'].includes(run!.run_status))) reasons.push('存在尚未完成的运行。');
      if (new Set(runs.map((run) => run!.template_id)).size !== 1) reasons.push('模板不同，指标不可直接比较。');
      const keys = new Set(runs.map((run) => run!.comparison_key ?? ''));
      if (keys.size !== 1 || keys.has('')) reasons.push('实验条件不同，缺少同一可比性标识。');
      if (rows.some((row) => row.theory_stable === null)) reasons.push('缺少理论稳定条件记录。');
      if (reasons.length) {
        return { status: 'not_comparable', rows, reasons, note: '只并排展示真实记录；条件未对齐时不做优劣或等价判断。' };
      }
      const first = runs[0]!;
      const firstParameters = this.numericParameters(first.parameters);
      const differing = Object.keys(firstParameters).filter((key) => runs.some((run) => this.numericParameters(run!.parameters)[key] !== firstParameters[key]));
      const shared: Record<string, number> = {};
      for (const [key, value] of Object.entries(firstParameters)) if (!differing.includes(key)) shared[key] = value;
      return {
        status: 'ready',
        rows,
        shared,
        differing,
        note: '同模板、同单位、同条件并排展示；不自动选择冠军，也不把更差变体隐藏。',
      };
    } catch (error) {
      return this.fromError(error);
    }
  }

  // ---------- 执行 ----------

  private async execute(runId: string, validated: ValidatedComputeRequest, context: InflightRun): Promise<ComputeStartResult> {
    let outcome: WorkerOutcome | null = null;
    let status: 'succeeded' | 'failed' | 'cancelled' = 'failed';
    let errorCode: string | null = null;
    try {
      if (context.cancelRequested) throw Object.assign(new Error('计算已取消'), { code: 'CANCELLED' });
      outcome = await this.spawnWorker(
        { templateId: validated.template.template_id, parameters: validated.parameters, steps: validated.steps, limits: COMPUTE_LIMITS },
        {
          onProgress: (message) => {
            context.lastProgress = message;
            if (context.progressPoints.length < 21) {
              context.progressPoints.push({ step: message.step, t: message.t, y: message.y });
            } else {
              context.progressPoints[context.progressPoints.length - 1] = { step: message.step, t: message.t, y: message.y };
            }
          },
          registerTerminate: (fn) => {
            context.terminate = fn;
            if (context.cancelRequested) fn();
          },
        },
      );
      if (context.cancelRequested) {
        // The worker may report success while a cancel request is already in
        // flight. The user's cancel wins; keep only real progress, never a
        // successful final status.
        outcome = null;
        status = 'cancelled';
        errorCode = 'CANCELLED';
      } else if (outcome.status === 'succeeded') status = 'succeeded';
      else {
        status = 'failed';
        errorCode = outcome.error_code ?? 'WORKER_FAILED';
      }
    } catch (error) {
      const code = typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : 'COMPUTE_FAILED';
      status = code === 'CANCELLED' ? 'cancelled' : 'failed';
      errorCode = code;
    }
    const applyCancel = () => {
      if (!context.cancelRequested) return false;
      outcome = null;
      status = 'cancelled';
      errorCode = 'CANCELLED';
      return true;
    };
    applyCancel();
    const finishedAt = new Date();
    const partial = status !== 'succeeded';
    let artifact = this.buildArtifact(runId, validated, context, outcome, status, partial ? errorCode : null, finishedAt);
    let stored: { assetId: string; sha256: string; bytes: Buffer } | null = null;
    try {
      stored = await this.storeResult(artifact);
    } catch (error) {
      const code = typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : 'OUTPUT_LIMIT';
      status = 'failed';
      errorCode = code;
      artifact = this.buildArtifact(runId, validated, context, outcome, status, code, finishedAt);
    }
    // A cancel can arrive while the result is being stored. Never commit a
    // successful final transition after the user asked to stop.
    if (applyCancel()) {
      artifact = this.buildArtifact(runId, validated, context, null, 'cancelled', 'CANCELLED', finishedAt);
      // A partial asset is optional; failure must not erase an acknowledged
      // cancellation or leave the canonical run stuck in "running".
      try { stored = await this.storeResult(artifact); } catch { stored = null; }
    }
    const extras: Entity[] = stored ? [this.assetEntity(stored.assetId, stored.sha256, stored.bytes.length, finishedAt.toISOString())] : [];
    let finalCancelled = false;
    const final = await this.transition(runId, (latest) => {
      if (context.cancelRequested && status !== 'cancelled') {
        finalCancelled = true;
        const at = new Date().toISOString();
        return {
          ...latest,
          revision: latest.revision + 1,
          updated_at: at,
          run_status: 'cancelled',
          result_ref: null,
          result_sha256: null,
          finished_at: at,
          duration_ms: Math.max(0, Date.now() - context.startedMs),
          worker_memory_bytes: artifact.resource.worker_memory_bytes,
          error_code: 'CANCELLED',
          partial: true,
          metrics: {},
          step_count: context.lastProgress?.step ?? 0,
          actual_end_time: context.lastProgress?.t ?? 0,
          theory_stable: artifact.theory.stable,
          notes: '运行已取消；取消请求在结果收尾期间到达，未提交成功状态。',
        };
      }
      return {
        ...latest,
        revision: latest.revision + 1,
        updated_at: finishedAt.toISOString(),
        run_status: status,
        result_ref: stored ? `asset:${stored.assetId}` : null,
        result_sha256: stored?.sha256 ?? null,
        finished_at: finishedAt.toISOString(),
        duration_ms: Math.max(0, finishedAt.getTime() - context.startedMs),
        worker_memory_bytes: artifact.resource.worker_memory_bytes,
        error_code: status === 'succeeded' ? null : errorCode,
        partial: artifact.partial,
        metrics: artifact.metrics,
        step_count: artifact.steps,
        actual_end_time: artifact.actual_end_time,
        theory_stable: artifact.theory.stable,
        notes: this.finalNotes(artifact),
      };
    }, 'final', extras);
    if (final.status === 'read_only') return this.readOnly();
    if (final.status === 'missing') return this.fail('NOT_FOUND');
    if (final.status === 'retry') return this.fail('COMPUTE_BUSY');
    const latest = final.entity;
    if (finalCancelled) return { status: 'cancelled', run: this.summary(latest), result: null };
    if (latest.run_status !== status) {
      const actual = latest.run_status as 'succeeded' | 'failed' | 'cancelled';
      return { status: actual, run: this.summary(latest), result: await this.resultOrNull(latest) };
    }
    return { status, run: this.summary(latest), result: artifact };
  }

  private buildArtifact(
    runId: string,
    validated: ValidatedComputeRequest,
    context: InflightRun,
    outcome: WorkerOutcome | null,
    status: 'succeeded' | 'failed' | 'cancelled',
    errorCode: string | null,
    finishedAt: Date,
  ): ComputeResultArtifact {
    const theory = computeTheory(validated.template, validated.parameters);
    const progress = context.lastProgress;
    const points = outcome?.points ?? context.progressPoints;
    const steps = outcome?.steps_executed ?? progress?.step ?? 0;
    const endTime = outcome?.actual_end_time ?? progress?.t ?? 0;
    const finalY = outcome ? outcome.metrics.final_value ?? context.progressPoints.at(-1)?.y ?? 0 : context.progressPoints.at(-1)?.y ?? 0;
    const outcomeMetrics = outcome?.metrics ?? this.progressMetrics(validated, context, finalY, endTime);
    const memory = outcome ? outcome.worker_memory_bytes : progress?.memory_bytes ?? 0;
    const rss = outcome ? outcome.worker_rss_bytes : memory;
    return {
      format: COMPUTE_RESULT_FORMAT,
      version: COMPUTE_RESULT_VERSION,
      run_id: runId,
      template_id: validated.template.template_id,
      template_version: validated.template.template_version,
      status,
      partial: status !== 'succeeded',
      error_code: errorCode,
      parameters: validated.parameters,
      limits: COMPUTE_LIMITS,
      theory,
      metrics: outcomeMetrics,
      points,
      steps,
      actual_end_time: endTime,
      timing: {
        started_at: new Date(context.startedMs).toISOString(),
        finished_at: finishedAt.toISOString(),
        duration_ms: Math.max(0, finishedAt.getTime() - context.startedMs),
      },
      resource: { worker_memory_bytes: memory, worker_rss_bytes: rss },
      observed: outcome?.observed ?? {
        non_finite_at_step: null,
        max_abs: progress?.max_abs ?? null,
        last_finite_step: steps,
      },
    };
  }

  private progressMetrics(
    validated: ValidatedComputeRequest,
    context: InflightRun,
    finalY: number,
    endTime: number,
  ): Record<string, number | null> {
    const maxAbs = context.lastProgress?.max_abs ?? Math.abs(finalY);
    const exact = validated.template.exact(validated.parameters, endTime);
    return {
      final_value: finalY,
      max_abs: maxAbs,
      analytic_error_final: Number.isFinite(exact) ? Math.abs(finalY - exact) : null,
      analytic_error_max: null,
      amplification: Math.abs(validated.parameters.y0) > 0 ? maxAbs / Math.abs(validated.parameters.y0) : null,
    };
  }

  private finalNotes(artifact: ComputeResultArtifact): string {
    const base = artifact.theory.note;
    if (artifact.status === 'cancelled') return `${base} 运行已取消；保存的是取消前最后进度点，状态为 cancelled。`;
    if (artifact.status === 'failed') return `${base} 运行失败（${artifact.error_code ?? 'WORKER_FAILED'}）；保存的是失败前真实有限点，状态为 failed。`;
    return `${base} 本次为真实完成运行，共 ${artifact.steps} 步。`;
  }

  // ---------- 持久化 ----------

  private async storeResult(artifact: ComputeResultArtifact): Promise<{ assetId: string; sha256: string; bytes: Buffer }> {
    const bytes = Buffer.from(JSON.stringify(artifact) + '\n', 'utf8');
    if (bytes.length > COMPUTE_LIMITS.max_output_bytes) throw new StoreError('OUTPUT_LIMIT');
    const descriptor = await new AssetStore(this.vault.root).importBytes(bytes, 'bin');
    return { assetId: 'compute_artifact_' + descriptor.sha256.slice(0, 32), sha256: descriptor.sha256, bytes };
  }

  private assetEntity(assetId: string, sha256: string, bytes: number, createdAt: string): Entity {
    return {
      schema_version: '1.0',
      entity_type: 'asset',
      id: assetId,
      revision: 1,
      created_at: createdAt,
      updated_at: createdAt,
      lifecycle: 'active',
      sha256,
      byte_size: bytes,
      media_type: 'application/json',
      original_filename: 'compute-result.json',
      stored_path: `assets/${sha256}.bin`,
    };
  }

  private async resultOrNull(run: Entity): Promise<ComputeResultArtifact | null> {
    const ref = typeof run.result_ref === 'string' ? ASSET_REF.exec(run.result_ref) : null;
    if (!ref) return null;
    const snapshot = await this.vault.readSnapshot();
    const asset = snapshot.entities[ref[1]];
    if (!asset || asset.entity_type !== 'asset' || !run.result_sha256 || asset.sha256 !== run.result_sha256) return null;
    try {
      const bytes = await readFile(await checkedPath(this.vault.root, asset.stored_path));
      if (bytes.length !== asset.byte_size || digest(bytes) !== asset.sha256 || bytes.length > 2 * 1024 * 1024) return null;
      const parsed = JSON.parse(bytes.toString('utf8')) as ComputeResultArtifact;
      if (parsed.format !== COMPUTE_RESULT_FORMAT || parsed.version !== COMPUTE_RESULT_VERSION || parsed.run_id !== run.id) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  private async transition(
    runId: string,
    mutate: (latest: Entity) => Entity,
    action: TransitionAction,
    extras: Entity[] = [],
  ): Promise<CommitOutcome> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const snapshot = await this.vault.readSnapshot();
      if (snapshot.recovered) return { status: 'read_only' };
      const latest = this.run(snapshot, runId);
      if (!latest) return { status: 'missing' };
      const current = latest.run_status;
      if (action === 'running' && current !== 'planned') return { status: 'applied', entity: latest };
      if (action === 'final' && current !== 'running') return { status: 'applied', entity: latest };
      if (action === 'cancel-planned' && current !== 'planned') return { status: 'applied', entity: latest };
      if (action === 'reconcile' && current !== 'running') return { status: 'applied', entity: latest };
      const next = mutate(latest);
      const pendingExtras = extras.filter((entity) => !snapshot.entities[entity.id]);
      // Linearization boundary: once the final command has been constructed,
      // cancellation cannot change its payload while the durable CAS is pending.
      // Do not acknowledge a new cancel beyond this point.
      if (action === 'final') { const active=this.inflight.get(runId);if(active)active.finalizing=true; }
      const receipt = await this.commands.execute({
        type: 'put_entities',
        origin: 'local_user',
        base_revision: snapshot.revision,
        idempotency_key: `compute_${runId}_${action}_${latest.revision}`,
        entities: [...pendingExtras, next],
      });
      if (receipt.status === 'applied') return { status: 'applied', entity: next };
      if (receipt.status === 'conflict' && ['STALE_REVISION', 'IDEMPOTENCY_REUSE'].includes(receipt.error_code ?? '')) continue;
      return { status: 'retry' };
    }
    return { status: 'retry' };
  }

  private async reconcile(): Promise<void> {
    if (!this.reconcileTask) this.reconcileTask = this.reconcileStale();
    await this.reconcileTask;
  }

  private async reconcileStale(): Promise<void> {
    try {
      const snapshot = await this.vault.readSnapshot();
      if (snapshot.recovered) return;
      const stale = this.runs(snapshot).filter((run) => run.run_status === 'running');
      for (const run of stale) {
        const now = new Date();
        const started = typeof run.started_at === 'string' && Number.isFinite(Date.parse(run.started_at)) ? Date.parse(run.started_at) : now.getTime();
        await this.transition(run.id, (latest) => ({
          ...latest,
          revision: latest.revision + 1,
          updated_at: now.toISOString(),
          run_status: 'failed',
          finished_at: now.toISOString(),
          duration_ms: Math.max(0, now.getTime() - started),
          error_code: 'PROCESS_TERMINATED',
          partial: false,
          notes: '上次运行在软件退出或进程终止时中断；状态按实际保留，不冒充完成。',
        }), 'reconcile');
      }
    } catch {
      // 恢复/只读状态由具体操作返回，不在这里吞掉真实状态。
    }
  }

  // ---------- 摘要与校验 ----------

  private runs(snapshot: Snapshot): Entity[] {
    return Object.values(snapshot.entities).filter((entity) => entity.entity_type === 'run' && entity.lifecycle === 'active');
  }

  private run(snapshot: Snapshot, runId: string): Entity | null {
    const entity = snapshot.entities[runId];
    return entity && entity.entity_type === 'run' && entity.lifecycle === 'active' ? entity : null;
  }

  private parseRunId(raw: unknown): string {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some((key) => key !== 'run_id')) {
      throw new ComputeValidationError('INVALID_REQUEST', '运行请求必须是普通对象。');
    }
    const id = (raw as { run_id?: unknown }).run_id;
    if (typeof id !== 'string' || !RUN_ID.test(id)) throw new ComputeValidationError('INVALID_REQUEST', '运行 ID 无效。');
    return id;
  }

  private numericParameters(value: unknown): Record<string, number> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const out: Record<string, number> = {};
    for (const [key, item] of Object.entries(value)) {
      if (typeof item === 'number' && Number.isFinite(item)) out[key] = item;
    }
    return out;
  }

  private summary(entity: Entity): ComputeRunSummary {    const templateKnown = isComputeTemplateId(entity.template_id);
    return {
      run_id: entity.id,
      revision: entity.revision,
      model_id: entity.model_id,
      implementation_id: entity.implementation_id,
      template_id: typeof entity.template_id === 'string' ? entity.template_id : '',
      template_version: typeof entity.template_version === 'string' ? entity.template_version : '',
      variant_label: typeof entity.variant_label === 'string' ? entity.variant_label : '',
      run_status: entity.run_status,
      parameters: this.numericParameters(entity.parameters),
      metrics: entity.metrics ?? {},
      step_count: Number.isSafeInteger(entity.step_count) ? entity.step_count : 0,
      actual_end_time: typeof entity.actual_end_time === 'number' ? entity.actual_end_time : null,
      theory_stable: typeof entity.theory_stable === 'boolean' ? entity.theory_stable : null,
      input_sha256: typeof entity.input_sha256 === 'string' ? entity.input_sha256 : '',
      result_sha256: typeof entity.result_sha256 === 'string' ? entity.result_sha256 : null,
      started_at: typeof entity.started_at === 'string' ? entity.started_at : null,
      finished_at: typeof entity.finished_at === 'string' ? entity.finished_at : null,
      duration_ms: typeof entity.duration_ms === 'number' ? entity.duration_ms : null,
      worker_memory_bytes: Number.isSafeInteger(entity.worker_memory_bytes) ? entity.worker_memory_bytes : null,
      error_code: typeof entity.error_code === 'string' ? entity.error_code : null,
      partial: entity.partial === true,
      notes: typeof entity.notes === 'string' ? entity.notes : null,
      template_known: templateKnown,
      read_only: !templateKnown,
      result_available: Boolean(entity.result_ref && entity.result_sha256),
    };
  }

  private compareRow(run: Entity): ComputeCompareRow {
    const summary = this.summary(run);
    return {
      run_id: summary.run_id,
      variant_label: summary.variant_label,
      run_status: summary.run_status,
      parameters: summary.parameters,
      metrics: summary.metrics,
      theory_stable: summary.theory_stable,
      partial: summary.partial,
      error_code: summary.error_code,
    };
  }

  private ensureTemplateEntities(snapshot: Snapshot, validated: ValidatedComputeRequest, now: string): Entity[] {
    const out: Entity[] = [];
    const modelId = this.modelId(validated.template.template_id);
    if (!snapshot.entities[modelId]) {
      out.push({
        schema_version: '1.0',
        entity_type: 'model',
        id: modelId,
        revision: 1,
        created_at: now,
        updated_at: now,
        lifecycle: 'active',
        name: validated.template.title,
        formula_ref: validated.template.equation,
        assumptions: [validated.template.stability_condition, '显式 Euler，固定步长', '仅应用内固定模板，不接受用户脚本'],
      });
    }
    const implId = this.implementationId(validated.template.template_id);
    if (!snapshot.entities[implId]) {
      out.push({
        schema_version: '1.0',
        entity_type: 'implementation',
        id: implId,
        revision: 1,
        created_at: now,
        updated_at: now,
        lifecycle: 'active',
        model_id: modelId,
        language: 'TypeScript',
        code_ref: 'builtin:src/main/compute/euler-worker.ts',
        implementation_version: validated.template.template_version,
      });
    }
    return out;
  }

  private modelId(templateId: string): string {
    return 'compute_model_' + templateId.replace(/-/g, '_');
  }

  private implementationId(templateId: string): string {
    return 'compute_impl_' + templateId.replace(/-/g, '_') + '_v1';
  }

  private inputSha(validated: ValidatedComputeRequest): string {
    return digest(encode({
      template_id: validated.template.template_id,
      template_version: validated.template.template_version,
      parameters: validated.parameters,
      limits: COMPUTE_LIMITS,
    }));
  }

  private async summaryById(runId: string): Promise<ComputeRunSummary> {
    return this.summary(await this.summaryByIdEntity(runId));
  }

  private async summaryByIdEntity(runId: string): Promise<Entity> {
    const snapshot = await this.vault.readSnapshot();
    const run = this.run(snapshot, runId);
    if (!run) throw new StoreError('NOT_FOUND');
    return run;
  }

  private fail(code: string): ComputeFailure {
    return { status: 'error', code, message: failureMessage(code) };
  }

  private readOnly(): ComputeFailure {
    return { status: 'read_only', code: 'READ_ONLY', message: failureMessage('READ_ONLY') };
  }

  private fromError(error: unknown): ComputeFailure {
    const code = (error as { code?: unknown })?.code;
    if (error instanceof ComputeValidationError) return this.fail(error.code);
    if (typeof code === 'string' && code === 'NOT_FOUND') return this.fail('NOT_FOUND');
    return this.fail(typeof code === 'string' ? code : 'COMPUTE_FAILED');
  }

  // ---------- 真实 worker ----------

  private spawnRealWorker(
    payload: WorkerPayload,
    callbacks: { onProgress: (message: ProgressMessage) => void; registerTerminate: (fn: () => void) => void },
  ): Promise<WorkerOutcome> {
    return new Promise<WorkerOutcome>((resolve, reject) => {
      const worker = new Worker(this.workerPath, {
        workerData: payload,
        resourceLimits: {
          maxOldGenerationSizeMb: COMPUTE_LIMITS.memory_mb,
          maxYoungGenerationSizeMb: 32,
          stackSizeMb: 4,
          codeRangeSizeMb: 16,
        },
      });
      let settled = false;
      const finish = (fn: (value: any) => void, value: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        worker.removeAllListeners();
        void worker.terminate().catch(() => undefined);
        fn(value);
      };
      const timer = setTimeout(() => {
        finish(reject, Object.assign(new Error('计算超时'), { code: 'TIME_LIMIT' }));
      }, COMPUTE_LIMITS.max_time_ms + 1500);
      callbacks.registerTerminate(() => finish(reject, Object.assign(new Error('计算已取消'), { code: 'CANCELLED' })));
      worker.on('message', (message: any) => {
        if (message?.type === 'progress') {
          callbacks.onProgress({
            step: Number(message.step),
            t: Number(message.t),
            y: Number(message.y),
            max_abs: Number(message.max_abs),
            memory_bytes: Number(message.memory_bytes),
          });
          return;
        }
        if (message?.type === 'final' && message.outcome) {
          finish(resolve, message.outcome as WorkerOutcome);
          return;
        }
        if (message?.type === 'error') {
          finish(reject, Object.assign(new Error(String(message.message ?? '计算失败')), { code: typeof message.code === 'string' ? message.code : 'WORKER_FAILED' }));
        }
      });
      worker.once('error', (error: NodeJS.ErrnoException) => {
        finish(reject, Object.assign(error, { code: error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'MEMORY_LIMIT' : 'WORKER_FAILED' }));
      });
      worker.once('exit', (code) => {
        if (!settled) finish(reject, Object.assign(new Error('worker 提前退出'), { code: code === 0 ? 'WORKER_EXITED' : 'WORKER_FAILED' }));
      });
    });
  }
}

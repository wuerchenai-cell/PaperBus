/** 固定 Euler 计算的 worker 入口。只接受主进程已验证的模板 ID 与数值参数。
 * 不使用 eval / new Function / 动态 import / shell / 用户脚本。 */
import { parentPort, workerData } from 'node:worker_threads';
import {
  COMPUTE_LIMITS,
  type ComputePoint,
} from '../../shared/compute-api';
import { getComputeTemplate, validateTemplateParameters } from './templates';

export interface WorkerPayload {
  templateId: string;
  parameters: Record<string, number>;
  steps: number;
  limits: typeof COMPUTE_LIMITS;
}

export interface WorkerOutcome {
  status: 'succeeded' | 'failed';
  error_code: string | null;
  partial: boolean;
  steps_executed: number;
  actual_end_time: number;
  points: ComputePoint[];
  metrics: Record<string, number | null>;
  observed: {
    non_finite_at_step: number | null;
    max_abs: number | null;
    last_finite_step: number;
  };
  final_v: number | null;
  theory_stable: boolean;
  worker_memory_bytes: number;
  worker_rss_bytes: number;
  message: string | null;
}

export function runEulerTemplate(payload: WorkerPayload): WorkerOutcome {
  const template = getComputeTemplate(payload.templateId);
  if (!template) throw Object.assign(new Error('未知计算模板。'), { code: 'UNKNOWN_TEMPLATE' });
  const parameters = validateTemplateParameters(template, payload.parameters);
  const { steps, limits } = payload;
  if (!Number.isSafeInteger(steps) || steps < 1 || steps > limits.max_steps) {
    throw Object.assign(new Error('步数超出限制。'), { code: 'STEP_LIMIT' });
  }
  const h = parameters.h;
  if (!Number.isFinite(h) || h <= 0) throw Object.assign(new Error('步长无效。'), { code: 'INVALID_PARAMETER' });
  const theoryStable = template.stability(parameters);
  const hasV = template.template_id === 'euler-damped-oscillator';
  const pointStride = Math.max(1, Math.ceil(steps / limits.max_points));
  const progressStride = Math.max(1, Math.ceil(steps / 20));
  const started = Date.now();

  let state = template.initial(parameters);
  let maxAbs = Math.abs(state.y);
  let maxErr = 0;
  let nonFiniteAt: number | null = null;
  let lastFiniteStep = 0;
  let lastFiniteT = 0;
  let lastFiniteY = state.y;
  let lastFiniteV = state.v;
  let timeLimited = false;
  const points: ComputePoint[] = [{ step: 0, t: 0, y: state.y, ...(hasV ? { v: state.v } : {}) }];
  const firstExact = template.exact(parameters, 0);
  if (Number.isFinite(firstExact)) maxErr = Math.max(maxErr, Math.abs(state.y - firstExact));

  for (let step = 1; step <= steps; step += 1) {
    const t = step * h;
    const next = template.step(parameters, state, h);
    if (!Number.isFinite(next.y) || !Number.isFinite(next.v)) {
      nonFiniteAt = step;
      break;
    }
    state = next;
    lastFiniteStep = step;
    lastFiniteT = t;
    lastFiniteY = state.y;
    lastFiniteV = state.v;
    const abs = Math.abs(state.y);
    if (abs > maxAbs) maxAbs = abs;
    const exact = template.exact(parameters, t);
    if (Number.isFinite(exact)) {
      const error = Math.abs(state.y - exact);
      if (Number.isFinite(error) && error > maxErr) maxErr = error;
    }
    if (step % pointStride === 0 || step === steps) {
      points.push({ step, t, y: state.y, ...(hasV ? { v: state.v } : {}) });
    }
    if (step % progressStride === 0) {
      parentPort?.postMessage({
        type: 'progress',
        step,
        t,
        y: state.y,
        max_abs: maxAbs,
        memory_bytes: process.memoryUsage().heapUsed,
      });
    }
    if ((step & 1023) === 0 && Date.now() - started > limits.max_time_ms) {
      timeLimited = true;
      break;
    }
  }
  if (lastFiniteStep > 0 && points[points.length - 1].step !== lastFiniteStep) {
    points.push({ step: lastFiniteStep, t: lastFiniteT, y: lastFiniteY, ...(hasV ? { v: lastFiniteV } : {}) });
  }
  const actualEnd = lastFiniteT;
  const exactFinal = template.exact(parameters, actualEnd);
  const analyticErrorFinal = Number.isFinite(exactFinal) ? Math.abs(lastFiniteY - exactFinal) : null;
  const observedForMetrics = {
    final_value: lastFiniteY,
    max_abs: maxAbs,
    analytic_error_final: analyticErrorFinal ?? 0,
    analytic_error_max: maxErr,
    final_v: hasV ? lastFiniteV : null,
  };
  const metrics: Record<string, number | null> = {
    final_value: lastFiniteY,
    max_abs: maxAbs,
    analytic_error_final: analyticErrorFinal,
    analytic_error_max: maxErr,
    amplification: Math.abs(parameters.y0) > 0 ? maxAbs / Math.abs(parameters.y0) : null,
    ...template.extraMetrics(parameters, points, observedForMetrics),
  };
  const memory = process.memoryUsage();
  const errorCode = nonFiniteAt !== null ? 'NON_FINITE' : timeLimited ? 'TIME_LIMIT' : null;
  return {
    status: errorCode ? 'failed' : 'succeeded',
    error_code: errorCode,
    partial: errorCode !== null,
    steps_executed: lastFiniteStep,
    actual_end_time: actualEnd,
    points,
    metrics,
    observed: { non_finite_at_step: nonFiniteAt, max_abs: maxAbs, last_finite_step: lastFiniteStep },
    final_v: hasV ? lastFiniteV : null,
    theory_stable: theoryStable,
    worker_memory_bytes: memory.heapUsed,
    worker_rss_bytes: memory.rss,
    message:
      nonFiniteAt !== null
        ? `第 ${nonFiniteAt} 步出现非有限值；已停止并保留此前真实点。`
        : timeLimited
          ? `计算超过 ${limits.max_time_ms} ms，已在第 ${lastFiniteStep} 步停止。`
          : null,
  };
}

if (parentPort) {
  const port = parentPort;
  try {
    if (!workerData || typeof workerData !== 'object') throw Object.assign(new Error('缺少计算输入。'), { code: 'INVALID_WORKER_INPUT' });
    const payload = workerData as WorkerPayload;
    const outcome = runEulerTemplate(payload);
    const bytes = Buffer.byteLength(JSON.stringify(outcome), 'utf8');
    if (bytes > (payload.limits?.max_output_bytes ?? COMPUTE_LIMITS.max_output_bytes)) {
      port.postMessage({ type: 'error', code: 'OUTPUT_LIMIT', message: '结果超过输出上限，未保存。' });
    } else {
      port.postMessage({ type: 'final', outcome });
    }
  } catch (error) {
    port.postMessage({
      type: 'error',
      code: typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : 'WORKER_FAILED',
      message: String((error as Error).message ?? '计算失败。').slice(0, 500),
    });
  } finally {
    port.close();
  }
}

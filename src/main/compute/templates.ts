/** 固定计算模板：只接受模板 ID 与受限数值参数，不含 eval / new Function / shell / 文件路径。 */
import {
  COMPUTE_LIMITS,
  type ComputeMetricSpec,
  type ComputeParameterSpec,
  type ComputePoint,
  type ComputeTemplateId,
  type ComputeTemplateInfo,
  type ComputeTheory,
} from '../../shared/compute-api';

export interface ComputeTemplateDefinition extends ComputeTemplateInfo {
  parameterMap: Map<string, ComputeParameterSpec>;
  stability(parameters: Record<string, number>): boolean;
  exact(parameters: Record<string, number>, t: number): number;
  step(parameters: Record<string, number>, state: { y: number; v: number }, h: number): { y: number; v: number };
  initial(parameters: Record<string, number>): { y: number; v: number };
  steps(parameters: Record<string, number>): number;
  extraMetrics(parameters: Record<string, number>, points: ComputePoint[], observed: ObservedMetrics): Record<string, number | null>;
}

export interface ObservedMetrics {
  final_value: number;
  max_abs: number;
  analytic_error_final: number;
  analytic_error_max: number;
  final_v: number | null;
}

const commonMetrics: ComputeMetricSpec[] = [
  { key: 'final_value', label: '末值 y(T)', unit: '无量纲', direction: 'context' },
  { key: 'max_abs', label: '最大 |y|', unit: '无量纲', direction: 'context' },
  { key: 'analytic_error_final', label: '末值绝对误差', unit: '无量纲', direction: 'lower' },
  { key: 'analytic_error_max', label: '最大绝对误差（抽样点）', unit: '无量纲', direction: 'lower' },
  { key: 'amplification', label: '幅值放大 |y|max/|y0|', unit: '倍', direction: 'context' },
];

const spec = (key: string, label: string, unit: string, min: number, max: number, step: number, def: number): ComputeParameterSpec => ({ key, label, unit, min, max, step, default: def });

const decaySpecs = [
  spec('k', '衰减率 k', '1/时间', 0.01, 1000, 0.1, 1),
  spec('y0', '初值 y0', '无量纲', 0.01, 100, 0.1, 1),
  spec('t_end', '终止时间 T', '时间', 0.1, 100, 0.1, 12),
  spec('h', '步长 h', '时间', 0.001, 10, 0.05, 0.5),
];

const oscillatorSpecs = [
  spec('zeta', '阻尼比 ζ', '无量纲', 0.05, 0.95, 0.05, 0.5),
  spec('omega', '固有角频率 ω', '1/时间', 0.1, 1000, 0.1, 2),
  spec('y0', '初始位移 y0', '无量纲', -100, 100, 0.1, 1),
  spec('v0', '初始速度 v0', '无量纲/时间', -100, 100, 0.1, 0),
  spec('t_end', '终止时间 T', '时间', 0.1, 100, 0.1, 3.6),
  spec('h', '步长 h', '时间', 0.001, 10, 0.05, 0.2),
];

const decay: ComputeTemplateDefinition = {
  template_id: 'euler-decay',
  title: "显式 Euler · 线性衰减（默认 x'=-x）",
  template_version: '1.0.0',
  method: 'explicit-euler',
  equation: "y' = -k·y，y(0)=y0",
  exact_solution: 'y(t) = y0·exp(-k·t)',
  stability_condition: '0 < h·k < 2',
  parameters: decaySpecs,
  parameterMap: new Map(decaySpecs.map((item) => [item.key, item])),
  defaults: {
    baseline: { k: 1, y0: 1, t_end: 12, h: 0.5 },
    variant: { k: 1, y0: 1, t_end: 12, h: 1.5 },
    unstable: { k: 1, y0: 1, t_end: 12, h: 3 },
  },
  limits: COMPUTE_LIMITS,
  metrics: [...commonMetrics, { key: 'ratio_final', label: '末值比 |y(T)|/|y0|', unit: '倍', direction: 'context' }],
  notes: [
    "默认 k=1，即原最小模型 x'=-x；显式 Euler 离散更新因子为 1 − h，理论稳定条件是 |1 − h| < 1，即 0 < h < 2。",
    "h=3 时因子为 -2，真实出现交替放大；这是离散化表现，不等于连续模型 x'=-x 的理论结论错误。",
    '所有曲线点都由本次真实计算产生，不使用预制点、随机数或模拟成功响应。',
  ],
  stability: (p) => p.h * p.k < 2,
  exact: (p, t) => p.y0 * Math.exp(-p.k * t),
  initial: (p) => ({ y: p.y0, v: 0 }),
  step: (p, state, h) => ({ y: state.y + h * (-p.k * state.y), v: 0 }),
  steps: (p) => p.t_end / p.h,
  extraMetrics: (p, _points, observed) => ({
    ratio_final: Math.abs(observed.final_value) / Math.abs(p.y0),
  }),
};

const oscillator: ComputeTemplateDefinition = {
  template_id: 'euler-damped-oscillator',
  title: '显式 Euler · 阻尼振子',
  template_version: '1.0.0',
  method: 'explicit-euler',
  equation: "y'' + 2ζω·y' + ω²·y = 0，y(0)=y0，y'(0)=v0",
  exact_solution:
    'ζ<1 时 y(t)=exp(−ζωt)·[y0·cos(ω_d·t)+((v0+ζω·y0)/ω_d)·sin(ω_d·t)]，ω_d=ω·sqrt(1−ζ²)',
  stability_condition: '0 < h < 2ζ/ω',
  parameters: oscillatorSpecs,
  parameterMap: new Map(oscillatorSpecs.map((item) => [item.key, item])),
  defaults: {
    baseline: { zeta: 0.5, omega: 2, y0: 1, v0: 0, t_end: 3.6, h: 0.2 },
    variant: { zeta: 0.5, omega: 2, y0: 1, v0: 0, t_end: 3.6, h: 0.45 },
    unstable: { zeta: 0.5, omega: 2, y0: 1, v0: 0, t_end: 3.6, h: 0.9 },
  },
  limits: COMPUTE_LIMITS,
  metrics: [
    ...commonMetrics,
    { key: 'energy_final', label: '末态能量 E(T)', unit: '无量纲', direction: 'context' },
    { key: 'energy_ratio', label: '能量比 E(T)/E(0)', unit: '倍', direction: 'context' },
  ],
  notes: [
    '显式 Euler 的离散更新矩阵为 [[1,h],[−hω²,1−2ζωh]]；理论稳定条件是 0 < h < 2ζ/ω。',
    '名义稳定步长仍可能产生明显相位误差；实际观察按本次数值点记录，不把误差当作解析解错误。',
    '所有曲线点都由本次真实计算产生，不使用预制点、随机数或模拟成功响应。',
  ],
  stability: (p) => p.h < (2 * p.zeta) / p.omega,
  exact: (p, t) => {
    const wd = p.omega * Math.sqrt(1 - p.zeta * p.zeta);
    const decayFactor = Math.exp(-p.zeta * p.omega * t);
    return decayFactor * (p.y0 * Math.cos(wd * t) + ((p.v0 + p.zeta * p.omega * p.y0) / wd) * Math.sin(wd * t));
  },
  initial: (p) => ({ y: p.y0, v: p.v0 }),
  step: (p, state, h) => ({
    y: state.y + h * state.v,
    v: state.v + h * (-p.omega * p.omega * state.y - 2 * p.zeta * p.omega * state.v),
  }),
  steps: (p) => p.t_end / p.h,
  extraMetrics: (p, points, observed) => {
    const energy = (y: number, v: number) => 0.5 * (v * v + p.omega * p.omega * y * y);
    const last = points[points.length - 1];
    const start = points[0];
    const e0 = start ? energy(start.y, start.v ?? 0) : energy(p.y0, p.v0);
    const ef = observed.final_v === null || !last ? null : energy(observed.final_value, observed.final_v);
    return { energy_final: ef, energy_ratio: ef !== null && e0 > 0 ? ef / e0 : null };
  },
};

const REGISTRY: Record<ComputeTemplateId, ComputeTemplateDefinition> = {
  'euler-decay': decay,
  'euler-damped-oscillator': oscillator,
};

export function isComputeTemplateId(value: unknown): value is ComputeTemplateId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(REGISTRY, value);
}

export function computeTemplateIds(): ComputeTemplateId[] {
  return Object.keys(REGISTRY) as ComputeTemplateId[];
}

export function getComputeTemplate(templateId: string): ComputeTemplateDefinition | null {
  return isComputeTemplateId(templateId) ? REGISTRY[templateId] : null;
}

export function computeTemplateInfos(): ComputeTemplateInfo[] {
  return computeTemplateIds().map((id) => {
    const t = REGISTRY[id];
    return {
      template_id: t.template_id,
      title: t.title,
      template_version: t.template_version,
      method: t.method,
      equation: t.equation,
      exact_solution: t.exact_solution,
      stability_condition: t.stability_condition,
      parameters: t.parameters,
      defaults: t.defaults,
      limits: t.limits,
      metrics: t.metrics,
      notes: t.notes,
    };
  });
}

export class ComputeValidationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const plainRecord = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

export interface ValidatedComputeRequest {
  template: ComputeTemplateDefinition;
  parameters: Record<string, number>;
  variant_label: string;
  request_key: string;
  steps: number;
  theory_stable: boolean;
  comparison_key: string;
}

export function validateTemplateParameters(
  template: ComputeTemplateDefinition,
  raw: unknown,
): Record<string, number> {
  if (!plainRecord(raw)) throw new ComputeValidationError('INVALID_PARAMETERS', '参数必须是普通数值对象。');
  const keys = Object.keys(raw);
  if (keys.length > COMPUTE_LIMITS.max_parameters) {
    throw new ComputeValidationError('TOO_MANY_PARAMETERS', '参数数量超过限制。');
  }
  const expected = [...template.parameterMap.keys()];
  if (keys.some((key) => !template.parameterMap.has(key))) {
    throw new ComputeValidationError('UNKNOWN_PARAMETER', '参数包含模板未定义的键。');
  }
  if (expected.some((key) => !Object.prototype.hasOwnProperty.call(raw, key))) {
    throw new ComputeValidationError('MISSING_PARAMETER', '缺少模板必需的参数。');
  }
  const parameters: Record<string, number> = {};
  for (const key of expected) {
    const value = raw[key];
    const bounds = template.parameterMap.get(key)!;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new ComputeValidationError('INVALID_PARAMETER', `参数 ${key} 必须是有限数值。`);
    }
    if (value < bounds.min || value > bounds.max) {
      throw new ComputeValidationError('PARAMETER_OUT_OF_RANGE', `参数 ${key} 超出 ${bounds.min}–${bounds.max} 范围。`);
    }
    parameters[key] = value;
  }
  return parameters;
}

export function validateComputeRequest(raw: unknown): ValidatedComputeRequest {
  if (!plainRecord(raw)) throw new ComputeValidationError('INVALID_REQUEST', '计算请求必须是普通对象。');
  const allowedKeys = ['template_id', 'parameters', 'variant_label', 'request_key'];
  if (Object.keys(raw).some((key) => !allowedKeys.includes(key))) {
    throw new ComputeValidationError('UNKNOWN_REQUEST_FIELD', '计算请求包含未允许的字段。');
  }
  if (typeof raw.template_id !== 'string') throw new ComputeValidationError('UNKNOWN_TEMPLATE', '未知计算模板。');
  const template = getComputeTemplate(raw.template_id);
  if (!template) throw new ComputeValidationError('UNKNOWN_TEMPLATE', '未知计算模板；只允许应用内固定模板。');
  if (typeof raw.variant_label !== 'string' || raw.variant_label.length < 1 || raw.variant_label.length > 100) {
    throw new ComputeValidationError('INVALID_VARIANT_LABEL', '变体标签须为 1–100 个字符。');
  }
  if (typeof raw.request_key !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(raw.request_key)) {
    throw new ComputeValidationError('INVALID_REQUEST_KEY', '请求键须为 8–128 位字母、数字、下划线或短横线。');
  }
  const parameters = validateTemplateParameters(template, raw.parameters);
  const rawSteps = template.steps(parameters);
  if (!Number.isFinite(rawSteps)) throw new ComputeValidationError('INVALID_STEP_COUNT', '步数无法计算。');
  const steps = Math.round(rawSteps);
  if (Math.abs(rawSteps - steps) > 1e-9) {
    throw new ComputeValidationError('STEP_GRID_MISMATCH', '终止时间必须是步长的整数倍。');
  }
  if (!Number.isSafeInteger(steps) || steps < 1) throw new ComputeValidationError('INVALID_STEP_COUNT', '步数必须是正整数。');
  if (steps > COMPUTE_LIMITS.max_steps) {
    throw new ComputeValidationError('STEP_LIMIT', `步数 ${steps} 超过上限 ${COMPUTE_LIMITS.max_steps}。`);
  }
  const theory = template.stability(parameters);
  const comparison_key = comparisonKey(template, parameters);
  return { template, parameters, variant_label: raw.variant_label, request_key: raw.request_key, steps, theory_stable: theory, comparison_key };
}

function comparisonKey(template: ComputeTemplateDefinition, parameters: Record<string, number>): string {
  const filtered = Object.fromEntries(Object.entries(parameters).filter(([key]) => key !== 'h').sort(([a], [b]) => a.localeCompare(b)));
  return JSON.stringify({
    template_id: template.template_id,
    template_version: template.template_version,
    method: template.method,
    parameters: filtered,
    limits: template.limits,
  });
}

export function computeTheory(template: ComputeTemplateDefinition, parameters: Record<string, number>): ComputeTheory {
  const stable = template.stability(parameters);
  return {
    stable,
    condition: template.stability_condition,
    method: template.method,
    equation: template.equation,
    exact_solution: template.exact_solution,
    note: stable
      ? '理论稳定条件满足；实际误差仍取决于步长、浮点运算与终止时间。'
      : '理论稳定条件不满足；观察到的增长或非有限值属于离散数值表现，不等于原微分方程的理论结论错误。',
  };
}

/** 受控计算：固定模板、受限参数与真实运行记录的共享契约。
 * renderer 只发送模板 ID、受限数值参数和请求键；不承载表达式、脚本或任意路径。 */
export const COMPUTE_RESULT_FORMAT = 'paperbus_compute_result';
export const COMPUTE_RESULT_VERSION = 1;

export const COMPUTE_LIMITS = Object.freeze({
  max_steps: 50000,
  max_points: 1000,
  max_time_ms: 4000,
  max_output_bytes: 1024 * 1024,
  memory_mb: 128,
  max_parameters: 20,
});

export type ComputeTemplateId = 'euler-decay' | 'euler-damped-oscillator';
export type ComputeRunStatus = 'planned' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface ComputeParameterSpec {
  key: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  default: number;
}

export interface ComputeTemplateDefaults {
  baseline: Record<string, number>;
  variant: Record<string, number>;
  unstable: Record<string, number>;
}

export interface ComputeMetricSpec {
  key: string;
  label: string;
  unit: string;
  /** 只描述方向，不自动选冠军；受控计算界面只并排展示。 */
  direction: 'lower' | 'higher' | 'context';
}

export interface ComputeTemplateInfo {
  template_id: ComputeTemplateId;
  title: string;
  template_version: string;
  method: 'explicit-euler';
  equation: string;
  exact_solution: string;
  stability_condition: string;
  parameters: ComputeParameterSpec[];
  defaults: ComputeTemplateDefaults;
  limits: typeof COMPUTE_LIMITS;
  metrics: ComputeMetricSpec[];
  notes: string[];
}

export interface ComputePoint {
  step: number;
  t: number;
  y: number;
  v?: number;
}

export interface ComputeTheory {
  stable: boolean;
  condition: string;
  method: string;
  equation: string;
  exact_solution: string;
  note: string;
}

export interface ComputeResultArtifact {
  format: typeof COMPUTE_RESULT_FORMAT;
  version: typeof COMPUTE_RESULT_VERSION;
  run_id: string;
  template_id: string;
  template_version: string;
  status: Exclude<ComputeRunStatus, 'planned' | 'running'>;
  partial: boolean;
  error_code: string | null;
  parameters: Record<string, number>;
  limits: typeof COMPUTE_LIMITS;
  theory: ComputeTheory;
  metrics: Record<string, number | null>;
  points: ComputePoint[];
  steps: number;
  actual_end_time: number;
  timing: { started_at: string; finished_at: string; duration_ms: number };
  resource: { worker_memory_bytes: number; worker_rss_bytes: number };
  observed: {
    non_finite_at_step: number | null;
    max_abs: number | null;
    last_finite_step: number;
  };
}

export interface ComputeRunSummary {
  run_id: string;
  revision: number;
  model_id: string;
  implementation_id: string;
  template_id: string;
  template_version: string;
  variant_label: string;
  run_status: ComputeRunStatus;
  parameters: Record<string, number>;
  metrics: Record<string, number | null>;
  step_count: number;
  actual_end_time: number | null;
  theory_stable: boolean | null;
  input_sha256: string;
  result_sha256: string | null;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  worker_memory_bytes: number | null;
  error_code: string | null;
  partial: boolean;
  notes: string | null;
  /** 导入的研究包若含未知模板，只能读、不能再次执行。 */
  template_known: boolean;
  read_only: boolean;
  result_available: boolean;
}

export interface ComputePrepareRequest {
  template_id: string;
  parameters: Record<string, number>;
  variant_label: string;
  request_key: string;
}

export type ComputeFailure = { status: 'error' | 'read_only'; code: string; message: string;
  /** prepare validation refused before any storage IO or registration. Absent
   * for uncertain receipts/storage failures; these must retain the original key. */
  definitive?: true;
};

export type ComputePrepareResult =
  | { status: 'prepared'; run: ComputeRunSummary }
  | { status: 'existing'; run: ComputeRunSummary }
  | ComputeFailure;

export type ComputeStartResult =
  | { status: 'succeeded' | 'failed' | 'cancelled'; run: ComputeRunSummary; result: ComputeResultArtifact | null }
  | { status: 'running'; run: ComputeRunSummary }
  | ComputeFailure;

export type ComputeCancelResult =
  | { status: 'cancel_requested'; run: ComputeRunSummary }
  | { status: 'cancelled'; run: ComputeRunSummary }
  | { status: 'not_running'; run: ComputeRunSummary }
  | ComputeFailure;

export interface ComputeCompareRow {
  run_id: string;
  variant_label: string;
  run_status: ComputeRunStatus;
  parameters: Record<string, number>;
  metrics: Record<string, number | null>;
  theory_stable: boolean | null;
  partial: boolean;
  error_code: string | null;
}

export type ComputeCompareResult =
  | { status: 'ready'; rows: ComputeCompareRow[]; shared: Record<string, number>; differing: string[]; note: string }
  | { status: 'not_comparable'; rows: ComputeCompareRow[]; reasons: string[]; note: string }
  | ComputeFailure;

export interface ComputeApi {
  listComputeTemplates(): Promise<ComputeTemplateInfo[]>;
  listComputeRuns(): Promise<ComputeRunSummary[]>;
  prepareComputeRun(request: ComputePrepareRequest): Promise<ComputePrepareResult>;
  startComputeRun(request: { run_id: string }): Promise<ComputeStartResult>;
  cancelComputeRun(request: { run_id: string }): Promise<ComputeCancelResult>;
  readComputeResult(request: { run_id: string }): Promise<{ status: 'ready'; result: ComputeResultArtifact } | ComputeFailure>;
  compareComputeRuns(request: { run_ids: string[] }): Promise<ComputeCompareResult>;
}

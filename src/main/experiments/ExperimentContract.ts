import { ExperimentReturnSchema, ExperimentTaskInputSchema, type ExperimentReturn, type ExperimentTaskInput } from '../../shared/experiment-api';
import { StoreError } from '../store/storage-io';
import { parseStrictJson } from './StrictJson';

export type ContractResult<T> = { ok: true; value: T } | { ok: false; code: string; detail: string };

/**
 * 正反样例都走这里：结构层（重复键/尾随垃圾）→ Schema 层（字段与枚举）。
 * 只有一层校验通过才进入业务层（基准、证据、CAS），不会“看起来校验了”。
 */
export function parseReturnDocument(text: string): ContractResult<ExperimentReturn> {
  let raw: unknown;
  try {
    raw = parseStrictJson(text);
  } catch (error) {
    const code = (error as StoreError).code ?? 'RETURN_JSON_INVALID';
    return { ok: false, code, detail: code === 'EXPERIMENT_JSON_DUPLICATE_KEY' ? '重复键无法判定归属' : 'JSON 结构不合法' };
  }
  const parsed = ExperimentReturnSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, code: 'RETURN_SCHEMA_INVALID', detail: `${issue?.path.join('.') ?? ''} ${issue?.message ?? ''}`.trim() };
  }
  if (parsed.data.kind === 'plan' && !parsed.data.plan) return { ok: false, code: 'RETURN_SECTION_MISMATCH', detail: 'kind=plan 但缺少 plan' };
  if (parsed.data.kind === 'patch' && !parsed.data.patch) return { ok: false, code: 'RETURN_SECTION_MISMATCH', detail: 'kind=patch 但缺少 patch' };
  if (parsed.data.kind === 'results' && !parsed.data.results) return { ok: false, code: 'RETURN_SECTION_MISMATCH', detail: 'kind=results 但缺少 results' };
  return { ok: true, value: parsed.data };
}

export function parseTaskInput(raw: unknown): ContractResult<ExperimentTaskInput> {
  const parsed = ExperimentTaskInputSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, code: 'TASK_INPUT_INVALID', detail: `${issue?.path.join('.') ?? ''} ${issue?.message ?? ''}`.trim() };
  }
  return { ok: true, value: parsed.data };
}

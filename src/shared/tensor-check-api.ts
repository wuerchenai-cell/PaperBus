/** 轨道 Z：公式张量 Shape 与候选代码核对工作台共享契约。
 * 纯确定性、可解释、防注入。
 * 严禁使用 eval / new Function 执行外部输入代码；
 * 状态严格区分 unrun_candidate 与 verified_*。
 */
import { z } from 'zod';
import { IdSchema } from './workspace';
import { SourceAnchorSchema } from './evidence-api';

export type TemplateKind = 'matmul' | 'elementwise_broadcast' | 'reduction_sum';
export type VerificationStatus =
  | 'unrun_candidate'
  | 'verified_with_reference'
  | 'verified_with_runtime'
  | 'shape_mismatch'
  | 'invalid_params';

export interface TensorCheckRecord {
  id: string;
  revision: number;
  paperVersionId: string;
  paperId: string;
  name: string;
  formulaLatex: string;
  sourceAnchor: z.infer<typeof SourceAnchorSchema>;
  templateKind: TemplateKind;
  parameters: Record<string, unknown>;
  derivedShape: string;
  candidateCode: string;
  executionStatus: VerificationStatus;
  verificationNote: string;
  note: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface TensorCheckSnapshot {
  storeRevision: number;
  checks: TensorCheckRecord[];
}

export type TensorCheckFailure = {
  status: 'error' | 'read_only';
  code: string;
  message: string;
};

export type TensorCheckListResult =
  | { status: 'ready'; snapshot: TensorCheckSnapshot }
  | TensorCheckFailure;

export type TensorCheckWriteResult =
  | { status: 'saved' | 'already_applied'; record: TensorCheckRecord; storeRevision: number }
  | { status: 'conflict'; current: TensorCheckRecord | null; message: string }
  | TensorCheckFailure;

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s), 'Invalid control character');

const required = (max: number) => text(max).refine((s) => s.length > 0, 'Required');
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

export const TensorCheckFieldsSchema = z
  .object({
    paperVersionId: IdSchema,
    paperId: IdSchema,
    name: required(200),
    formulaLatex: required(2000),
    sourceAnchor: SourceAnchorSchema,
    templateKind: z.enum(['matmul', 'elementwise_broadcast', 'reduction_sum']),
    parameters: z.record(z.unknown()),
    derivedShape: text(500),
    candidateCode: text(4000),
    executionStatus: z.enum([
      'unrun_candidate',
      'verified_with_reference',
      'verified_with_runtime',
      'shape_mismatch',
      'invalid_params'
    ]),
    verificationNote: text(2000),
    note: text(2000)
  })
  .strict();

export const SaveTensorCheckSchema = z
  .object({
    checkId: IdSchema.optional(),
    paperVersionId: IdSchema,
    expectedRevision: revision,
    requestId: IdSchema,
    fields: TensorCheckFieldsSchema
  })
  .strict()
  .refine(
    (r) => Boolean(r.checkId) === (r.expectedRevision > 0),
    'Creation and revision disagree'
  );

export type SaveTensorCheckRequest = z.infer<typeof SaveTensorCheckSchema>;

export interface TensorCheckApi {
  listTensorChecks(): Promise<TensorCheckListResult>;
  saveTensorCheck(request: SaveTensorCheckRequest): Promise<TensorCheckWriteResult>;
}

/** 轨道 Z 符号、公式与复习表单可靠恢复共享契约（2026-10-25）。
 * 遵循严格可序列化 DTO 规范，杜绝函数闭包与内存单例泄露。
 * 覆盖全部保存/映射/认知/复习写操作与表单未保存草稿，落盘可见，支持强退恢复与原请求重试。 */
import { z } from 'zod';
import { IdSchema, RevisionSchema } from './workspace';
import {
  SaveSymbolSchema,
  SaveMappingSchema,
  SaveCognitionSchema,
  RecordReviewSchema,
  type SaveSymbolRequest,
  type SaveMappingRequest,
  type SaveCognitionRequest,
  type RecordReviewRequest
} from './symbol-review-api';

const NonnegativeRevisionSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

export const SymbolFormFieldsSchema = z.object({
  paperVersionId: z.string().max(200),
  notation: z.string().max(2000),
  meaning: z.string().max(5000),
  unit: z.string().max(200),
  shape: z.string().max(50),
  domain: z.string().max(5000),
  sectionScope: z.string().max(1000),
  personalNotation: z.string().max(2000),
  pageIndex: z.string().max(20),
  quote: z.string().max(5000),
  condition: z.string().max(5000),
  question: z.string().max(2000),
  reviewNote: z.string().max(5000),
  formBase: z.object({
    key: z.string().max(5000),
    id: IdSchema.optional(),
    revision: NonnegativeRevisionSchema
  }).nullable()
}).strict();
export type SymbolFormFields = z.infer<typeof SymbolFormFieldsSchema>;

export const SymbolPendingActionSchema = z.discriminatedUnion('method', [
  z.object({
    method: z.literal('save_symbol'),
    requestId: IdSchema,
    viewId: z.string().min(1).max(200),
    paperVersionId: z.string().max(200),
    assetSha256: z.string().max(200).nullable(),
    targetId: IdSchema.nullable(),
    expectedRevision: NonnegativeRevisionSchema,
    request: SaveSymbolSchema,
    submittedAt: z.string().max(100)
  }).strict(),
  z.object({
    method: z.literal('save_mapping'),
    requestId: IdSchema,
    viewId: z.string().min(1).max(200),
    paperVersionId: z.string().max(200).nullable(),
    assetSha256: z.string().max(200).nullable(),
    targetId: IdSchema.nullable(),
    expectedRevision: NonnegativeRevisionSchema,
    request: SaveMappingSchema,
    submittedAt: z.string().max(100)
  }).strict(),
  z.object({
    method: z.literal('save_cognition'),
    requestId: IdSchema,
    viewId: z.string().min(1).max(200),
    paperVersionId: z.string().max(200).nullable(),
    assetSha256: z.string().max(200).nullable(),
    targetId: IdSchema.nullable(),
    expectedRevision: NonnegativeRevisionSchema,
    request: SaveCognitionSchema,
    submittedAt: z.string().max(100)
  }).strict(),
  z.object({
    method: z.literal('record_review'),
    requestId: IdSchema,
    viewId: z.string().min(1).max(200),
    paperVersionId: z.string().max(200).nullable(),
    assetSha256: z.string().max(200).nullable(),
    targetId: IdSchema.nullable(),
    expectedRevision: NonnegativeRevisionSchema,
    request: RecordReviewSchema,
    submittedAt: z.string().max(100)
  }).strict()
]);
export type SymbolPendingActionDTO = z.infer<typeof SymbolPendingActionSchema>;

export const SymbolRecoveryRecordSchema = z.object({
  viewId: z.string().min(1).max(200),
  paperVersionId: z.string().max(200),
  draft: SymbolFormFieldsSchema,
  pendingAction: SymbolPendingActionSchema.nullable(),
  status: z.enum(['draft', 'pending_ack', 'conflict']),
  updatedAt: z.string().max(100)
}).strict();
export type SymbolRecoveryRecord = z.infer<typeof SymbolRecoveryRecordSchema>;

export const SymbolRecoveryEntrySchema = z.object({
  record: SymbolRecoveryRecordSchema,
  generation: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 2)
}).strict();
export type SymbolRecoveryEntry = z.infer<typeof SymbolRecoveryEntrySchema>;

export const SymbolRecoveryActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('put'),
    viewId: z.string().min(1).max(200),
    expectedGeneration: z.number().int().nonnegative(),
    requestId: IdSchema,
    record: SymbolRecoveryRecordSchema
  }).strict(),
  z.object({
    action: z.literal('remove'),
    viewId: z.string().min(1).max(200),
    expectedGeneration: z.number().int().nonnegative(),
    requestId: IdSchema,
    confirmed: z.literal(true)
  }).strict(),
  z.object({
    action: z.literal('clear_pending'),
    viewId: z.string().min(1).max(200),
    expectedGeneration: z.number().int().nonnegative(),
    requestId: IdSchema,
    confirmedRequestId: IdSchema
  }).strict()
]);
export type SymbolRecoveryAction = z.infer<typeof SymbolRecoveryActionSchema>;

export interface SymbolRecoveryState {
  entries: SymbolRecoveryEntry[];
  versions: Array<{ viewId: string; generation: number }>;
  persisted: boolean;
  code?: string;
  message?: string;
}

export type SymbolRecoveryResult = SymbolRecoveryState & (
  | { status: 'ready' | 'read_only' | 'error' | 'conflict'; code?: string; message?: string }
  | { status: 'saved'; generation: number; replayed?: boolean }
);

export interface SymbolRecoveryApi {
  loadSymbolRecovery(): Promise<SymbolRecoveryResult>;
  commitSymbolRecovery(action: SymbolRecoveryAction): Promise<SymbolRecoveryResult>;
}

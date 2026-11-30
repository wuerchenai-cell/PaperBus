/**
 * 外部 Agent 结构化提案：公共契约（渲染进程 / 主进程共用）。
 *
 * 提案文档本身由既有 `src/shared/schemas/proposal.schema.json` 校验（单一契约，不另立规则）；
 * 本文件只声明任务快照、候选、决定、日志这些运行时对象的形状与边界常量。
 */
import { z } from 'zod';

export const PROPOSAL_TASK_FORMAT = 'paperbus_proposal_task';
export const PROPOSAL_JOURNAL_FORMAT = 'paperbus_proposal_journal';
export const PROPOSAL_SCHEMA_VERSION = '1.0';

/** 合同白名单：不接受任何其它操作。 */
export const ALLOWED_OPS = ['create_insight', 'append_note'] as const;
export type AllowedOp = (typeof ALLOWED_OPS)[number];

/** 上限：包 512KiB、单条正文 50000 字、单次 50 个操作、证据 200 条。 */
export const MAX_PACKAGE_BYTES = 512 * 1024;
export const MAX_BODY_CHARS = 50000;
export const MAX_OPERATIONS = 50;
export const MAX_EVIDENCE = 200;
export const MAX_JOURNAL_BYTES = 4 * 1024 * 1024;
export const MAX_HELD_CANDIDATES = 32;

const IdSchema = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,95}$/);
const HashSchema = z.string().regex(/^[0-9a-f]{64}$/);

/* ---------------------------------------------------------------- 导出任务 */

export const ProposalExportSchema = z
  .object({
    taskId: IdSchema,
    paperVersionIds: z.array(IdSchema).min(1).max(200),
    noteIds: z.array(IdSchema).max(200).default([]),
  })
  .strict();
export type ProposalExportRequest = z.infer<typeof ProposalExportSchema>;

export const ProposalPaperScopeSchema = z
  .object({
    paper_version_id: IdSchema,
    asset_sha256: HashSchema,
    file_name: z.string().max(1024),
    page_count: z.number().int().min(0).max(100000),
  })
  .strict();

export const ProposalNoteScopeSchema = z
  .object({
    note_id: IdSchema,
    revision: z.number().int().min(1),
    title: z.string().max(300),
  })
  .strict();

export const ProposalEvidenceScopeSchema = z
  .object({
    id: IdSchema,
    paper_version_id: IdSchema,
    revision: z.number().int().min(1),
    page_index: z.number().int().min(0),
    quote: z.string().max(2000),
  })
  .strict();

export const ProposalTaskSchema = z
  .object({
    format: z.literal(PROPOSAL_TASK_FORMAT),
    version: z.literal(1),
    task_id: IdSchema,
    created_at: z.string(),
    base_revision: z.number().int().min(0),
    allowed_ops: z.array(z.enum(ALLOWED_OPS)).min(1),
    limits: z
      .object({
        max_operations: z.literal(MAX_OPERATIONS),
        max_body_chars: z.literal(MAX_BODY_CHARS),
        max_package_bytes: z.literal(MAX_PACKAGE_BYTES),
      })
      .strict(),
    paper_versions: z.array(ProposalPaperScopeSchema).min(1),
    notes: z.array(ProposalNoteScopeSchema),
    evidence: z.array(ProposalEvidenceScopeSchema),
  })
  .strict();
export type ProposalTask = z.infer<typeof ProposalTaskSchema>;

/** 提案文档（已由 JSON Schema 校验），这里只做类型声明。 */
export interface ProposalOperation {
  op: AllowedOp;
  entity_id?: string;
  note_id?: string;
  base_revision?: number;
  body_markdown: string;
  source_kind: 'ai_candidate';
  verification: 'unreviewed';
  evidence_ids: string[];
}
export interface ProposalDocument {
  schema_version: '1.0';
  task_id: string;
  idempotency_key: string;
  base_revision?: number;
  preview_only?: true;
  scope: { paper_version_ids: string[]; target_note_ids: string[] };
  operations: ProposalOperation[];
}

/* ---------------------------------------------------------------- 预览 */

export const ProposalPreviewItemSchema = z
  .object({
    index: z.number().int().min(0),
    op: z.enum(ALLOWED_OPS),
    target: z.string(),
    action: z.enum(['create', 'append']),
    body_chars: z.number().int().min(0),
    added_chars: z.number().int().min(0),
    result_chars: z.number().int().min(0),
    evidence: z.array(
      z.object({ id: IdSchema, page_index: z.number().int().min(0), quote: z.string().max(2000) }).strict(),
    ),
  })
  .strict();

export const ProposalCandidateSchema = z
  .object({
    candidate_id: z.string().regex(/^prc_[0-9a-f]{32}$/),
    task_id: IdSchema,
    idempotency_key: IdSchema,
    request_sha256: HashSchema,
    store_revision: z.number().int().min(0),
    base_revision: z.number().int().min(0),
    created_at: z.string(),
    status: z.enum(['pending', 'accepted', 'rejected']),
    document: z.unknown(),
    items: z.array(ProposalPreviewItemSchema),
    warnings: z.array(z.string().max(500)),
    decision: z
      .object({
        decision_id: z.string(),
        action: z.enum(['accepted', 'rejected']),
        at: z.string(),
        reason: z.string().max(500).nullable(),
        idempotency_key: z.string().nullable(),
        affected_entity_ids: z.array(z.string()).nullable(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type ProposalCandidate = z.infer<typeof ProposalCandidateSchema>;

export const ProposalJournalSchema = z
  .object({
    format: z.literal(PROPOSAL_JOURNAL_FORMAT),
    version: z.literal(1),
    tasks: z.array(ProposalTaskSchema),
    candidates: z.array(ProposalCandidateSchema),
    /** 已采用/已拒绝的应用级幂等记账：key → 请求摘要 + 结果。 */
    applications: z.array(
      z
        .object({
          idempotency_key: IdSchema,
          request_sha256: HashSchema,
          candidate_id: z.string(),
          at: z.string(),
          affected_entity_ids: z.array(z.string()),
          commit_id: z.string().nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type ProposalJournal = z.infer<typeof ProposalJournalSchema>;

/* ---------------------------------------------------------------- 采用/拒绝 */

export const ProposalAcceptSchema = z
  .object({
    candidateId: z.string().regex(/^prc_[0-9a-f]{32}$/),
    expectedRevision: z.number().int().min(0),
    /** 用户必须显式确认，拒绝“顺手点掉”。 */
    confirmed: z.literal(true),
  })
  .strict();
export type ProposalAcceptRequest = z.infer<typeof ProposalAcceptSchema>;

export const ProposalRejectSchema = z
  .object({
    candidateId: z.string().regex(/^prc_[0-9a-f]{32}$/),
    reason: z.string().min(1).max(500),
  })
  .strict();
export type ProposalRejectRequest = z.infer<typeof ProposalRejectSchema>;

export const ProposalStateSchema = z.object({}).strict();

/* ---------------------------------------------------------------- 结果 */

export interface ProposalFailure {
  status: 'error' | 'read_only';
  code: string;
  message: string;
}

export type ProposalExportResult =
  | { status: 'exported'; directory: string; task: ProposalTask; files: { name: string; bytes: number; sha256: string }[] }
  | { status: 'already_exported'; directory: string; task: ProposalTask }
  | ProposalFailure;

export type ProposalPreviewResult =
  | { status: 'preview'; candidate: ProposalCandidate }
  | { status: 'already_applied'; candidateId: string; affected_entity_ids: string[]; commitId: string | null }
  | ProposalFailure;

export type ProposalAcceptResult =
  | { status: 'accepted'; candidateId: string; affected_entity_ids: string[]; commitId: string | null }
  | { status: 'already_applied'; candidateId: string; affected_entity_ids: string[]; commitId: string | null }
  | { status: 'conflict'; code: string; message: string; candidateId: string }
  | ProposalFailure;

export type ProposalRejectResult =
  | { status: 'rejected'; candidateId: string }
  | { status: 'already_decided'; candidateId: string; action: 'accepted' | 'rejected' }
  | ProposalFailure;

export interface ProposalState {
  tasks: ProposalTask[];
  candidates: ProposalCandidate[];
  applications: ProposalJournal['applications'];
}

export type ProposalStateResult = { status: 'ready'; state: ProposalState } | ProposalFailure;

/* ---------------------------------------------------------------- 渲染层接口 */

/** 窄接口：只允许导出任务、导入预览、明确接受/拒绝、读取状态；没有“直接写”入口。 */
export interface ProposalApi {
  exportProposalTask(request: ProposalExportRequest): Promise<ProposalExportResult>;
  /** 主进程弹文件选择框；用户取消返回 { status:'cancelled' }。 */
  previewProposalFile(): Promise<ProposalPreviewResult | { status: 'cancelled' }>;
  acceptProposal(request: ProposalAcceptRequest): Promise<ProposalAcceptResult>;
  rejectProposal(request: ProposalRejectRequest): Promise<ProposalRejectResult>;
  readProposalState(): Promise<ProposalStateResult>;
}

declare global {
  interface Window {
    /** 主进程窄桥；未接线时为 undefined（组件必须按只读降级处理）。 */
    paperbusProposal?: ProposalApi;
  }
}

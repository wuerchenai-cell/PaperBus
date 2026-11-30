/** 张量核对表单：表单快照、脏态基准与逐视图恢复稿的纯函数编解码。
 *
 * v2 恢复信封（挂在本 tool view 的 local_state.draft，不另建规范库）保存：
 * 完整 fields、verification/probe 签名、来源身份、插入目标模式与 noteId、
 * editGeneration，以及本次插入的冻结 payload / 精确 SaveNoteInput / 回执身份。
 *
 * 三条硬约束：
 * 1) 只写 JSON 安全值：undefined / NaN / Infinity / 函数 / 循环对象一律拒绝；
 * 2) 「脏」是相对最后一次确认落盘的恢复稿，目标与插入请求的变化也算脏；
 * 3) 未知版本、未知键、坏 AST、source/target 不一致都返回只读原稿，
 *    不规整成默认表单，也不允许 400ms 自动写回覆盖原字节。
 */
import type { SaveNoteInput } from './workspace-api';
import type { SaveTensorCheckRequest, TemplateKind, VerificationStatus } from './tensor-check-api';
import {
  TENSOR_NOTE_CONTENT_LIMIT,
  TENSOR_NOTE_TITLE_LIMIT,
  tensorNoteIdempotencyKey,
  type TensorNotePayload,
  type TensorNoteTarget,
} from './tensor-note-insert';

export interface TensorFormValues {
  paperVersionId: string;
  name: string;
  formulaLatex: string;
  pageIndex: string;
  quote: string;
  note: string;
  templateKind: TemplateKind;
  matmulShapeA: string;
  matmulShapeB: string;
  broadcastShapeA: string;
  broadcastShapeB: string;
  broadcastOp: string;
  reductionShapeA: string;
  reductionAxes: string;
  reductionKeepdims: boolean;
}

export const TENSOR_FORM_DEFAULTS: TensorFormValues = {
  paperVersionId: '',
  name: '注意力矩阵投影 (Attention Projection)',
  formulaLatex: 'Q K^T / \\sqrt{d_k}',
  pageIndex: '0',
  quote: 'Scaled Dot-Product Attention',
  note: '',
  templateKind: 'matmul',
  matmulShapeA: 'B, H, M, K',
  matmulShapeB: 'B, H, N, K',
  broadcastShapeA: 'B, 1, D',
  broadcastShapeB: 'B, N, D',
  broadcastOp: '+',
  reductionShapeA: 'B, M, N',
  reductionAxes: '-1',
  reductionKeepdims: false,
};

/** 参与「表单是否被改过」比较的字段顺序固定，保证签名稳定可重放。 */
const SIGNATURE_FIELDS: readonly (keyof TensorFormValues)[] = [
  'paperVersionId',
  'name',
  'formulaLatex',
  'pageIndex',
  'quote',
  'note',
  'templateKind',
  'matmulShapeA',
  'matmulShapeB',
  'broadcastShapeA',
  'broadcastShapeB',
  'broadcastOp',
  'reductionShapeA',
  'reductionAxes',
  'reductionKeepdims',
];

/** 影响数值探针结果的字段：来源（论文）+ 模板 + 形状/轴/keepdims。 */
const PROBE_FIELDS: readonly (keyof TensorFormValues)[] = [
  'paperVersionId',
  'templateKind',
  'matmulShapeA',
  'matmulShapeB',
  'broadcastShapeA',
  'broadcastShapeB',
  'broadcastOp',
  'reductionShapeA',
  'reductionAxes',
  'reductionKeepdims',
];

const FIELD_LABELS: Partial<Record<keyof TensorFormValues, string>> = {
  paperVersionId: '论文来源',
  name: '核对项名称',
  formulaLatex: '公式',
  pageIndex: '出处页码',
  quote: '引文',
  note: '注记',
  templateKind: '算子模板',
  matmulShapeA: 'A 形状',
  matmulShapeB: 'B 形状',
  broadcastShapeA: 'A 形状',
  broadcastShapeB: 'B 形状',
  broadcastOp: '运算操作符',
  reductionShapeA: 'A 形状',
  reductionAxes: '求和轴',
  reductionKeepdims: '保持维度',
};

export const TENSOR_INSERT_TARGET_LABEL = '插入目标';

export function tensorFormSignature(v: TensorFormValues): string {
  return JSON.stringify(SIGNATURE_FIELDS.map((key) => [key, v[key]]));
}

export function tensorProbeSignature(v: TensorFormValues): string {
  return JSON.stringify(PROBE_FIELDS.map((key) => [key, v[key]]));
}

/** 用户可读的「改了哪些项」——用于脏态提示，避免只给一个布尔。 */
export function tensorChangedFields(current: TensorFormValues, baseline: TensorFormValues): string[] {
  return SIGNATURE_FIELDS.filter((key) => current[key] !== baseline[key]).map(
    (key) => FIELD_LABELS[key] ?? String(key),
  );
}

const TEMPLATES: readonly TemplateKind[] = ['matmul', 'elementwise_broadcast', 'reduction_sum'];
const STATUSES: readonly VerificationStatus[] = [
  'unrun_candidate',
  'verified_with_reference',
  'verified_with_runtime',
  'shape_mismatch',
  'invalid_params',
];

export interface TensorVerification {
  status: VerificationStatus;
  summary: string;
  /** 该结论对应的探针签名；null 表示结论来自已存记录，不能当成本次运行。 */
  signature: string | null;
}

export type TensorTargetMode = 'unset' | 'new' | 'existing';

export interface TensorTargetSelection {
  mode: TensorTargetMode;
  /** existing 必须是非空 noteId；new/unset 必须为 null。 */
  noteId: string | null;
}

export interface TensorDraftSource {
  paperVersionId: string;
  assetSha256: string;
  pageIndex: number | null;
}

export type TensorInsertStatus = 'none' | 'prepared' | 'ack_unconfirmed' | 'acknowledged' | 'conflict';

export interface TensorInsertDraft {
  status: TensorInsertStatus;
  requestId: string;
  payloadKey: string;
  submittedGeneration: number;
  /** 点击插入时冻结的 payload（含原 target body 快照）；恢复重试不再从列表重拼。 */
  payload: TensorNotePayload | null;
  /** 第一次发送与恢复重试逐字段相同的 SaveNoteInput。 */
  request: SaveNoteInput | null;
  knownNoteId: string | null;
  receiptNoteId: string | null;
  message: string;
}

export interface TensorDraftV2 {
  version: 2;
  fields: TensorFormValues;
  verification: TensorVerification;
  savedAt: string;
  source: TensorDraftSource;
  target: TensorTargetSelection;
  editGeneration: number;
  insert: TensorInsertDraft;
  pendingCheck: SaveTensorCheckRequest | null;
}

export type TensorDraft = TensorDraftV2;

export type TensorDraftRead =
  | { kind: 'absent' }
  | { kind: 'invalid'; reason: string; raw?: unknown }
  | { kind: 'read_only'; reason: string; raw: unknown; version: unknown }
  | { kind: 'ok'; draft: TensorDraftV2; originVersion: 1 | 2 };

export const TENSOR_DRAFT_MAX_BYTES = 262144;

export function emptyTensorInsertDraft(): TensorInsertDraft {
  return {
    status: 'none',
    requestId: '',
    payloadKey: '',
    submittedGeneration: 0,
    payload: null,
    request: null,
    knownNoteId: null,
    receiptNoteId: null,
    message: '',
  };
}

export function emptyTensorTarget(): TensorTargetSelection {
  return { mode: 'new', noteId: null };
}

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown, max: number, fallback: string): string =>
  typeof value === 'string' ? value.slice(0, max) : fallback;

const safeInt = (value: unknown, fallback: number, min = 0): number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min ? value : fallback;

function firstUnknown(value: Record<string, unknown>, allowed: readonly string[]): string | null {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) return key;
  return null;
}

/** 递归验证 JSON 安全值；只读/写入共用，避免 NaN 或 undefined 进入 local_state。 */
function assertJsonSafe(value: unknown, path = '$', seen = new Set<object>()): void {
  if (value === null) return;
  const kind = typeof value;
  if (kind === 'string' || kind === 'boolean') return;
  if (kind === 'number') {
    if (!Number.isFinite(value)) throw new Error(`${path} 不是有限数值`);
    return;
  }
  if (kind !== 'object') throw new Error(`${path} 含有非 JSON 值`);
  const object = value as Record<string, unknown>;
  if (seen.has(object)) throw new Error(`${path} 含有循环引用`);
  seen.add(object);
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertJsonSafe(item, `${path}[${index}]`, seen));
  } else {
    for (const [key, item] of Object.entries(object)) assertJsonSafe(item, `${path}.${key}`, seen);
  }
  seen.delete(object);
}

function isVersionedBody(value: unknown): boolean {
  if (!record(value)) return false;
  if (typeof value.ast_format !== 'string' || !value.ast_format) return false;
  if (!Number.isSafeInteger(value.ast_revision) || (value.ast_revision as number) < 1) return false;
  if (!record(value.root)) return false;
  if (typeof value.root.node_type !== 'string' || !value.root.node_type) return false;
  return Array.isArray(value.root.children);
}

function isPayloadStatus(value: unknown): value is VerificationStatus {
  return STATUSES.includes(value as VerificationStatus);
}

function readTargetNote(value: unknown, paperVersionId: string): TensorNoteTarget {
  if (!record(value)) throw Error('target 不是对象');
  const unknown = firstUnknown(value, ['noteId', 'title', 'revision', 'body', 'paperVersionId']);
  if (unknown) throw Error(`target 含未知字段 ${unknown}`);
  const noteId = typeof value.noteId === 'string' ? value.noteId : '';
  if (!noteId) throw Error('target 缺少 noteId');
  const title = typeof value.title === 'string' ? value.title.slice(0, TENSOR_NOTE_TITLE_LIMIT) : '';
  const revision = safeInt(value.revision, 0, 1);
  if (revision < 1) throw Error('target revision 无效');
  if (!isVersionedBody(value.body)) throw Error('target body 不是可识别的 VersionedBody');
  const targetPaper = typeof value.paperVersionId === 'string' ? value.paperVersionId : '';
  if (!targetPaper) throw Error('target 缺少论文版本');
  if (paperVersionId && targetPaper !== paperVersionId) throw Error('target 与 payload 论文不一致');
  return { noteId, title, revision, body: value.body as TensorNoteTarget['body'], paperVersionId: targetPaper };
}

function readPayload(value: unknown): TensorNotePayload {
  if (!record(value)) throw Error('insert.payload 不是对象');
  const unknown = firstUnknown(value, [
    'title',
    'content',
    'paperVersionId',
    'requestId',
    'checkStatus',
    'probeSummary',
    'knownNoteId',
    'targetNote',
  ]);
  if (unknown) throw Error(`insert.payload 含未知字段 ${unknown}`);
  const title = typeof value.title === 'string' ? value.title : '';
  if (!title.trim() || title.length > TENSOR_NOTE_TITLE_LIMIT) throw Error('insert.payload 标题无效');
  const content = typeof value.content === 'string' ? value.content : '';
  if (!content || content.length > TENSOR_NOTE_CONTENT_LIMIT) throw Error('insert.payload 正文无效');
  const paperVersionId = typeof value.paperVersionId === 'string' ? value.paperVersionId : '';
  if (!paperVersionId) throw Error('insert.payload 缺少论文版本');
  const requestId = typeof value.requestId === 'string' ? value.requestId : '';
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(requestId)) throw Error('insert.payload requestId 无效');
  if (!isPayloadStatus(value.checkStatus)) throw Error('insert.payload 核对状态无效');
  const probeSummary = typeof value.probeSummary === 'string' ? value.probeSummary.slice(0, 2000) : '';
  const knownNoteId =
    value.knownNoteId === null || value.knownNoteId === undefined
      ? null
      : typeof value.knownNoteId === 'string' && value.knownNoteId
      ? value.knownNoteId
      : null;
  const targetNote = value.targetNote === null || value.targetNote === undefined
    ? null
    : readTargetNote(value.targetNote, paperVersionId);
  return {
    title,
    content,
    paperVersionId,
    requestId,
    checkStatus: value.checkStatus,
    probeSummary,
    ...(knownNoteId ? { knownNoteId } : {}),
    targetNote,
  };
}

function readSaveNoteInput(value: unknown): SaveNoteInput {
  if (!record(value)) throw Error('insert.request 不是对象');
  const unknown = firstUnknown(value, [
    'paperVersionId',
    'noteId',
    'title',
    'body',
    'expectedRevision',
    'idempotencyKey',
  ]);
  if (unknown) throw Error(`insert.request 含未知字段 ${unknown}`);
  const title = typeof value.title === 'string' ? value.title : '';
  if (!title.trim() || title.length > TENSOR_NOTE_TITLE_LIMIT) throw Error('insert.request 标题无效');
  if (!isVersionedBody(value.body)) throw Error('insert.request body 不是可识别的 VersionedBody');
  const expectedRevision = safeInt(value.expectedRevision, -1);
  if (expectedRevision < 0) throw Error('insert.request expectedRevision 无效');
  const idempotencyKey = typeof value.idempotencyKey === 'string' ? value.idempotencyKey : '';
  if (!/^tc_note_[A-Za-z0-9_-]{0,120}$/.test(idempotencyKey)) throw Error('insert.request 幂等键无效');
  const noteId = typeof value.noteId === 'string' && value.noteId ? value.noteId : undefined;
  const paperVersionId =
    typeof value.paperVersionId === 'string' && value.paperVersionId ? value.paperVersionId : undefined;
  return {
    ...(paperVersionId ? { paperVersionId } : {}),
    ...(noteId ? { noteId } : {}),
    title,
    body: value.body as SaveNoteInput['body'],
    expectedRevision,
    idempotencyKey,
  };
}

function readInsert(value: unknown): TensorInsertDraft {
  if (!record(value)) throw Error('insert 不是对象');
  const unknown = firstUnknown(value, [
    'status',
    'requestId',
    'payloadKey',
    'submittedGeneration',
    'payload',
    'request',
    'knownNoteId',
    'receiptNoteId',
    'message',
  ]);
  if (unknown) throw Error(`insert 含未知字段 ${unknown}`);
  const status = value.status;
  if (!['none', 'prepared', 'ack_unconfirmed', 'acknowledged', 'conflict'].includes(String(status))) {
    throw Error('insert.status 无法识别');
  }
  const message = typeof value.message === 'string' ? value.message.slice(0, 4000) : '';
  if (status === 'none') {
    if (value.payload !== null || value.request !== null) throw Error('insert.status=none 却带有请求');
    return emptyTensorInsertDraft();
  }
  const requestId = typeof value.requestId === 'string' ? value.requestId : '';
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(requestId)) throw Error('insert.requestId 无效');
  const payloadKey = typeof value.payloadKey === 'string' ? value.payloadKey : '';
  if (!payloadKey) throw Error('insert 缺少 payloadKey');
  const submittedGeneration = safeInt(value.submittedGeneration, -1);
  if (submittedGeneration < 0) throw Error('insert 提交代次无效');
  const payload = readPayload(value.payload);
  if (payload.requestId !== requestId) throw Error('insert.payload 与 requestId 不一致');
  const request = readSaveNoteInput(value.request);
  if (request.idempotencyKey !== tensorNoteIdempotencyKey(requestId)) {
    throw Error('insert.request 幂等键与 requestId 不一致');
  }
  if (payload.targetNote) {
    if (request.noteId !== payload.targetNote.noteId) throw Error('insert.request 目标与冻结 target 不一致');
    if (request.expectedRevision !== payload.targetNote.revision) {
      throw Error('insert.request 未冻结原 base revision');
    }
    if (request.paperVersionId !== undefined) throw Error('追加请求不应改变 norm 论文身份');
  } else {
    if (request.noteId !== undefined) throw Error('新建请求不应带 noteId');
    if (request.expectedRevision !== 0) throw Error('新建请求 revision 应为 0');
    if (request.paperVersionId !== payload.paperVersionId) throw Error('新建请求论文身份不一致');
  }
  const known =
    value.knownNoteId === null || value.knownNoteId === undefined
      ? null
      : typeof value.knownNoteId === 'string' && value.knownNoteId
      ? value.knownNoteId
      : null;
  const receipt =
    value.receiptNoteId === null || value.receiptNoteId === undefined
      ? null
      : typeof value.receiptNoteId === 'string' && value.receiptNoteId
      ? value.receiptNoteId
      : null;
  if (payload.knownNoteId && payload.knownNoteId !== known) throw Error('insert.payload knownNoteId 不一致');
  if (status === 'acknowledged' && !receipt) throw Error('insert.status=acknowledged 缺少回执 noteId');
  if (receipt && known !== receipt) throw Error('insert 回执与 knownNoteId 不一致');
  return {
    status: status as TensorInsertStatus,
    requestId,
    payloadKey,
    submittedGeneration,
    payload,
    request,
    knownNoteId: known,
    receiptNoteId: receipt,
    message,
  };
}

function readPendingCheck(value: unknown): SaveTensorCheckRequest | null {
  if (value === null || value === undefined) return null;
  if (!record(value)) throw Error('pendingCheck 不是对象');
  const unknown = firstUnknown(value, ['checkId', 'paperVersionId', 'expectedRevision', 'requestId', 'fields']);
  if (unknown) throw Error(`pendingCheck 含未知字段 ${unknown}`);
  if (typeof value.paperVersionId !== 'string' || !value.paperVersionId) throw Error('pendingCheck 缺少论文');
  if (!Number.isSafeInteger(value.expectedRevision) || (value.expectedRevision as number) < 0) {
    throw Error('pendingCheck revision 无效');
  }
  if (typeof value.requestId !== 'string' || !value.requestId) throw Error('pendingCheck 缺少 requestId');
  if (!record(value.fields)) throw Error('pendingCheck 缺少 fields');
  if (value.checkId !== undefined && typeof value.checkId !== 'string') throw Error('pendingCheck checkId 无效');
  return value as unknown as SaveTensorCheckRequest;
}

function readFieldsShape(value: unknown): ValueResult<TensorFormValues> {
  if (!record(value)) return { ok: false, reason: '草稿缺少表单字段' };
  const unknown = firstUnknown(value, SIGNATURE_FIELDS as readonly string[]);
  if (unknown) return { ok: false, reason: `表单含未知字段 ${unknown}`, readOnly: true };
  const templateKind = TEMPLATES.includes(value.templateKind as TemplateKind)
    ? (value.templateKind as TemplateKind)
    : null;
  if (!templateKind) return { ok: false, reason: '草稿里的算子模板无法识别' };
  return {
    ok: true,
    value: {
      paperVersionId: text(value.paperVersionId, 200, TENSOR_FORM_DEFAULTS.paperVersionId),
      name: text(value.name, 200, TENSOR_FORM_DEFAULTS.name),
      formulaLatex: text(value.formulaLatex, 2000, TENSOR_FORM_DEFAULTS.formulaLatex),
      pageIndex: text(value.pageIndex, 20, TENSOR_FORM_DEFAULTS.pageIndex),
      quote: text(value.quote, 2000, TENSOR_FORM_DEFAULTS.quote),
      note: text(value.note, 2000, TENSOR_FORM_DEFAULTS.note),
      templateKind,
      matmulShapeA: text(value.matmulShapeA, 200, TENSOR_FORM_DEFAULTS.matmulShapeA),
      matmulShapeB: text(value.matmulShapeB, 200, TENSOR_FORM_DEFAULTS.matmulShapeB),
      broadcastShapeA: text(value.broadcastShapeA, 200, TENSOR_FORM_DEFAULTS.broadcastShapeA),
      broadcastShapeB: text(value.broadcastShapeB, 200, TENSOR_FORM_DEFAULTS.broadcastShapeB),
      broadcastOp: text(value.broadcastOp, 8, TENSOR_FORM_DEFAULTS.broadcastOp),
      reductionShapeA: text(value.reductionShapeA, 200, TENSOR_FORM_DEFAULTS.reductionShapeA),
      reductionAxes: text(value.reductionAxes, 200, TENSOR_FORM_DEFAULTS.reductionAxes),
      reductionKeepdims: value.reductionKeepdims === true,
    },
  };
}

function verificationUnknownReason(value: unknown): string | null {
  if (!record(value)) return null;
  const key = firstUnknown(value, ['status', 'summary', 'signature']);
  if (key) return '验证信息含未知字段 ' + key;
  if ('status' in value && !STATUSES.includes(value.status as VerificationStatus)) return '验证状态未知，原稿保持只读';
  return null;
}

function readVerification(value: unknown): TensorVerification {
  const source = record(value) ? value : {};
  return {
    status: STATUSES.includes(source.status as VerificationStatus)
      ? (source.status as VerificationStatus)
      : 'unrun_candidate',
    summary: text(source.summary, 2000, ''),
    signature: typeof source.signature === 'string' ? source.signature : null,
  };
}

type ValueResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: string; readOnly?: boolean };

/** 写入 v2：先规整字段，再走与读取相同的严格校验，最后检查 JSON 安全与容量。 */
export function encodeTensorDraft(
  fields: TensorFormValues,
  verification: TensorVerification,
  now: string,
  extras: Partial<
    Pick<TensorDraftV2, 'source' | 'target' | 'editGeneration' | 'insert' | 'pendingCheck'>
  > = {},
): TensorDraftV2 {
  // 写入端兜底：非字符串表单值归一为空串，绝不让 undefined/null/数字进入 JSON。
  const normalized: TensorFormValues = { ...fields };
  for (const key of SIGNATURE_FIELDS) {
    if (key === 'reductionKeepdims') {
      (normalized as unknown as Record<string, unknown>)[key] = fields[key] === true;
    } else if (typeof fields[key] !== 'string') {
      (normalized as unknown as Record<string, unknown>)[key] = '';
    }
  }
  const fieldShape = readFieldsShape(normalized);
  if (!fieldShape.ok) throw Error(fieldShape.reason);
  const safeFields = fieldShape.value;
  if (
    extras.editGeneration !== undefined &&
    (!Number.isSafeInteger(extras.editGeneration) || extras.editGeneration < 0)
  ) {
    throw Error('editGeneration 必须是安全非负整数');
  }
  if (
    extras.source &&
    extras.source.pageIndex !== null &&
    (!Number.isSafeInteger(extras.source.pageIndex) || extras.source.pageIndex < 0)
  ) {
    throw Error('来源页码必须是安全非负整数或 null');
  }
  const target = extras.target ?? emptyTensorTarget();
  const draft: TensorDraftV2 = {
    version: 2,
    fields: safeFields,
    verification: {
      status: STATUSES.includes(verification.status) ? verification.status : 'unrun_candidate',
      summary: typeof verification.summary === 'string' ? verification.summary.slice(0, 2000) : '',
      signature: typeof verification.signature === 'string' ? verification.signature : null,
    },
    savedAt: typeof now === 'string' ? now.slice(0, 40) : '',
    source: extras.source ?? {
      paperVersionId: safeFields.paperVersionId,
      assetSha256: '',
      pageIndex: Number.isInteger(Number(safeFields.pageIndex)) ? Number(safeFields.pageIndex) : null,
    },
    target: {
      mode: target.mode,
      noteId: target.mode === 'existing' ? target.noteId : null,
    },
    editGeneration: safeInt(extras.editGeneration, 0),
    insert: extras.insert ?? emptyTensorInsertDraft(),
    pendingCheck: extras.pendingCheck ?? null,
  };
  assertJsonSafe(draft);
  let serialized: string;
  try {
    serialized = JSON.stringify(draft);
  } catch {
    throw Error('恢复稿无法序列化为 JSON');
  }
  if (serialized.length > TENSOR_DRAFT_MAX_BYTES) {
    throw Error(`恢复稿超过 ${TENSOR_DRAFT_MAX_BYTES} 字节上限，未写入`);
  }
  const checked = readV2(draft as unknown as Record<string, unknown>);
  if (checked.kind === 'absent') throw Error('恢复稿缺失');
  if (checked.kind !== 'ok') throw Error(checked.reason);
  return checked.draft;
}

function readV2(source: Record<string, unknown>): TensorDraftRead {
  const verificationReason = verificationUnknownReason(source.verification);
  if (verificationReason) return { kind: 'read_only', reason: verificationReason, raw: source, version: 2 };
  const unknown = firstUnknown(source, [
    'version',
    'fields',
    'verification',
    'savedAt',
    'source',
    'target',
    'editGeneration',
    'insert',
    'pendingCheck',
  ]);
  if (unknown) return { kind: 'read_only', reason: `恢复稿含未知字段 ${unknown}`, raw: source, version: 2 };
  const fieldShape = readFieldsShape(source.fields);
  if (!fieldShape.ok) {
    return fieldShape.readOnly
      ? { kind: 'read_only', reason: fieldShape.reason, raw: source, version: 2 }
      : { kind: 'invalid', reason: fieldShape.reason, raw: source };
  }
  const fields = fieldShape.value;
  const sourceRaw = source.source;
  if (!record(sourceRaw)) {
    return { kind: 'read_only', reason: '恢复稿缺少来源身份', raw: source, version: 2 };
  }
  const sourceUnknown = firstUnknown(sourceRaw, ['paperVersionId', 'assetSha256', 'pageIndex']);
  if (sourceUnknown) {
    return { kind: 'read_only', reason: `来源身份含未知字段 ${sourceUnknown}`, raw: source, version: 2 };
  }
  const sourcePaper = typeof sourceRaw.paperVersionId === 'string' ? sourceRaw.paperVersionId.slice(0, 200) : '';
  if (fields.paperVersionId && fields.paperVersionId !== sourcePaper) {
    return { kind: 'read_only', reason: '来源身份与表单论文不一致', raw: source, version: 2 };
  }
  const assetSha256 =
    typeof sourceRaw.assetSha256 === 'string' ? sourceRaw.assetSha256.slice(0, 64) : '';
  if (!sourcePaper && (fields.paperVersionId || assetSha256)) {
    return { kind: 'read_only', reason: '来源身份缺少论文版本', raw: source, version: 2 };
  }
  if (assetSha256 && !/^[a-fA-F0-9]{64}$/.test(assetSha256)) {
    return { kind: 'read_only', reason: '来源资产 SHA 格式无效', raw: source, version: 2 };
  }
  const pageIndex =
    sourceRaw.pageIndex === null
      ? null
      : Number.isSafeInteger(sourceRaw.pageIndex) && (sourceRaw.pageIndex as number) >= 0
      ? (sourceRaw.pageIndex as number)
      : NaN;
  if (pageIndex !== null && Number.isNaN(pageIndex)) {
    return { kind: 'read_only', reason: '来源页码无效', raw: source, version: 2 };
  }

  const targetRaw = source.target;
  if (!record(targetRaw)) return { kind: 'read_only', reason: '恢复稿缺少插入目标', raw: source, version: 2 };
  const targetUnknown = firstUnknown(targetRaw, ['mode', 'noteId']);
  if (targetUnknown) {
    return { kind: 'read_only', reason: `插入目标含未知字段 ${targetUnknown}`, raw: source, version: 2 };
  }
  const mode = targetRaw.mode;
  if (mode !== 'unset' && mode !== 'new' && mode !== 'existing') {
    return { kind: 'read_only', reason: '插入目标模式无法识别', raw: source, version: 2 };
  }
  const targetNoteId = typeof targetRaw.noteId === 'string' && targetRaw.noteId ? targetRaw.noteId : null;
  if (mode === 'existing' && !targetNoteId) {
    return { kind: 'read_only', reason: 'existing 目标缺少 noteId', raw: source, version: 2 };
  }
  if (mode !== 'existing' && targetRaw.noteId !== null) {
    return { kind: 'read_only', reason: '非 existing 目标不应带 noteId', raw: source, version: 2 };
  }
  const editGeneration = source.editGeneration;
  if (!Number.isSafeInteger(editGeneration) || (editGeneration as number) < 0) {
    return { kind: 'read_only', reason: 'editGeneration 无效', raw: source, version: 2 };
  }

  let insert: TensorInsertDraft;
  try {
    insert = readInsert(source.insert);
  } catch (error) {
    return { kind: 'read_only', reason: `插入请求不可恢复：${String((error as Error).message)}`, raw: source, version: 2 };
  }
  let pendingCheck: SaveTensorCheckRequest | null;
  try {
    pendingCheck = readPendingCheck(source.pendingCheck);
  } catch (error) {
    return { kind: 'read_only', reason: `待确认核对请求不可恢复：${String((error as Error).message)}`, raw: source, version: 2 };
  }
  try {
    assertJsonSafe(source);
  } catch (error) {
    return { kind: 'read_only', reason: `恢复稿不是 JSON 安全值：${String((error as Error).message)}`, raw: source, version: 2 };
  }
  let serialized: string;
  try {
    serialized = JSON.stringify(source);
  } catch {
    return { kind: 'read_only', reason: '恢复稿无法序列化为 JSON', raw: source, version: 2 };
  }
  if (serialized.length > TENSOR_DRAFT_MAX_BYTES) {
    return { kind: 'read_only', reason: `恢复稿超过 ${TENSOR_DRAFT_MAX_BYTES} 字节上限`, raw: source, version: 2 };
  }
  return {
    kind: 'ok',
    originVersion: 2,
    draft: {
      version: 2,
      fields,
      verification: readVerification(source.verification),
      savedAt: text(source.savedAt, 40, ''),
      source: { paperVersionId: sourcePaper, assetSha256, pageIndex },
      target: { mode, noteId: targetNoteId },
      editGeneration: editGeneration as number,
      insert,
      pendingCheck,
    },
  };
}

function readV1(source: Record<string, unknown>): TensorDraftRead {
  const verificationReason = verificationUnknownReason(source.verification);
  if (verificationReason) return { kind: 'read_only', reason: verificationReason, raw: source, version: 1 };
  const unknown = firstUnknown(source, ['version', 'fields', 'verification', 'savedAt']);
  if (unknown) return { kind: 'read_only', reason: '旧稿含未知字段 ' + unknown, raw: source, version: 1 };
  const fieldShape = readFieldsShape(source.fields);
  if (!fieldShape.ok) return { kind: 'invalid', reason: fieldShape.reason, raw: source };
  const fields = fieldShape.value;
  return {
    kind: 'ok',
    originVersion: 1,
    draft: {
      version: 2,
      fields,
      verification: readVerification(source.verification),
      savedAt: text(source.savedAt, 40, ''),
      source: {
        paperVersionId: fields.paperVersionId,
        assetSha256: '',
        pageIndex: Number.isInteger(Number(fields.pageIndex)) ? Number(fields.pageIndex) : null,
      },
      // v1 没有记录目标：只恢复 fields，绝不替用户决定新建。
      target: { mode: 'unset', noteId: null },
      editGeneration: 0,
      insert: emptyTensorInsertDraft(),
      pendingCheck: null,
    },
  };
}

/** 读恢复稿：v1 适配；v2 严格校验；未知/未来版本与未知键只读原样。 */
export function readTensorDraft(raw: unknown): TensorDraftRead {
  if (raw === null || raw === undefined) return { kind: 'absent' };
  if (!record(raw)) return { kind: 'invalid', reason: '草稿不是对象', raw };
  if (raw.version === 1) return readV1(raw);
  if (raw.version === 2) return readV2(raw);
  return {
    kind: 'read_only',
    reason: `未知草稿版本 ${String(raw.version)}，原稿只读保留`,
    raw,
    version: raw.version,
  };
}

/** 读回的表单要能直接用于渲染：论文不在当前资料里就清空来源，绝不猜第一篇。 */
export function adoptDraftPaper(paperVersionId: string, available: readonly string[]): {
  paperVersionId: string;
  dropped: boolean;
} {
  if (!paperVersionId) return { paperVersionId: '', dropped: false };
  return available.includes(paperVersionId)
    ? { paperVersionId, dropped: false }
    : { paperVersionId: '', dropped: true };
}

/** 读回的验证标记只在探针签名一致时才算「本次可复用」，否则降级。 */
export function adoptDraftVerification(
  draft: TensorDraft,
  currentProbeSignature: string,
): { verification: TensorVerification; downgraded: boolean } {
  const { status, summary, signature } = draft.verification;
  if (status !== 'unrun_candidate' && signature === currentProbeSignature) {
    return { verification: { status, summary, signature }, downgraded: false };
  }
  return {
    verification: { status: 'unrun_candidate', summary: '', signature: null },
    downgraded: status !== 'unrun_candidate',
  };
}

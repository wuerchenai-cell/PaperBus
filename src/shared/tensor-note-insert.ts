/** 张量核对 → 独立笔记的插入边界。
 *
 * 这里承担三件在产品里必须是硬约束的事：
 * 1) **论文身份**：绑定关系只取调用方显式给出的 `paperVersionId`，并且写回后要核对
 *    笔记实体的 `paper_version_id` / `note_scope`；不一致就不能报成功。
 * 2) **回执**：`saveNote` 是结构化回执，不是异常。只有 `saved` 且回执带 note 才算成功，
 *    `conflict` / `error` 一律如实转述，绝不显示"插入成功"。
 * 3) **幂等**：同一个 `requestId` 只能生成同一个幂等键。丢回执后重试沿用同一请求，
 *    服务端账本回放会返回同一条笔记，而不是再建一份。
 */
import type { VersionedBody } from './domain';
import type { SaveNoteInput, SaveNoteResult } from './workspace-api';
import type { VerificationStatus } from './tensor-check-api';
import { bodyFromPlainText } from '../domain/notes/NoteService';

export interface TensorNoteTarget {
  noteId: string;
  title: string;
  revision: number;
  body: VersionedBody;
  paperVersionId: string;
}

export interface TensorNotePayload {
  /** 用户点下按钮那一刻冻结的标题（不再随之后的输入变化） */
  title: string;
  /** 用户点下按钮那一刻冻结的 Markdown 正文 */
  content: string;
  /** 本次核对明确选择的论文版本，不允许由调用方猜 */
  paperVersionId: string;
  /** 幂等键的稳定来源；重试必须复用同一个值 */
  requestId: string;
  checkStatus: VerificationStatus;
  probeSummary: string;
  /** 已经确认过的同请求笔记 id；用于把账本回放区分成"没有重复创建" */
  knownNoteId?: string;
  /** 明确选择的已有笔记；存在时按该笔记的 revision 追加，而不是新建 */
  targetNote?: TensorNoteTarget | null;
  /**
   * 恢复重试时冻结的精确请求。调用方第一次也用同一构建函数生成；
   * 这里只做逐字段一致性校验后原样发送，绝不按刷新后的列表重拼。
   */
  exactRequest?: SaveNoteInput;
}

export interface TensorNoteDeps {
  saveNote(input: SaveNoteInput): Promise<SaveNoteResult>;
  /** 现有 noteHost 的刷新链路；必须能把新笔记刷进可达列表 */
  refreshNotes(requiredNoteId: string): Promise<void>;
}

export type TensorNoteResult =
  | {
      status: 'saved';
      noteId: string;
      paperVersionId: string;
      /** 新笔记是否已经出现在刷新后的可达列表中 */
      listed: boolean;
      /** true 表示这是同请求的幂等回放，没有产生第二份笔记 */
      replayed: boolean;
      message: string;
    }
  | { status: 'conflict' | 'error'; code: string; message: string };

export const TENSOR_NOTE_TITLE_LIMIT = 300;
export const TENSOR_NOTE_CONTENT_LIMIT = 20000;

export function tensorNoteIdempotencyKey(requestId: string): string {
  // 复用既有 note 幂等键形状（字母开头、允许下划线），不做新的键空间。
  return 'tc_note_' + requestId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
}

export function buildTensorNoteBody(title: string, content: string): VersionedBody {
  return {
    ast_format: 'paperbus_ast_v1',
    ast_revision: 1,
    root: {
      node_type: 'doc',
      children: [
        { node_type: 'heading', level: 2, children: [{ node_type: 'text', text: title }] },
        { node_type: 'paragraph', children: [{ node_type: 'text', text: content }] },
      ],
    },
  } as VersionedBody;
}

function appendTensorNoteBody(existing: VersionedBody, title: string, content: string): VersionedBody {
  if (!existing || existing.ast_format !== 'paperbus_ast_v1' || !existing.root || existing.root.node_type !== 'doc' || !Array.isArray(existing.root.children)) {
    throw Object.assign(new Error('目标笔记正文结构暂不支持安全追加。'), { code: 'TENSOR_NOTE_TARGET_BODY_UNSUPPORTED' });
  }
  const appended = bodyFromPlainText(content, existing.ast_revision);
  return {
    ...existing,
    root: {
      ...existing.root,
      children: [
        ...existing.root.children,
        { node_type: 'heading', level: 2, children: [{ node_type: 'text', text: title }] },
        ...(Array.isArray(appended.root.children) ? appended.root.children : []),
      ],
    },
  } as VersionedBody;
}

export type TensorNoteBuildResult =
  | {
      ok: true;
      request: SaveNoteInput;
      target: TensorNoteTarget | null;
      title: string;
      content: string;
    }
  | { ok: false; code: string; message: string };

/**
 * 第一次发送与恢复重试共用的唯一构建入口。
 * payload 里的 targetNote.body/revision 是点击那一刻的快照，任何列表刷新都不得改写这里的结果。
 */
export function buildTensorNoteSaveRequest(
  payload: TensorNotePayload,
  availablePaperVersionIds: readonly string[],
): TensorNoteBuildResult {
  const title = payload.title.trim();
  const content = payload.content;
  const paperVersionId = payload.paperVersionId;

  if (!paperVersionId) {
    return {
      ok: false,
      code: 'TENSOR_NOTE_PAPER_REQUIRED',
      message: '请先在「论文版本」里选中这条核对所属的论文，再插入笔记；未选择时不会借用第一篇。',
    };
  }
  if (!availablePaperVersionIds.includes(paperVersionId)) {
    return {
      ok: false,
      code: 'TENSOR_NOTE_PAPER_UNKNOWN',
      message: '所选论文已不在当前资料中，请重新选择论文版本后再插入笔记。',
    };
  }
  if (!title) {
    return { ok: false, code: 'TENSOR_NOTE_TITLE_REQUIRED', message: '请先填写核对项名称。' };
  }
  if (title.length > TENSOR_NOTE_TITLE_LIMIT) {
    return { ok: false, code: 'TENSOR_NOTE_TITLE_TOO_LONG', message: '核对项名称过长，请缩短后重试。' };
  }
  if (!content || content.length > TENSOR_NOTE_CONTENT_LIMIT) {
    return {
      ok: false,
      code: 'TENSOR_NOTE_CONTENT_INVALID',
      message: content ? '核对内容过长，请缩短注记后重试。' : '核对内容为空，未创建笔记。',
    };
  }

  const target = payload.targetNote ?? null;
  if (target) {
    if (!target.noteId || !Number.isSafeInteger(target.revision) || target.revision < 1) {
      return { ok: false, code: 'TENSOR_NOTE_TARGET_INVALID', message: '目标笔记身份或修订无效；输入仍保留，请重新选择目标。' };
    }
    if (target.paperVersionId !== paperVersionId) {
      return { ok: false, code: 'TENSOR_NOTE_TARGET_PAPER_MISMATCH', message: '目标笔记载体不属于本次选择的论文版本；未写入，请重新选择。' };
    }
  }

  let body: VersionedBody;
  try {
    body = target ? appendTensorNoteBody(target.body, title, content) : buildTensorNoteBody(title, content);
  } catch (error) {
    return {
      ok: false,
      code: String((error as { code?: string }).code ?? 'TENSOR_NOTE_TARGET_BODY_UNSUPPORTED'),
      message: '目标笔记正文结构无法安全追加；原正文与本次输入均保留。',
    };
  }

  const request: SaveNoteInput = target
    ? {
        noteId: target.noteId,
        title: target.title || title,
        body,
        expectedRevision: target.revision,
        idempotencyKey: tensorNoteIdempotencyKey(payload.requestId),
      }
    : {
        paperVersionId,
        title,
        body,
        expectedRevision: 0,
        idempotencyKey: tensorNoteIdempotencyKey(payload.requestId),
      };
  return { ok: true, request, target, title, content };
}

export interface TensorNoteFrozenSubmission {
  request: SaveNoteInput;
  target: TensorNoteTarget | null;
  paperVersionId: string;
  knownNoteId?: string;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const ak = Object.keys(a as Record<string, unknown>);
    const bk = Object.keys(b as Record<string, unknown>);
    if (ak.length !== bk.length) return false;
    return ak.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(b, key) &&
        deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
    );
  }
  return false;
}

/** 只发送传入的精确 request；调用方负责在恢复重试前用构建函数逐字段核对。 */
export async function submitTensorNoteRequest(
  deps: TensorNoteDeps,
  frozen: TensorNoteFrozenSubmission,
): Promise<TensorNoteResult> {
  const { request, target, paperVersionId } = frozen;
  let receipt: SaveNoteResult;
  try {
    receipt = await deps.saveNote(request);
  } catch (error) {
    return {
      status: 'error',
      code: 'TENSOR_NOTE_ACK_UNCONFIRMED',
      message: `笔记保存回执未确认，输入仍保留，请重试原请求：${String((error as Error)?.message ?? error)}`,
    };
  }

  if (receipt.status === 'conflict') {
    return {
      status: 'conflict',
      code: 'TENSOR_NOTE_CONFLICT',
      message: receipt.message ?? '该重试标识已用于其他内容，未写入新笔记；请检查后重试。',
    };
  }
  if (receipt.status !== 'saved') {
    return {
      status: 'error',
      code: 'TENSOR_NOTE_REJECTED',
      message: receipt.message ?? '笔记未能写入，输入仍保留。',
    };
  }
  const note = receipt.note;
  if (!note?.id) {
    return {
      status: 'error',
      code: 'TENSOR_NOTE_ACK_INCOMPLETE',
      message: '保存回执缺少笔记标识，不能确认已写入；输入仍保留，请重试原请求。',
    };
  }
  if (target && note.id !== target.noteId) {
    return {
      status: 'error',
      code: 'TENSOR_NOTE_TARGET_MISMATCH',
      message: `保存回执的笔记（${note.id}）不是本次指定目标（${target.noteId}）；未计为成功，输入仍保留。`,
    };
  }
  if (note.note_scope !== 'paper' || note.paper_version_id !== paperVersionId) {
    return {
      status: 'error',
      code: 'TENSOR_NOTE_PAPER_MISMATCH',
      message:
        `已写入的笔记（${note.id}）没有绑定到本次选择的论文版本，未计为成功；` +
        '请检查笔记列表后重试或手动修正关联。',
    };
  }

  let listed = true;
  let listMessage = '';
  try {
    await deps.refreshNotes(note.id);
  } catch {
    listed = false;
    listMessage = '；但笔记列表尚未刷新出新笔记，请手动刷新后查看。';
  }

  const replayed = Boolean(frozen.knownNoteId && frozen.knownNoteId === note.id);
  return {
    status: 'saved',
    noteId: note.id,
    paperVersionId,
    listed,
    replayed,
    message: replayed
      ? `这条核对结果已经插入过（笔记 ${note.id}），本次是同请求回放，没有重复创建或重复追加。${listMessage}`
      : target
      ? `已追加到指定笔记 ${note.id}（基于修订 ${target.revision}，论文 ${paperVersionId}）。${listMessage}`
      : `已插入独立笔记 ${note.id}，绑定论文版本 ${paperVersionId}。${listMessage}`,
  };
}

export async function insertTensorNote(
  deps: TensorNoteDeps,
  payload: TensorNotePayload,
  availablePaperVersionIds: readonly string[],
): Promise<TensorNoteResult> {
  const built = buildTensorNoteSaveRequest(payload, availablePaperVersionIds);
  if (!built.ok) return { status: 'error', code: built.code, message: built.message };

  if (payload.exactRequest) {
    // 恢复重试：同一构建函数给出期望值，再与冻结请求逐字段比较；不一致就拒绝发送。
    if (!deepEqual(payload.exactRequest, built.request)) {
      return {
        status: 'error',
        code: 'TENSOR_NOTE_REQUEST_DRIFT',
        message: '恢复稿里的原追加请求与冻结输入不一致；本次未发送，原稿与原请求保留。',
      };
    }
    return submitTensorNoteRequest(deps, {
      request: payload.exactRequest,
      target: built.target,
      paperVersionId: payload.paperVersionId,
      knownNoteId: payload.knownNoteId,
    });
  }

  return submitTensorNoteRequest(deps, {
    request: built.request,
    target: built.target,
    paperVersionId: payload.paperVersionId,
    knownNoteId: payload.knownNoteId,
  });
}

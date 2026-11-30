/**
 * NewNoteCreator —— 新建笔记的宿主适配器（CW07 r2 补齐项）。
 *
 * 为什么需要单独一层（DEF-002）：
 *   CW02 的 `NoteCommitAdapter.SubmitSchema` 要求 `note_id: IdSchema`（非空且合法），
 *   而真实 `WorkspaceService.saveNote` 的新建语义是「`noteId` 为空 + `expectedRevision: 0`」，
 *   成功后由服务返回 `note.id = "n_<uuid>"`。
 *   直接复用适配器会把新建判成 schema 错误，所以新建走本类，
 *   已存在笔记的更新仍走 NoteCommitAdapter（两条路径都只调同一个 saveNote，不新建正文库）。
 *
 * 校验口径与 CW02 适配器保持一致：
 *   - 只有 `saved` 且回执实体是 note、标题/正文与原请求逐字段相同才算成功；
 *   - revision 必须等于 expectedRevision + 1（新建为 1）；
 *   - 新建允许服务分配 id，但必须是合法实体 ID。
 */
import type { SaveNoteInput, SaveNoteResult } from "../../shared/workspace-api";
import type { VersionedBody } from "../../shared/workspace";

export interface ExistingNoteService {
  saveNote(input: SaveNoteInput): Promise<SaveNoteResult>;
}

export interface CreateNoteInput {
  title: string;
  body: VersionedBody;
  idempotencyKey: string;
}

const ENTITY_ID = /^[a-zA-Z][a-zA-Z0-9_-]{0,95}$/;

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export class NewNoteCreator {
  constructor(private readonly service: ExistingNoteService) {}

  async create(input: CreateNoteInput): Promise<SaveNoteResult> {
    if (!ENTITY_ID.test(input.idempotencyKey)) {
      return { status: "error", message: "幂等键不合法；草稿已保留。" };
    }
    if (typeof input.title !== "string" || input.title.length === 0 || input.title.length > 300) {
      return { status: "error", message: "标题不合法；草稿已保留。" };
    }

    let result: SaveNoteResult;
    try {
      result = await this.service.saveNote({
        noteId: "",
        title: input.title,
        body: input.body,
        expectedRevision: 0,
        idempotencyKey: input.idempotencyKey,
      } as SaveNoteInput);
    } catch {
      return { status: "error", message: "新建失败；草稿已保留，可用原幂等键重试。" };
    }

    if (result.status !== "saved" || !result.note) return result;

    const note = result.note as {
      id?: string;
      entity_type?: string;
      title?: string;
      revision?: number;
      body?: unknown;
    };
    if (
      note.entity_type !== "note" ||
      typeof note.id !== "string" ||
      !ENTITY_ID.test(note.id) ||
      note.title !== input.title ||
      note.revision !== 1 ||
      !deepEqual(note.body, input.body)
    ) {
      return {
        status: "error",
        message: "新建回执与请求不匹配；草稿已保留，需核查权威正文。",
      };
    }

    return result;
  }
}

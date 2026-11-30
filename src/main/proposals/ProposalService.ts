/**
 * 外部 Agent 提案：导出最小授权快照 → 导入并预览 → 用户明确接受 → 走统一命令服务写入。
 *
 * 硬边界（与任务书一致）：
 *  - 只认 `proposal.schema.json` 的白名单操作（create_insight / append_note），强制 ai_candidate + unreviewed；
 *  - 导入只做校验与候选保存，**绝不自动执行**；文件传输本身不等于已采用；
 *  - 采用走与人工操作相同的 CommandService（单次 put_entities、CAS、单写入），不给旁路；
 *  - 幂等键绑定完整原请求摘要：同键同请求回放原 commit，同键不同载荷直接拒绝；
 *  - 写后丢回执保留候选用与原请求，再次确认只重发原载荷，不用后改内容配旧键。
 */
import { mkdir, open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { TextDecoder } from 'node:util';

import { VaultStore, type Entity, type Snapshot } from '../store/VaultStore';
import { CommandService } from '../store/CommandService';
import { atomic, checkedPath, digest, encode, immutable, StoreError } from '../store/storage-io';
import { requirePlainParent } from '../exchange/ResearchPackageStore';
import { bodyFromPlainText } from '../../domain/notes/NoteService';
import { assertJson } from '../../shared/workspace';
import {
  ALLOWED_OPS,
  MAX_BODY_CHARS,
  MAX_EVIDENCE,
  MAX_HELD_CANDIDATES,
  MAX_OPERATIONS,
  MAX_PACKAGE_BYTES,
  ProposalAcceptSchema,
  ProposalExportSchema,
  ProposalRejectSchema,
  ProposalTaskSchema,
  type ProposalAcceptResult,
  type ProposalCandidate,
  type ProposalDocument,
  type ProposalExportResult,
  type ProposalFailure,
  type ProposalOperation,
  type ProposalPreviewItemSchema,
  type ProposalPreviewResult,
  type ProposalRejectResult,
  type ProposalStateResult,
  type ProposalTask,
} from '../../shared/proposal-api';
import type { z } from 'zod';
import { proposalContract, type ProposalContract } from './ProposalContract';
import { readProposalJournal, writeProposalJournal } from './ProposalJournal';

type PreviewItem = z.infer<typeof ProposalPreviewItemSchema>;
type EvidenceRef = { id: string; page_index: number; quote: string };

const TASK_DIR_PREFIX = 'PaperBus-提案-';
const FORBIDDEN_KEYS = new Set(['script', 'scripts', 'command', 'commands', 'exec', 'execute', 'shell', 'eval', 'require', 'import']);
const MAX_CANDIDATES_PERSISTED = 12;

/** 稳定序列化：键排序，用于请求摘要（同一份请求任何书写顺序都得到同一摘要）。 */
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return '[' + value.map((item) => canonical(item)).join(',') + ']';
  const record = value as Record<string, unknown>;
  return (
    '{' +
    Object.keys(record)
      .sort()
      .map((key) => JSON.stringify(key) + ':' + canonical(record[key]))
      .join(',') +
    '}'
  );
}

function findForbiddenKey(value: unknown, depth = 0): string | null {
  if (depth > 64 || value === null || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findForbiddenKey(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key.toLowerCase())) return key;
    const hit = findForbiddenKey(child, depth + 1);
    if (hit) return hit;
  }
  return null;
}

const MESSAGES: Record<string, string> = {
  PROPOSAL_PENDING_LIMIT: '已有32份或更多待审候选，请先明确处理现有候选再导入新提案；旧候选和理由未删除。',
  PROPOSAL_SCHEMA: '提案格式不符合既有合同（操作白名单、字段或长度不合规），未采用也未写入。',
  PROPOSAL_SELF_VERIFIED: '提案试图自封已核验；外部 Agent 只能提交 ai_candidate / unreviewed。',
  PROPOSAL_SCRIPT_FIELD: '提案含脚本/命令类字段，按数据拒绝；正文文字本身可以保留。',
  PROPOSAL_UNKNOWN_TASK: '没有对应的已导出任务；请先在软件内导出授权任务快照。',
  PROPOSAL_TASK_REUSE: '同一任务号已导出过不同内容；请换新任务号，不能覆盖已发出的授权范围。',
  PROPOSAL_OUT_OF_SCOPE: '提案引用了授权范围外的论文版本、笔记或实体。',
  PROPOSAL_EVIDENCE_OUT_OF_SCOPE: '提案引用了未授权或属于其它论文版本的证据。',
  PROPOSAL_EVIDENCE_CHANGED: '证据在导出后被修改或失效；候选保留，请重新导出任务再预览。',
  PROPOSAL_NOTE_STALE: '目标笔记在导出后已被修改；候选保留，请重新导出任务再预览。',
  PROPOSAL_NOTE_MISSING: '目标笔记不存在或已归档。',
  PROPOSAL_ENTITY_EXISTS: '提案要新建的实体已存在；不覆盖已有内容。',
  PROPOSAL_DUPLICATE_TARGET: '同一提案里重复操作同一个目标，已拒绝以避免重复追加。',
  PROPOSAL_PACKAGE_LIMIT: '提案文件超过大小上限，未读取为候选。',
  PROPOSAL_PACKAGE_CHANGED: '提案文件在读取过程中被改动，请重新选择文件。',
  PROPOSAL_PACKAGE_FILE: '只能导入绝对路径下的 .json 提案文件。',
  PROPOSAL_PREVIEW_REQUIRED: '候选不存在或已过期；请重新导入预览后再采用。',
  PROPOSAL_DECIDED_REJECTED: '该候选已被明确拒绝，记录不可改写；如需修改请让外部 Agent 重新提交。',
  PROPOSAL_REQUEST_REUSE: '同一幂等键被用于不同载荷，已拒绝；请用新键重新提交。',
  PROPOSAL_STATUS_UNKNOWN: '提案内的论文版本、资产或目标状态与当前库不一致。',
  PROPOSAL_JOURNAL_LIMIT: '提案日志已达上限，未重置记录；请保留项目后再继续。',
  PROPOSAL_RECOVERY_READ_ONLY: '项目处于恢复只读状态，不能采用提案。',
  PROPOSAL_APPLY_FAILED: '采用未确认，候选与原请求已保留；请核对后重试。',
  PROPOSAL_WRITE_CONFLICT: '项目在预览后发生变化，候选保留；请重新预览核对，不会自动更换基准。',
};

function describe(code: string): string {
  return MESSAGES[code] ?? '提案尚未确认，已有内容保持；请核对后再试。';
}

function fail(error: unknown, fallbackCode = 'PROPOSAL_INVALID_INPUT'): ProposalFailure {
  const code = (error as { code?: string }).code ?? fallbackCode;
  const status: ProposalFailure['status'] = code.endsWith('_READ_ONLY') ? 'read_only' : 'error';
  return { status, code, message: describe(code) };
}

/** 预览阶段解析出、采用阶段会按最新库状态重算的执行计划。 */
type Plan =
  | { kind: 'insight'; id: string; title: string; markdown: string; evidence: EvidenceRef[] }
  | { kind: 'note'; id: string; note: Entity; markdown: string; evidence: EvidenceRef[]; baseRevision: number };

export class ProposalService {
  // Each mutation must read the journal after the previous mutation publishes it.
  // Canonical writes alone cannot order candidate imports or opposing decisions.
  // This queue belongs to the one project service in this main process.
  private journalQueue: Promise<void> = Promise.resolve();

  private async inJournalOrder<T>(work: () => Promise<T>): Promise<T> {
    const previous = this.journalQueue;
    let release!: () => void;
    this.journalQueue = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try { return await work(); } finally { release(); }
  }
  private readonly commands: CommandService;

  private constructor(
    private readonly vault: VaultStore,
    private readonly contract: ProposalContract,
    entitySchema: Record<string, unknown>,
  ) {
    this.commands = new CommandService(vault, entitySchema);
  }

  static async open(root: string, entitySchema: Record<string, unknown>, proposalSchema: Record<string, unknown>) {
    return new ProposalService(await VaultStore.open(root), proposalContract(proposalSchema), entitySchema);
  }

  /* ------------------------------------------------------------ 导出授权快照 */

  async exportTask(raw: unknown, parent: string): Promise<ProposalExportResult> {
    return this.inJournalOrder(() => this.exportTaskOne(raw, parent));
  }

  private async exportTaskOne(raw: unknown, parent: string): Promise<ProposalExportResult> {
    try {
      assertJson(raw);
      const request = ProposalExportSchema.parse(raw);
      const plain = await requirePlainParent(parent);
      return await this.vault.withWriter(async () => {
        const state = await this.vault.readSnapshot();
        if (state.recovered) throw new StoreError('PROPOSAL_RECOVERY_READ_ONLY');

        const built = this.buildTask(state, request);
        const journal = await readProposalJournal(this.vault);
        const existing = journal.tasks.find((item) => item.task_id === built.task_id);
        if (existing) {
          // 同任务号只允许语义完全相同的重复导出（created_at 之外），否则视为覆盖授权范围。
          const same = canonical({ ...existing, created_at: '' }) === canonical({ ...built, created_at: '' });
          if (!same) throw new StoreError('PROPOSAL_TASK_REUSE');
        } else {
          journal.tasks = [...journal.tasks, built].slice(-50);
          await writeProposalJournal(this.vault, journal);
        }
        const task = existing ?? built;

        const directory = path.join(plain, TASK_DIR_PREFIX + task.task_id);
        await mkdir(directory, { recursive: true });
        await requirePlainParent(directory);

        const files: { name: string; data: string }[] = [
          { name: 'proposal-task.json', data: encode(task) },
          { name: 'prompt.md', data: this.prompt(task) },
          { name: 'response-format.json', data: encode(this.responseFormat(task)) },
        ];
        const written: { name: string; bytes: number; sha256: string }[] = [];
        let reused = false;
        for (const file of files) {
          const target = path.join(directory, file.name);
          const current = await readFile(target).catch(() => null);
          if (current && current.toString('utf8') === file.data) {
            // 完全一致：幂等复用，不动磁盘。
            reused = true;
          } else if (current) {
            // 同任务号但内容变了：不覆盖已发出的授权包。
            throw new StoreError('PROPOSAL_TASK_REUSE');
          } else {
            await immutable(directory, file.name, file.data);
          }
          written.push({ name: file.name, bytes: Buffer.byteLength(file.data), sha256: digest(file.data) });
        }
        return reused
          ? { status: 'already_exported', directory, task }
          : { status: 'exported', directory, task, files: written };
      });
    } catch (error) {
      return fail(error);
    }
  }

  private buildTask(state: Snapshot, request: { taskId: string; paperVersionIds: string[]; noteIds: string[] }): ProposalTask {
    const versions = request.paperVersionIds.map((id) => {
      const version = state.entities[id];
      if (!version || version.entity_type !== 'paper_version' || version.lifecycle !== 'active') {
        throw new StoreError('PROPOSAL_STATUS_UNKNOWN');
      }
      const asset = state.entities[version.asset_id];
      if (!asset || asset.entity_type !== 'asset' || asset.lifecycle !== 'active' || typeof asset.sha256 !== 'string') {
        throw new StoreError('PROPOSAL_STATUS_UNKNOWN');
      }
      return {
        paper_version_id: version.id,
        asset_sha256: asset.sha256,
        file_name: String(version.original_filename ?? asset.original_filename ?? ''),
        page_count: Number(version.page_count ?? 0),
      };
    });
    const allowed = new Set(versions.map((item) => item.paper_version_id));

    const notes = request.noteIds.map((id) => {
      const note = state.entities[id];
      if (!note || note.entity_type !== 'note' || note.lifecycle !== 'active') throw new StoreError('PROPOSAL_NOTE_MISSING');
      return { note_id: note.id, revision: note.revision, title: String(note.title ?? '') };
    });

    const evidence = Object.values(state.entities)
      .filter(
        (entity) =>
          entity.entity_type === 'evidence' &&
          entity.lifecycle === 'active' &&
          allowed.has(String(entity.anchor?.paper_version_id ?? '')) &&
          String(entity.anchor?.asset_sha256 ?? '') ===
            (versions.find((v) => v.paper_version_id === entity.anchor?.paper_version_id)?.asset_sha256 ?? ''),
      )
      .slice(0, MAX_EVIDENCE)
      .map((entity) => ({
        id: entity.id,
        paper_version_id: String(entity.anchor?.paper_version_id ?? ''),
        revision: entity.revision,
        page_index: Number(entity.anchor?.page_index ?? 0),
        quote: String(entity.anchor?.quote ?? '').slice(0, 2000),
      }));

    return ProposalTaskSchema.parse({
      format: 'paperbus_proposal_task',
      version: 1,
      task_id: request.taskId,
      created_at: new Date().toISOString(),
      base_revision: state.revision,
      allowed_ops: [...ALLOWED_OPS],
      limits: { max_operations: MAX_OPERATIONS, max_body_chars: MAX_BODY_CHARS, max_package_bytes: MAX_PACKAGE_BYTES },
      paper_versions: versions,
      notes,
      evidence,
    });
  }

  private prompt(task: ProposalTask): string {
    const notes = task.notes.map((note) => `  - ${note.note_id}（当前修订 ${note.revision}）：${note.title}`).join('\n');
    const versions = task.paper_versions.map((v) => `  - ${v.paper_version_id} · ${v.file_name} · ${v.page_count} 页`).join('\n');
    return `# PaperBus 外部 Agent 提案任务（只读授权快照）

任务号：${task.task_id}
导出时间：${task.created_at}
基线版本：store revision ${task.base_revision}

## 允许的论文版本
${versions}

## 允许追加的目标笔记
${notes || '  （本次未授权任何笔记，只能新建 insight）'}

## 允许的证据 ID（只能用这些，不能编造）
${task.evidence.map((e) => `  - ${e.id}（第 ${e.page_index + 1} 页）：${e.quote.slice(0, 60)}`).join('\n') || '  （本次没有可用证据）'}

## 允许的操作（白名单，超出即拒）
1. create_insight：新建一条 insight（id 自取、body_markdown 纯文本、source_kind=ai_candidate、verification=unreviewed、evidence_ids 取自上表）
2. append_note：向上面某个笔记**追加**一段（note_id 必须在上表、base_revision 必须等于该笔记当前修订）

## 输出要求
- 只输出一个 JSON（格式见同目录 response-format.json），不要输出命令、脚本或“已核验”声明；
- 最多 ${task.limits.max_operations} 个操作，单条正文最多 ${task.limits.max_body_chars} 字，整个包不超过 ${task.limits.max_package_bytes} 字节；
- 正文里的 HTML/代码只会当普通文字保存，不会执行；
- 提交只代表“候选”，是否采用由用户在 PaperBus 里逐项预览后明确决定。
`;
  }

  private responseFormat(task: ProposalTask) {
    const note = task.notes[0];
    const evidence = task.evidence.slice(0, 2).map((item) => item.id);
    return {
      schema_version: '1.0',
      task_id: task.task_id,
      idempotency_key: `${task.task_id}_request_1`,
      base_revision: task.base_revision,
      scope: {
        paper_version_ids: [task.paper_versions[0]?.paper_version_id ?? 'pv_example'],
        target_note_ids: note ? [note.note_id] : [],
      },
      operations: [
        {
          op: 'create_insight',
          entity_id: 'insight_example_1',
          body_markdown: '示例：一句话候选结论，需人工核验。',
          source_kind: 'ai_candidate',
          verification: 'unreviewed',
          evidence_ids: evidence,
        },
        ...(note
          ? [
              {
                op: 'append_note',
                note_id: note.note_id,
                base_revision: note.revision,
                body_markdown: '示例：追加到该笔记的候选段落。',
                source_kind: 'ai_candidate',
                verification: 'unreviewed',
                evidence_ids: evidence,
              },
            ]
          : []),
      ],
    };
  }

  /* ------------------------------------------------------------ 导入与预览 */

  async previewFile(file: unknown): Promise<ProposalPreviewResult> {
    return this.inJournalOrder(() => this.previewFileOne(file));
  }

  private async previewFileOne(file: unknown): Promise<ProposalPreviewResult> {
    try {
      if (typeof file !== 'string' || !path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.json') {
        throw new StoreError('PROPOSAL_PACKAGE_FILE');
      }
      const handle = await open(file, 'r');
      let bytes: Buffer;
      try {
        const before = await handle.stat();
        if (!before.isFile() || before.size < 2 || before.size > MAX_PACKAGE_BYTES) throw new StoreError('PROPOSAL_PACKAGE_LIMIT');
        bytes = await handle.readFile();
        const after = await handle.stat();
        if (bytes.length > MAX_PACKAGE_BYTES || before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
          throw new StoreError('PROPOSAL_PACKAGE_CHANGED');
        }
      } finally {
        await handle.close();
      }

      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      const parsed: unknown = JSON.parse(text);
      assertJson(parsed);

      const document = this.inspectStructure(parsed);
      const requestSha256 = digest(bytes);
      const journal = await readProposalJournal(this.vault);
      const task = journal.tasks.find((item) => item.task_id === document.task_id);
      if (!task) throw new StoreError('PROPOSAL_UNKNOWN_TASK');

      const previous = journal.applications.find((item) => item.idempotency_key === document.idempotency_key);
      if (previous) {
        if (previous.request_sha256 !== requestSha256) throw new StoreError('PROPOSAL_REQUEST_REUSE');
        return {
          status: 'already_applied',
          candidateId: previous.candidate_id,
          affected_entity_ids: previous.affected_entity_ids,
          commitId: previous.commit_id,
        };
      }

      const held=journal.candidates.find(item=>item.idempotency_key===document.idempotency_key);
      if(held){
        if(held.request_sha256!==requestSha256)throw new StoreError('PROPOSAL_REQUEST_REUSE');
        if(held.status==='pending')return{status:'preview',candidate:structuredClone(held)};
      }
      if(journal.candidates.filter(item=>item.status==='pending').length>=MAX_HELD_CANDIDATES)throw new StoreError('PROPOSAL_PENDING_LIMIT');
      const state = await this.vault.readSnapshot();
      const { items, warnings } = this.inspectBusiness(document, task, state);

      const candidate: ProposalCandidate = {
        candidate_id: 'prc_' + randomUUID().replaceAll('-', ''),
        task_id: task.task_id,
        idempotency_key: document.idempotency_key,
        request_sha256: requestSha256,
        store_revision: state.revision,
        base_revision: state.revision,
        created_at: new Date().toISOString(),
        status: 'pending',
        document,
        items,
        warnings,
        decision: null,
      };

      const pending = journal.candidates.filter((item) => item.status === 'pending');
      const kept = journal.candidates.filter((item) => item.status !== 'pending').slice(-MAX_CANDIDATES_PERSISTED);
      journal.candidates = [...kept, ...pending, candidate];
      await writeProposalJournal(this.vault, journal);
      return { status: 'preview', candidate };
    } catch (error) {
      return fail(error);
    }
  }

  /** 结构层：白名单/自封/脚本字段先给具体原因，再交给既有 JSON Schema 判定。 */
  private inspectStructure(value: unknown): ProposalDocument {
    const raw = value as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new StoreError('PROPOSAL_SCHEMA');
    const operations = Array.isArray(raw.operations) ? (raw.operations as Record<string, unknown>[]) : [];
    for (const operation of operations) {
      if (!operation || typeof operation !== 'object') throw new StoreError('PROPOSAL_SCHEMA');
      if (operation.verification !== 'unreviewed') throw new StoreError('PROPOSAL_SELF_VERIFIED');
      if (typeof operation.op !== 'string' || !(ALLOWED_OPS as readonly string[]).includes(operation.op)) {
        throw new StoreError('PROPOSAL_SCHEMA');
      }
    }
    const forbidden = findForbiddenKey(raw);
    if (forbidden) throw new StoreError('PROPOSAL_SCRIPT_FIELD');
    if (!this.contract.validate(raw)) throw new StoreError('PROPOSAL_SCHEMA');
    return raw as unknown as ProposalDocument;
  }

  /** 业务层：范围、身份、证据、笔记基准，逐项给可读原因。 */
  private inspectBusiness(
    document: ProposalDocument,
    task: ProposalTask,
    state: Snapshot,
  ): { items: PreviewItem[]; warnings: string[]; plan: Plan[] } {
    const versions = new Map(task.paper_versions.map((item) => [item.paper_version_id, item]));
    const notes = new Map(task.notes.map((item) => [item.note_id, item]));
    const evidence = new Map(task.evidence.map((item) => [item.id, item]));

    for (const id of document.scope.paper_version_ids) if (!versions.has(id)) throw new StoreError('PROPOSAL_OUT_OF_SCOPE');
    for (const id of document.scope.target_note_ids) if (!notes.has(id)) throw new StoreError('PROPOSAL_OUT_OF_SCOPE');
    if (document.operations.length > MAX_OPERATIONS) throw new StoreError('PROPOSAL_SCHEMA');

    const seen = new Set<string>();
    const items: PreviewItem[] = [];
    const warnings: string[] = [];
    const plan: Plan[] = [];

    document.operations.forEach((operation: ProposalOperation, index) => {
      const refs = this.resolveEvidence(operation, document, task, state, evidence);
      if (operation.op === 'create_insight') {
        const id = String(operation.entity_id ?? '');
        if (seen.has(id)) throw new StoreError('PROPOSAL_DUPLICATE_TARGET');
        seen.add(id);
        if (state.entities[id] && state.entities[id].lifecycle === 'active') throw new StoreError('PROPOSAL_ENTITY_EXISTS');
        const title = firstLine(operation.body_markdown).slice(0, 120) || `${task.task_id} 候选`;
        items.push({
          index,
          op: 'create_insight',
          target: id,
          action: 'create',
          body_chars: operation.body_markdown.length,
          added_chars: operation.body_markdown.length,
          result_chars: operation.body_markdown.length,
          evidence: refs.map((item) => ({ id: item.id, page_index: item.page_index, quote: item.quote })),
        });
        plan.push({ kind: 'insight', id, title, markdown: operation.body_markdown, evidence: refs });
        return;
      }

      const noteId = String(operation.note_id ?? '');
      if (seen.has(noteId)) throw new StoreError('PROPOSAL_DUPLICATE_TARGET');
      seen.add(noteId);
      const known = notes.get(noteId);
      if (!known) throw new StoreError('PROPOSAL_OUT_OF_SCOPE');
      if (!document.scope.target_note_ids.includes(noteId)) throw new StoreError('PROPOSAL_OUT_OF_SCOPE');
      const note = state.entities[noteId];
      if (!note || note.entity_type !== 'note' || note.lifecycle !== 'active') throw new StoreError('PROPOSAL_NOTE_MISSING');
      const current = note.revision;
      if (Number(operation.base_revision) !== current) {
        // 陈旧基准：预览就明确拒绝，避免用户以为“追加成功”其实落在旧版本上。
        throw new StoreError('PROPOSAL_NOTE_STALE');
      }
      const existingChars = plainTextOf(note.body).length;
      const addedChars = operation.body_markdown.length;
      if (addedChars > MAX_BODY_CHARS) throw new StoreError('PROPOSAL_SCHEMA');
      if (note.revision !== known.revision) warnings.push(`笔记 ${noteId} 在导出后已变化（${known.revision} → ${note.revision}）。`);
      items.push({
        index,
        op: 'append_note',
        target: noteId,
        action: 'append',
        body_chars: existingChars,
        added_chars: addedChars,
        result_chars: existingChars + addedChars,
        evidence: refs.map((item) => ({ id: item.id, page_index: item.page_index, quote: item.quote })),
      });
      plan.push({ kind: 'note', id: noteId, note, markdown: operation.body_markdown, evidence: refs, baseRevision: current });
    });

    return { items, warnings, plan };
  }

  private resolveEvidence(
    operation: ProposalOperation,
    document: ProposalDocument,
    task: ProposalTask,
    state: Snapshot,
    allowed: Map<string, { id: string; paper_version_id: string; revision: number; page_index: number; quote: string }>,
  ): EvidenceRef[] {
    if (!operation.evidence_ids?.length) throw new StoreError('PROPOSAL_SCHEMA');
    return operation.evidence_ids.map((id) => {
      const declared = allowed.get(id);
      if (!declared) throw new StoreError('PROPOSAL_EVIDENCE_OUT_OF_SCOPE');
      if (!document.scope.paper_version_ids.includes(declared.paper_version_id)) {
        throw new StoreError('PROPOSAL_EVIDENCE_OUT_OF_SCOPE');
      }
      const entity = state.entities[id];
      if (
        !entity ||
        entity.entity_type !== 'evidence' ||
        entity.lifecycle !== 'active' ||
        entity.revision !== declared.revision ||
        String(entity.anchor?.paper_version_id ?? '') !== declared.paper_version_id
      ) {
        throw new StoreError('PROPOSAL_EVIDENCE_CHANGED');
      }
      const version = task.paper_versions.find((item) => item.paper_version_id === declared.paper_version_id);
      if (!version || String(entity.anchor?.asset_sha256 ?? '') !== version.asset_sha256) {
        throw new StoreError('PROPOSAL_EVIDENCE_OUT_OF_SCOPE');
      }
      return { id, page_index: Number(entity.anchor?.page_index ?? 0), quote: String(entity.anchor?.quote ?? '').slice(0, 2000) };
    });
  }

  /* ------------------------------------------------------------ 采用 */

  async accept(raw: unknown): Promise<ProposalAcceptResult> {
    return this.inJournalOrder(() => this.acceptOne(raw));
  }

  private async acceptOne(raw: unknown): Promise<ProposalAcceptResult> {
    try {
      assertJson(raw);
      const request = ProposalAcceptSchema.parse(raw);
      const journal = await readProposalJournal(this.vault);
      const candidate = journal.candidates.find((item) => item.candidate_id === request.candidateId);
      if (!candidate) throw new StoreError('PROPOSAL_PREVIEW_REQUIRED');
      if (candidate.status === 'rejected') throw new StoreError('PROPOSAL_DECIDED_REJECTED');
      if (candidate.status === 'accepted') {
        return {
          status: 'already_applied',
          candidateId: candidate.candidate_id,
          affected_entity_ids: candidate.decision?.affected_entity_ids ?? [],
          commitId: null,
        };
      }
      if (!candidate.document) throw new StoreError('PROPOSAL_PREVIEW_REQUIRED');

      const state = await this.vault.readSnapshot();
      if (state.recovered) throw new StoreError('PROPOSAL_RECOVERY_READ_ONLY');

      // 先看命令账本：写后丢回执时 revision 已经前进，但这一笔其实已经落盘。
      const applyKeyEarly = 'proposal_apply_' + digest(candidate.idempotency_key + '|' + candidate.request_sha256);
      const ledgerEntry = state.commit.ledger[applyKeyEarly];
      if (ledgerEntry?.receipt?.status === 'applied') {
        const at = new Date().toISOString();
        const affected = [...ledgerEntry.receipt.affected_entity_ids];
        candidate.status = 'accepted';
        candidate.decision = {
          decision_id: 'prd_' + randomUUID().replaceAll('-', ''),
          action: 'accepted',
          at,
          reason: '写后回执丢失，按命令账本确认已应用',
          idempotency_key: applyKeyEarly,
          affected_entity_ids: affected,
        };
        candidate.document = null;
        journal.applications = [
          ...journal.applications,
          {
            idempotency_key: candidate.idempotency_key,
            request_sha256: candidate.request_sha256,
            candidate_id: candidate.candidate_id,
            at,
            affected_entity_ids: affected,
            commit_id: ledgerEntry.receipt.commit_id ?? null,
          },
        ].slice(-200);
        await writeProposalJournal(this.vault, journal);
        return {
          status: 'already_applied',
          candidateId: candidate.candidate_id,
          affected_entity_ids: affected,
          commitId: ledgerEntry.receipt.commit_id ?? null,
        };
      }

      if (state.revision !== request.expectedRevision) {
        return {
          status: 'conflict',
          code: 'STALE_REVISION',
          message: describe('PROPOSAL_WRITE_CONFLICT'),
          candidateId: candidate.candidate_id,
        };
      }

      const applied = journal.applications.find((item) => item.idempotency_key === candidate.idempotency_key);
      if (applied) {
        if (applied.request_sha256 !== candidate.request_sha256) throw new StoreError('PROPOSAL_REQUEST_REUSE');
        return {
          status: 'already_applied',
          candidateId: applied.candidate_id,
          affected_entity_ids: applied.affected_entity_ids,
          commitId: applied.commit_id,
        };
      }

      const task = journal.tasks.find((item) => item.task_id === candidate.task_id);
      if (!task) throw new StoreError('PROPOSAL_UNKNOWN_TASK');
      const document = candidate.document as unknown as ProposalDocument;
      const { plan } = this.inspectBusiness(document, task, state);
      const entities = this.buildEntities(plan, state);
      const applyKey = 'proposal_apply_' + digest(`${document.idempotency_key}|${candidate.request_sha256}`);

      const receipt = await this.commands.execute({
        type: 'put_entities',
        origin: 'local_user',
        base_revision: request.expectedRevision,
        idempotency_key: applyKey,
        entities,
      });

      if (receipt.status === 'applied') {
        const at = new Date().toISOString();
        candidate.status = 'accepted';
        candidate.decision = {
          decision_id: 'prd_' + randomUUID().replaceAll('-', ''),
          action: 'accepted',
          at,
          reason: null,
          idempotency_key: applyKey,
          affected_entity_ids: [...receipt.affected_entity_ids],
        };
        // 决定落库后不再保留候选原文，日志只留可审计摘要。
        candidate.document = null;
        journal.applications = [
          ...journal.applications,
          {
            idempotency_key: document.idempotency_key,
            request_sha256: candidate.request_sha256,
            candidate_id: candidate.candidate_id,
            at,
            affected_entity_ids: [...receipt.affected_entity_ids],
            commit_id: receipt.commit_id ?? null,
          },
        ].slice(-200);
        await writeProposalJournal(this.vault, journal);
        return {
          status: 'accepted',
          candidateId: candidate.candidate_id,
          affected_entity_ids: [...receipt.affected_entity_ids],
          commitId: receipt.commit_id ?? null,
        };
      }

      if (receipt.status === 'conflict') {
        return {
          status: 'conflict',
          code: receipt.error_code ?? 'STALE_REVISION',
          message: describe('PROPOSAL_WRITE_CONFLICT'),
          candidateId: candidate.candidate_id,
        };
      }

      throw new StoreError(receipt.error_code ?? 'PROPOSAL_APPLY_FAILED');
    } catch (error) {
      // 写后丢回执/磁盘异常没有 code：明确标成“结果未确认”，不要伪装成参数错误。
      return fail(error, 'PROPOSAL_APPLY_FAILED') as ProposalAcceptResult;
    }
  }

  private buildEntities(plan: Plan[], state: Snapshot): Entity[] {
    const at = new Date().toISOString();
    const entities: Entity[] = [];
    for (const item of plan) {
      if (item.kind === 'insight') {
        entities.push({
          schema_version: '1.0',
          entity_type: 'insight',
          id: item.id,
          revision: 1,
          created_at: at,
          updated_at: at,
          lifecycle: 'active',
          title: item.title,
          body: withEvidence(bodyFromPlainText(item.markdown, 1) as unknown as Record<string, unknown>, item.evidence),
          evidence_ids: item.evidence.map((ref) => ref.id),
          source_kind: 'ai_candidate',
          verification: 'unreviewed',
        } as Entity);
        continue;
      }
      const existing = state.entities[item.id] ?? item.note;
      const body = withEvidence(appendBody(existing.body as unknown as Record<string, unknown>, item.markdown), item.evidence, true);
      entities.push({
        ...existing,
        revision: existing.revision + 1,
        updated_at: at,
        body,
      } as Entity);
    }
    if (new Set(entities.map((entity) => entity.id)).size !== entities.length) {
      throw new StoreError('PROPOSAL_DUPLICATE_TARGET');
    }
    return entities;
  }

  /* ------------------------------------------------------------ 拒绝与状态 */

  async reject(raw: unknown): Promise<ProposalRejectResult> {
    return this.inJournalOrder(() => this.rejectOne(raw));
  }

  private async rejectOne(raw: unknown): Promise<ProposalRejectResult> {
    try {
      assertJson(raw);
      const request = ProposalRejectSchema.parse(raw);
      const journal = await readProposalJournal(this.vault);
      const candidate = journal.candidates.find((item) => item.candidate_id === request.candidateId);
      if (!candidate) throw new StoreError('PROPOSAL_PREVIEW_REQUIRED');
      if (candidate.status !== 'pending') {
        return { status: 'already_decided', candidateId: candidate.candidate_id, action: candidate.status };
      }
      candidate.status = 'rejected';
      candidate.decision = {
        decision_id: 'prd_' + randomUUID().replaceAll('-', ''),
        action: 'rejected',
        at: new Date().toISOString(),
        reason: request.reason,
        idempotency_key: null,
        affected_entity_ids: null,
      };
      candidate.document = null;
      await writeProposalJournal(this.vault, journal);
      return { status: 'rejected', candidateId: candidate.candidate_id };
    } catch (error) {
      return fail(error) as ProposalRejectResult;
    }
  }

  async state(): Promise<ProposalStateResult> {
    try {
      const journal = await readProposalJournal(this.vault);
      return {
        status: 'ready',
        state: {
          tasks: journal.tasks.slice(-20),
          candidates: journal.candidates.filter(item=>item.status!=='pending').slice(-MAX_CANDIDATES_PERSISTED).concat(journal.candidates.filter(item=>item.status==='pending')),
          applications: journal.applications.slice(-50),
        },
      };
    } catch (error) {
      return fail(error) as ProposalStateResult;
    }
  }
}

/* ---------------------------------------------------------------- 正文工具 */

function firstLine(markdown: string): string {
  return String(markdown ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0) ?? '';
}

function plainTextOf(body: unknown): string {
  const root = (body as { root?: { children?: unknown[] } })?.root;
  const children = Array.isArray(root?.children) ? root!.children! : [];
  const out: string[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const record = node as { text?: unknown; children?: unknown };
    if (typeof record.text === 'string') out.push(record.text);
    if (Array.isArray(record.children)) for (const child of record.children) walk(child);
  };
  for (const child of children) walk(child);
  return out.join('');
}

/** 追加正文：保留原有段落，只把新段落接在后面，并递增 ast_revision。 */
function appendBody(body: unknown, markdown: string): Record<string, unknown> {
  const base = JSON.parse(JSON.stringify(body ?? {})) as Record<string, any>;
  const addition = bodyFromPlainText(markdown, 1) as unknown as { root?: { children?: any[] } };
  const children: any[] = Array.isArray(base.root?.children) ? base.root.children : [];
  const added: any[] = Array.isArray(addition.root?.children) ? addition.root.children : [];
  return {
    ast_format: typeof base.ast_format === 'string' ? base.ast_format : 'paperbus_ast_v1',
    ast_revision: Number(base.ast_revision ?? 0) + 1,
    root: { node_type: 'doc', children: [...children, ...added] },
  };
}

/** 给正文补上证据引用段落（与阅读候选同构），让每段结论都能回到原文。 */
function withEvidence(body: Record<string, unknown>, evidence: EvidenceRef[], appendOnly = false): Record<string, unknown> {
  const root = body.root as { node_type?: string; children?: unknown[] } | undefined;
  const children = Array.isArray(root?.children) ? root!.children! : [];
  const nodes = evidence.map((ref) => ({
    node_type: 'paragraph',
    children: [{ node_type: 'evidence_ref', evidence_id: ref.id, text: `第 ${ref.page_index + 1} 页 · ${ref.quote.slice(0, 60)}` }],
  }));
  return {
    ast_format: body.ast_format ?? 'paperbus_ast_v1',
    ast_revision: body.ast_revision ?? 1,
    root: { node_type: 'doc', children: appendOnly ? [...children, ...nodes] : [...children, ...nodes] },
  };
}

/** 只为类型完整：atomic 在本模块用于日志写盘，保留导出一致性。 */
export const __internals = { atomic, checkedPath, encode };

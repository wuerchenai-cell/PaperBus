/** 轨道 Z：公式张量 Shape 与候选代码核对主进程服务。
 * 全部写入走 CommandService（base_revision CAS + 幂等键 + 实体 schema 门禁），
 * 严格只读保护，不使用 eval / new Function；支持多实例、独立草稿与可追溯注记。 */
import type {
  TensorCheckRecord,
  TensorCheckSnapshot,
  TensorCheckListResult,
  TensorCheckWriteResult,
  TensorCheckFailure,
  SaveTensorCheckRequest
} from '../../shared/tensor-check-api';
import { SaveTensorCheckSchema } from '../../shared/tensor-check-api';
import { assertJson } from '../../shared/workspace';
import { VaultStore, type Entity, type Snapshot } from '../store/VaultStore';
import { CommandService } from '../store/CommandService';
import { entityValidator } from '../store/EntityValidator';
import { digest, encode, StoreError } from '../store/storage-io';

export class TensorCheckService {
  private readonly commands: CommandService;
  private readonly valid: (v: unknown) => boolean;

  private constructor(
    private readonly vault: VaultStore,
    schema: Record<string, unknown>
  ) {
    this.commands = new CommandService(vault, schema);
    this.valid = entityValidator(schema);
  }

  static async open(root: string, schema: Record<string, unknown>): Promise<TensorCheckService> {
    return new TensorCheckService(await VaultStore.open(root), schema);
  }

  private checked(state: Snapshot): Snapshot {
    if (state.recovered) throw new StoreError('TENSOR_CHECK_READ_ONLY');
    for (const e of Object.values(state.entities)) {
      if (e.entity_type === 'tensor_check') {
        if (!this.valid(e)) throw new StoreError('TENSOR_CHECK_READ_ONLY');
      }
    }
    return state;
  }

  private target(state: Snapshot, id: string, kind: string): Entity {
    const e = state.entities[id];
    if (!e || e.entity_type !== kind || e.lifecycle !== 'active' || !this.valid(e)) {
      throw new StoreError('TENSOR_MISSING_TARGET');
    }
    return e;
  }

  private toDto(e: Entity): TensorCheckRecord {
    return {
      id: e.id,
      revision: e.revision,
      paperVersionId: e.paper_version_id,
      paperId: e.paper_id,
      name: e.name,
      formulaLatex: e.formula_latex,
      sourceAnchor: e.source_anchor,
      templateKind: e.template_kind,
      parameters: e.parameters ?? {},
      derivedShape: e.derived_shape ?? '',
      candidateCode: e.candidate_code ?? '',
      executionStatus: e.execution_status ?? 'unrun_candidate',
      verificationNote: e.verification_note ?? '',
      note: e.note ?? '',
      createdAt: e.created_at,
      updatedAt: e.updated_at
    };
  }

  private failure(error: unknown): TensorCheckFailure {
    const code = (error as { code?: string }).code ?? 'TENSOR_CHECK_INVALID_INPUT';
    const readonly = code.endsWith('_READ_ONLY');
    return {
      status: readonly ? 'read_only' : 'error',
      code,
      message: readonly
        ? '当前库处于恢复审阅或包含未知张量核对记录，只读展示，原内容保持。'
        : '张量核对记录尚未确认保存，请核对输入参数、公式与来源锚点后保留原输入重试。'
    };
  }

  async list(): Promise<TensorCheckListResult> {
    try {
      const s = this.checked(await this.vault.readSnapshot());
      const snapshot: TensorCheckSnapshot = {
        storeRevision: s.revision,
        checks: []
      };
      for (const e of Object.values(s.entities)) {
        if (e.lifecycle !== 'active') continue;
        if (e.entity_type === 'tensor_check') {
          snapshot.checks.push(this.toDto(e));
        }
      }
      return { status: 'ready', snapshot };
    } catch (e) {
      return this.failure(e);
    }
  }

  private async commit(
    id: string,
    build: (state: Snapshot, prior: Entity | undefined) => Entity,
    raw: unknown
  ): Promise<TensorCheckWriteResult> {
    try {
      assertJson(raw);
      if (Buffer.byteLength(encode(raw)) > 256 * 1024) {
        throw new StoreError('TENSOR_SIZE_LIMIT');
      }
      const reqId = (raw as { requestId: string }).requestId;
      const prefix = 'tc_' + digest(encode(reqId)).slice(0, 24) + '_';
      const operation = prefix + digest(encode({ kind: 'tensor_check', raw })).slice(0, 32);

      for (let attempt = 0; attempt < 4; attempt++) {
        const state = this.checked(await this.vault.readSnapshot());
        const prior = state.entities[id];
        const known = state.commit.ledger[operation];
        if (known?.receipt.status === 'applied' && known.receipt.affected_entity_ids.includes(id)) {
          if (!prior || prior.entity_type !== 'tensor_check' || prior.lifecycle !== 'active') {
            throw new StoreError('TENSOR_REPLAY_TARGET_READ_ONLY');
          }
          return { status: 'already_applied', record: this.toDto(prior), storeRevision: state.revision };
        }
        if (Object.keys(state.commit.ledger).some((k) => k.startsWith(prefix))) {
          throw new StoreError('TENSOR_REQUEST_REUSE');
        }
        if (prior && (prior.entity_type !== 'tensor_check' || prior.lifecycle !== 'active')) {
          throw new StoreError('TENSOR_TARGET_READ_ONLY');
        }
        const expected = (raw as { expectedRevision: number }).expectedRevision;
        if (prior?.revision !== expected && !(prior === undefined && expected === 0)) {
          return {
            status: 'conflict',
            current: prior ? this.toDto(prior) : null,
            message: '其他窗口已更新这条张量核对记录；您的输入保留，请核对后明确合并。'
          };
        }
        const entity = build(state, prior);
        const receipt = await this.commands.execute({
          type: 'put_entities',
          origin: 'local_user',
          base_revision: state.revision,
          idempotency_key: operation,
          entities: [entity]
        });
        if (receipt.status === 'applied') {
          return { status: 'saved', record: this.toDto(entity), storeRevision: state.revision + 1 };
        }
        if (receipt.error_code === 'STALE_REVISION' || receipt.error_code === 'IDEMPOTENCY_REUSE') {
          continue;
        }
        return {
          status: 'error',
          code: receipt.error_code ?? 'TENSOR_WRITE_FAILED',
          message: '张量核对写入回执未确认，请保留原输入并以原请求重试。'
        };
      }
      throw new StoreError('TENSOR_BUSY');
    } catch (e) {
      return this.failure(e);
    }
  }

  async saveCheck(raw: unknown): Promise<TensorCheckWriteResult> {
    try {
      const r = SaveTensorCheckSchema.parse(raw) as SaveTensorCheckRequest;
      const id =
        r.checkId ??
        'tc_' + digest(encode([r.paperVersionId, r.fields.name, r.fields.formulaLatex])).slice(0, 32);
      const timestamp = new Date().toISOString();

      return this.commit(
        id,
        (state, prior) => {
          const version = this.target(state, r.paperVersionId, 'paper_version');
          const paper = this.target(state, version.paper_id, 'paper');
          const asset = this.target(state, version.asset_id, 'asset');
          const anchor = r.fields.sourceAnchor;
          if (anchor.paper_version_id !== r.paperVersionId) {
            throw new StoreError('TENSOR_ANCHOR_VERSION_MISMATCH');
          }
          if (anchor.asset_sha256 !== asset.sha256) {
            throw new StoreError('TENSOR_ANCHOR_ASSET_MISMATCH');
          }
          if (!Number.isSafeInteger(version.page_count) || anchor.page_index >= version.page_count) {
            throw new StoreError('TENSOR_ANCHOR_PAGE_OUT_OF_RANGE');
          }
          if (prior && (prior.paper_version_id !== r.paperVersionId || prior.paper_id !== paper.id)) {
            throw new StoreError('TENSOR_SCOPE_IMMUTABLE');
          }
          return {
            ...(prior ?? {
              schema_version: '1.0',
              entity_type: 'tensor_check',
              id,
              created_at: timestamp,
              lifecycle: 'active'
            }),
            name: r.fields.name,
            formula_latex: r.fields.formulaLatex,
            source_anchor: structuredClone(anchor),
            template_kind: r.fields.templateKind,
            parameters: structuredClone(r.fields.parameters),
            derived_shape: r.fields.derivedShape,
            candidate_code: r.fields.candidateCode,
            execution_status: r.fields.executionStatus,
            verification_note: r.fields.verificationNote,
            note: r.fields.note,
            paper_version_id: version.id,
            paper_id: paper.id,
            revision: r.expectedRevision + 1,
            updated_at: timestamp
          };
        },
        raw
      );
    } catch (e) {
      return this.failure(e);
    }
  }
}

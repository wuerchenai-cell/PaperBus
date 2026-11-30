/**
 * ComparisonMatrixService —— 目标内结构化文献比较的规范存储。
 *
 * 边界：
 *   - 只经 VaultStore / CommandService 写 canonical `comparison_matrix` 实体；
 *   - 同 (dossierId, goalId) 一份矩阵，id 由上下文确定性派生；
 *   - 矩阵内容是**用户记录**（verification = user_recorded_unverified），
 *     不自动换算单位、不生成数值、不排序冠军、不标 source_checked。
 *
 * 校验顺序：请求形状 → 文本与结构 → 上下文（dossier/goal/关系）→ 行（membership/版本/论文）
 *          → 证据（存在/active/同版本/资产 SHA）→ 成对可比性（不自比/唯一/理由/证据范围）
 * 任何一步失败都在提交前返回，不推进 HEAD。
 */
import { z } from 'zod';
import { assertJson } from '../../shared/workspace';
import type {
  ComparabilityAssessment,
  ComparisonCell,
  ComparisonDimension,
  ComparisonRow,
  ResearchComparisonRecord,
  ResearchComparisonReadResult,
  SaveResearchComparisonRequest,
} from '../../shared/research-comparison-api';
import type { ResearchGoalSelection, ResearchWriteResult } from '../../shared/research-goal-api';
import { VaultStore, type Entity, type Snapshot } from '../store/VaultStore';
import { CommandService } from '../store/CommandService';
import { entityValidator } from '../store/EntityValidator';
import { digest, encode, StoreError } from '../store/storage-io';

const ENTITY_TYPE = 'comparison_matrix';
const SCHEMA_VERSION = '1.0';
const IdPattern = /^[a-zA-Z][a-zA-Z0-9_-]{0,95}$/;
const DimensionIdPattern = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
/** NUL 与除 \t \n \r 之外的控制字符：用户文本不接受。 */
const ControlPattern = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const MAX_ASSESSMENTS = 4950;

const Id = z.string().regex(IdPattern);
const Unit = z.string().max(100).nullable();
const DimensionSchema = z
  .object({
    id: z.string().regex(DimensionIdPattern),
    label: z.string().min(1).max(200),
    kind: z.enum(['question', 'method', 'condition', 'metric', 'other']),
    unit: Unit,
  })
  .strict();
const CellSchema = z
  .object({
    dimensionId: z.string().regex(DimensionIdPattern),
    value: z.string().max(10000),
    unit: Unit,
    evidenceIds: z.array(Id).max(100),
  })
  .strict();
const RowSchema = z
  .object({
    membershipId: Id,
    paperVersionId: Id,
    cells: z.array(CellSchema).max(50),
  })
  .strict();
const AssessmentSchema = z
  .object({
    leftMembershipId: Id,
    rightMembershipId: Id,
    status: z.enum(['uncertain', 'comparable', 'not_comparable']),
    reason: z.string().max(4000),
    evidenceIds: z.array(Id).max(100),
  })
  .strict();
const FieldsSchema = z
  .object({
    title: z.string().min(1).max(300),
    dimensions: z.array(DimensionSchema).max(50),
    rows: z.array(RowSchema).max(100),
    assessments: z.array(AssessmentSchema).max(MAX_ASSESSMENTS),
  })
  .strict();
const SelectionSchema = z.object({ dossierId: Id, goalId: Id }).strict();
const SaveSchema = SelectionSchema.extend({
  expectedRevision: z.number().int().min(0),
  requestId: Id,
  fields: FieldsSchema,
}).strict();

type FailureStatus = 'error' | 'read_only';
interface Failure {
  status: FailureStatus;
  code: string;
  message: string;
}

const fail = (status: FailureStatus, code: string, message: string): Failure => ({ status, code, message });

/** 用户可见的失败文案：都说明「本地稿仍保留」。 */
const MESSAGES: Record<string, string> = {
  INVALID_REQUEST: '比较请求格式无效；本地输入仍保留，请检查后重试。',
  RECOVERY_REVIEW_REQUIRED: '项目已从上一提交恢复，比较矩阵暂为只读；请先检查恢复状态，本地输入仍保留。',
  DOSSIER_MISSING: '专题不存在或已归档；比较矩阵未写入，本地输入仍保留。',
  GOAL_MISSING: '研究目标不存在或已归档；比较矩阵未写入，本地输入仍保留。',
  GOAL_DOSSIER_MISMATCH: '该研究目标不属于此专题；比较矩阵未写入，本地输入仍保留。',
  DUPLICATE_DIMENSION: '比较维度 ID 重复；矩阵未写入，本地输入仍保留。',
  UNKNOWN_DIMENSION: '单元格引用了不存在的比较维度；矩阵未写入，本地输入仍保留。',
  DUPLICATE_CELL: '同一行存在重复维度的单元格；矩阵未写入，本地输入仍保留。',
  DUPLICATE_ROW: '同一成员关系在矩阵中出现了多次；矩阵未写入，本地输入仍保留。',
  DUPLICATE_PAPER: '同一篇论文不能与自己比较；请移除重复的论文行，本地输入仍保留。',
  MEMBERSHIP_MISSING: '成员关系不存在或已归档；矩阵未写入，本地输入仍保留。',
  MEMBERSHIP_CONTEXT_MISMATCH: '成员关系不属于当前目标与专题；矩阵未写入，本地输入仍保留。',
  MEMBERSHIP_VERSION_MISSING: '该成员关系尚未绑定论文版本；请先在目标中显式绑定，矩阵未写入。',
  VERSION_MISMATCH: '行的论文版本与成员关系绑定的版本不一致；矩阵未写入，本地输入仍保留。',
  VERSION_MISSING: '论文版本不存在或已归档；矩阵未写入，本地输入仍保留。',
  EVIDENCE_MISSING: '引用的证据不存在或已归档；矩阵未写入，本地输入仍保留。',
  EVIDENCE_VERSION_MISMATCH: '证据不属于该行的论文版本；矩阵未写入，本地输入仍保留。',
  EVIDENCE_ASSET_MISMATCH: '证据锚点与论文资产 SHA 不匹配；矩阵未写入，本地输入仍保留。',
  PAIR_EVIDENCE_OUT_OF_SCOPE: '成对理由的证据必须来自这两行所属版本；矩阵未写入，本地输入仍保留。',
  ASSESSMENT_SELF: '不能记录同一篇论文与自己的可比性；矩阵未写入，本地输入仍保留。',
  DUPLICATE_ASSESSMENT: '同一对论文出现了多条可比性记录；矩阵未写入，本地输入仍保留。',
  ASSESSMENT_REASON_REQUIRED: '判定为可比或不可比时必须写明理由；矩阵未写入，本地输入仍保留。',
  TEXT_CONTROL_CHARS: '文本包含不允许的控制字符；矩阵未写入，本地输入仍保留。',
  MATRIX_ARCHIVED: '该比较矩阵已归档，当前只读；原内容保持。',
  MATRIX_UNREADABLE: '该比较矩阵来自未知结构，当前只读；原内容保持，未覆盖。',
  WRITER_BUSY: '另一个保存正在进行；矩阵尚未确认，本地输入仍保留，请稍后重试。',
  WRITE_FAILED: '比较矩阵保存未确认；本地输入仍保留，请使用原请求重试。',
};

const message = (code: string, fallback = '比较矩阵操作失败；本地输入仍保留。') => MESSAGES[code] ?? fallback;

const conflict = (current: ResearchComparisonRecord | null, text: string): { status: 'conflict'; current: ResearchComparisonRecord | null; message: string } => ({
  status: 'conflict',
  current,
  message: text,
});

const hasControl = (text: string): boolean => ControlPattern.test(text);

const pickTexts = (fields: {
  title: string;
  dimensions: ComparisonDimension[];
  rows: ComparisonRow[];
  assessments: ComparabilityAssessment[];
}): string[] => {
  const texts = [fields.title];
  for (const dimension of fields.dimensions) {
    texts.push(dimension.label);
    if (dimension.unit !== null) texts.push(dimension.unit);
  }
  for (const row of fields.rows) {
    for (const cell of row.cells) {
      texts.push(cell.value);
      if (cell.unit !== null) texts.push(cell.unit);
    }
  }
  for (const assessment of fields.assessments) texts.push(assessment.reason);
  return texts;
};

const pairKey = (left: string, right: string): string => (left < right ? `${left}\u0000${right}` : `${right}\u0000${left}`);

const matrixId = (dossierId: string, goalId: string): string => `cm_${digest(encode([dossierId, goalId])).slice(0, 32)}`;

const isActive = (entity: Entity | undefined, type: string): entity is Entity =>
  Boolean(entity && entity.entity_type === type && entity.lifecycle === 'active');

/** 实体 → 公开 DTO（camelCase）。 */
export function toComparisonRecord(entity: Entity): ResearchComparisonRecord {
  return {
    id: entity.id,
    revision: entity.revision,
    dossierId: entity.dossier_id,
    goalId: entity.goal_id,
    title: entity.title,
    verification: 'user_recorded_unverified',
    dimensions: (entity.dimensions ?? []).map((d: any): ComparisonDimension => ({
      id: d.id,
      label: d.label,
      kind: d.kind,
      unit: d.unit ?? null,
    })),
    rows: (entity.rows ?? []).map((r: any): ComparisonRow => ({
      membershipId: r.membership_id,
      paperVersionId: r.paper_version_id,
      cells: (r.cells ?? []).map((c: any): ComparisonCell => ({
        dimensionId: c.dimension_id,
        value: c.value,
        unit: c.unit ?? null,
        evidenceIds: [...(c.evidence_ids ?? [])],
      })),
    })),
    assessments: (entity.assessments ?? []).map((a: any): ComparabilityAssessment => ({
      leftMembershipId: a.left_membership_id,
      rightMembershipId: a.right_membership_id,
      status: a.status,
      reason: a.reason,
      evidenceIds: [...(a.evidence_ids ?? [])],
    })),
  };
}

export class ComparisonMatrixService {
  private readonly commands: CommandService;
  private readonly valid: (value: unknown) => boolean;

  private constructor(private readonly vault: VaultStore, schema: Record<string, unknown>) {
    this.commands = new CommandService(vault, schema);
    this.valid = entityValidator(schema);
  }

  static async open(root: string, schema: Record<string, unknown>): Promise<ComparisonMatrixService> {
    return new ComparisonMatrixService(await VaultStore.open(root), schema);
  }

  /* ------------------------------------------------------------ 上下文 */

  private context(snapshot: Snapshot, selection: ResearchGoalSelection): { dossier: Entity; goal: Entity } {
    return comparisonContext(snapshot, selection);
  }
  /* ------------------------------------------------------------ 读取 */

  async read(raw: unknown): Promise<ResearchComparisonReadResult> {
    let selection: ResearchGoalSelection;
    try {
      assertJson(raw);
      selection = SelectionSchema.parse(raw) as ResearchGoalSelection;
    } catch {
      return fail('error', 'INVALID_REQUEST', message('INVALID_REQUEST')) as ResearchComparisonReadResult;
    }
    try {
      const snapshot = await this.vault.readSnapshot();
      if (snapshot.recovered) return fail('read_only', 'RECOVERY_REVIEW_REQUIRED', message('RECOVERY_REVIEW_REQUIRED'));
      this.context(snapshot, selection);
      const entity = snapshot.entities[matrixId(selection.dossierId, selection.goalId)];
      if (!entity) return { status: 'ready', record: null, storeRevision: snapshot.revision };
      if (entity.lifecycle !== 'active' || entity.entity_type !== ENTITY_TYPE) {
        return fail('read_only', 'MATRIX_ARCHIVED', message('MATRIX_ARCHIVED'));
      }
      if (!this.valid(entity)) return fail('read_only', 'MATRIX_UNREADABLE', message('MATRIX_UNREADABLE'));
      return { status: 'ready', record: toComparisonRecord(entity), storeRevision: snapshot.revision };
    } catch (error) {
      const code = (error as { code?: string }).code ?? 'READ_FAILED';
      const status: FailureStatus = code.endsWith('READ_ONLY') ? 'read_only' : 'error';
      return fail(status, code, message(code, '比较矩阵读取失败；原文件未改动。')) as ResearchComparisonReadResult;
    }
  }

  /* ------------------------------------------------------------ 保存 */

  async save(raw: unknown): Promise<ResearchWriteResult<ResearchComparisonRecord>> {
    let request: SaveResearchComparisonRequest;
    try {
      assertJson(raw);
      request = SaveSchema.parse(raw) as SaveResearchComparisonRequest;
    } catch {
      return fail('error', 'INVALID_REQUEST', message('INVALID_REQUEST')) as ResearchWriteResult<ResearchComparisonRecord>;
    }
    try {
      const fingerprint = digest(encode({
        dossierId: request.dossierId,
        goalId: request.goalId,
        expectedRevision: request.expectedRevision,
        fields: request.fields,
      }));
      const id = matrixId(request.dossierId, request.goalId);
      const operation = `comparison_${digest(request.requestId)}`;
      const timestamp = new Date().toISOString();

      for (let attempt = 0; attempt < 3; attempt += 1) {
        const snapshot = await this.vault.readSnapshot();
        if (snapshot.recovered) {
          return fail('read_only', 'RECOVERY_REVIEW_REQUIRED', message('RECOVERY_REVIEW_REQUIRED')) as ResearchWriteResult<ResearchComparisonRecord>;
        }
        this.context(snapshot, request);
        const problem = this.validate(snapshot, request);
        if (problem) return fail('error', problem, message(problem)) as ResearchWriteResult<ResearchComparisonRecord>;

        const existing = snapshot.entities[id];
        if (existing && existing.lifecycle !== 'active') {
          return fail('read_only', 'MATRIX_ARCHIVED', message('MATRIX_ARCHIVED')) as ResearchWriteResult<ResearchComparisonRecord>;
        }
        if (existing && (existing.entity_type !== ENTITY_TYPE)) {
          return conflict(null, '该比较矩阵标识已被其他类型占用；未写入，本地输入仍保留。');
        }

        // 幂等：同一 requestId 已应用。载荷必须逐字一致，否则不是同一个请求。
        const known = Object.prototype.hasOwnProperty.call(snapshot.commit.ledger, operation)
          ? snapshot.commit.ledger[operation]
          : undefined;
        if (known) {
          const sameRequest = existing && existing.request_fingerprint === fingerprint;
          if (known.receipt.status !== 'applied' || !known.receipt.affected_entity_ids.includes(id) || !sameRequest) {
            return conflict(
              this.readable(snapshot, existing),
              '此请求标识已用于另一次比较保存；未覆盖当前矩阵，本地输入仍保留。请重新读取后提交。',
            );
          }
          return { status: 'already_applied', record: toComparisonRecord(existing), storeRevision: snapshot.revision };
        }

        if (!existing && request.expectedRevision !== 0) {
          return conflict(null, '该目标尚无已保存的比较矩阵；请从空矩阵重新提交，本地输入仍保留。');
        }
        if (existing && request.expectedRevision === 0) {
          return conflict(
            this.readable(snapshot, existing),
            '该目标已有比较矩阵；请读取最新修订后再保存，本地输入仍保留。',
          );
        }
        if (existing && existing.revision !== request.expectedRevision) {
          return conflict(
            this.readable(snapshot, existing),
            '比较矩阵已在其他窗口更新；未覆盖，请核对最新修订后重试，本地输入仍保留。',
          );
        }

        const entity: Entity = {
          schema_version: SCHEMA_VERSION,
          entity_type: ENTITY_TYPE,
          id,
          revision: existing ? existing.revision + 1 : 1,
          created_at: existing ? existing.created_at : timestamp,
          updated_at: timestamp,
          lifecycle: 'active',
          dossier_id: request.dossierId,
          goal_id: request.goalId,
          title: request.fields.title,
          verification: 'user_recorded_unverified',
          request_fingerprint: fingerprint,
          dimensions: request.fields.dimensions.map((d) => ({ ...d })),
          // 实体字段用 snake_case；camelCase 只存在于 DTO 层。
          rows: request.fields.rows.map((r) => ({
            membership_id: r.membershipId,
            paper_version_id: r.paperVersionId,
            cells: r.cells.map((c) => ({
              dimension_id: c.dimensionId,
              value: c.value,
              unit: c.unit,
              evidence_ids: [...c.evidenceIds],
            })),
          })),
          assessments: request.fields.assessments.map((a) => ({
            left_membership_id: a.leftMembershipId,
            right_membership_id: a.rightMembershipId,
            status: a.status,
            reason: a.reason,
            evidence_ids: [...a.evidenceIds],
          })),
        };

        if (!this.valid(entity)) {
          return fail('error', 'WRITE_FAILED', '比较矩阵结构未通过既有实体校验；未写入，本地输入仍保留。') as ResearchWriteResult<ResearchComparisonRecord>;
        }

        const receipt = await this.commands.execute({
          type: 'put_entities',
          origin: 'local_user',
          base_revision: snapshot.revision,
          idempotency_key: operation,
          entities: [entity],
        });
        if (receipt.status === 'applied') {
          const latest = await this.vault.readSnapshot();
          if (latest.recovered) {
            return fail('read_only', 'RECOVERY_REVIEW_REQUIRED', message('RECOVERY_REVIEW_REQUIRED')) as ResearchWriteResult<ResearchComparisonRecord>;
          }
          const current = latest.entities[id];
          if (!current || !this.valid(current)) {
            return fail('error', 'WRITE_FAILED', message('WRITE_FAILED')) as ResearchWriteResult<ResearchComparisonRecord>;
          }
          return { status: 'saved', record: toComparisonRecord(current), storeRevision: latest.revision };
        }
        if (receipt.error_code === 'STALE_REVISION') continue;
        if (receipt.error_code === 'IDEMPOTENCY_REUSE') {
          const latest = await this.vault.readSnapshot();
          return conflict(this.readable(latest, latest.entities[id]), '此请求标识已用于另一次比较保存；未覆盖当前矩阵，本地输入仍保留。');
        }
        const code = receipt.error_code ?? 'WRITE_FAILED';
        return fail(code === 'WRITER_BUSY' ? 'error' : 'error', code, message(code)) as ResearchWriteResult<ResearchComparisonRecord>;
      }
      return fail('error', 'WRITER_BUSY', message('WRITER_BUSY')) as ResearchWriteResult<ResearchComparisonRecord>;
    } catch (error) {
      const code = (error as { code?: string }).code ?? 'WRITE_FAILED';
      const status: FailureStatus = code.endsWith('READ_ONLY') ? 'read_only' : 'error';
      return fail(status, code, message(code)) as ResearchWriteResult<ResearchComparisonRecord>;
    }
  }

  private readable(snapshot: Snapshot, entity: Entity | undefined): ResearchComparisonRecord | null {
    if (!entity || entity.entity_type !== ENTITY_TYPE || entity.lifecycle !== 'active') return null;
    return this.valid(entity) ? toComparisonRecord(entity) : null;
  }

  /* ------------------------------------------------------------ 校验 */

  /** 返回错误码；null 表示通过。所有检查都在提交前完成。 */
  private validate(snapshot: Snapshot, request: SaveResearchComparisonRequest): string | null {
    return validateComparisonFields(snapshot, request);
  }
  /**
   * 证据必须：存在、active、锚点版本属于允许集合、资产 SHA 与版本资产一致。
   * 只校验锚点，不判断证据内容与结论是否相符（那是用户阅读的事）。
   */
  private checkEvidence(snapshot: Snapshot, evidenceId: string, allowedVersions: string[]): string | null {
    return checkComparisonEvidence(snapshot, evidenceId, allowedVersions);
  }}

function comparisonContext(snapshot: Snapshot, selection: ResearchGoalSelection): { dossier: Entity; goal: Entity } {
    const dossier = snapshot.entities[selection.dossierId];
    if (!isActive(dossier, 'dossier')) throw new StoreError('DOSSIER_MISSING');
    const goal = snapshot.entities[selection.goalId];
    if (!isActive(goal, 'goal')) throw new StoreError('GOAL_MISSING');
    const dossierIds: string[] = Array.isArray(goal.dossier_ids) ? goal.dossier_ids : [];
    if (!dossierIds.includes(selection.dossierId)) throw new StoreError('GOAL_DOSSIER_MISMATCH');
    return { dossier, goal };
}

function validateComparisonFields(snapshot: Snapshot, request: SaveResearchComparisonRequest): string | null {
    const { fields } = request;
    if (pickTexts(fields).some(hasControl)) return 'TEXT_CONTROL_CHARS';

    const dimensionIds = new Set<string>();
    for (const dimension of fields.dimensions) {
      if (dimensionIds.has(dimension.id)) return 'DUPLICATE_DIMENSION';
      dimensionIds.add(dimension.id);
    }

    const membershipIds = new Set<string>();
    const paperIds = new Set<string>();
    for (const row of fields.rows) {
      if (membershipIds.has(row.membershipId)) return 'DUPLICATE_ROW';
      membershipIds.add(row.membershipId);

      const membership = snapshot.entities[row.membershipId];
      if (!isActive(membership, 'membership')) return 'MEMBERSHIP_MISSING';
      if (membership.dossier_id !== request.dossierId || membership.goal_id !== request.goalId) {
        return 'MEMBERSHIP_CONTEXT_MISMATCH';
      }
      if (!membership.paper_version_id) return 'MEMBERSHIP_VERSION_MISSING';
      if (membership.paper_version_id !== row.paperVersionId) return 'VERSION_MISMATCH';

      const version = snapshot.entities[row.paperVersionId];
      if (!isActive(version, 'paper_version')) return 'VERSION_MISSING';
      if (version.paper_id !== membership.paper_id) return 'VERSION_MISMATCH';
      // 同论文不同版本不能自动替换：同一篇论文只允许一行。
      if (paperIds.has(version.paper_id)) return 'DUPLICATE_PAPER';
      paperIds.add(version.paper_id);

      const cellDimensions = new Set<string>();
      for (const cell of row.cells) {
        if (!dimensionIds.has(cell.dimensionId)) return 'UNKNOWN_DIMENSION';
        if (cellDimensions.has(cell.dimensionId)) return 'DUPLICATE_CELL';
        cellDimensions.add(cell.dimensionId);
        for (const evidenceId of cell.evidenceIds) {
          const problem = checkComparisonEvidence(snapshot, evidenceId, [row.paperVersionId]);
          if (problem) return problem;
        }
      }
    }

    const pairs = new Set<string>();
    for (const assessment of fields.assessments) {
      if (assessment.leftMembershipId === assessment.rightMembershipId) return 'ASSESSMENT_SELF';
      if (!membershipIds.has(assessment.leftMembershipId) || !membershipIds.has(assessment.rightMembershipId)) {
        return 'MEMBERSHIP_MISSING';
      }
      const key = pairKey(assessment.leftMembershipId, assessment.rightMembershipId);
      if (pairs.has(key)) return 'DUPLICATE_ASSESSMENT';
      pairs.add(key);
      if (assessment.status !== 'uncertain' && assessment.reason.trim() === '') return 'ASSESSMENT_REASON_REQUIRED';

      const left = fields.rows.find((row) => row.membershipId === assessment.leftMembershipId)!;
      const right = fields.rows.find((row) => row.membershipId === assessment.rightMembershipId)!;
      if (left.paperVersionId === right.paperVersionId) return 'ASSESSMENT_SELF';
      for (const evidenceId of assessment.evidenceIds) {
        const problem = checkComparisonEvidence(snapshot, evidenceId, [left.paperVersionId, right.paperVersionId]);
        if (problem) return problem;
      }
    }
    return null;
}

function checkComparisonEvidence(snapshot: Snapshot, evidenceId: string, allowedVersions: string[]): string | null {
    const evidence = snapshot.entities[evidenceId];
    if (!isActive(evidence, 'evidence')) return 'EVIDENCE_MISSING';
    const versionId = evidence.anchor?.paper_version_id;
    if (!versionId || !allowedVersions.includes(versionId)) return allowedVersions.length === 1 ? 'EVIDENCE_VERSION_MISMATCH' : 'PAIR_EVIDENCE_OUT_OF_SCOPE';
    const version = snapshot.entities[versionId];
    if (!isActive(version, 'paper_version')) return 'VERSION_MISSING';
    const asset = snapshot.entities[version.asset_id];
    if (!isActive(asset, 'asset')) return 'EVIDENCE_ASSET_MISMATCH';
    if (!evidence.anchor.asset_sha256 || evidence.anchor.asset_sha256 !== asset.sha256) return 'EVIDENCE_ASSET_MISMATCH';
    return null;
}

/** Shared pure graph validation for package intake; no alternate writer or file access. */
export function assertComparisonMatrixLinks(entities:Record<string,Entity>,schema:Record<string,unknown>):void{
 const valid=entityValidator(schema),snapshot={entities}as Snapshot;
 for(const entity of Object.values(entities)){
  if(entity.entity_type!=='comparison_matrix')continue;
  if(!valid(entity))throw new StoreError('MATRIX_GRAPH_SCHEMA');if(entity.lifecycle!=='active')continue;
  if(entity.id!==matrixId(entity.dossier_id,entity.goal_id))throw new StoreError('MATRIX_GRAPH_IDENTITY');
  const context={dossierId:entity.dossier_id,goalId:entity.goal_id};comparisonContext(snapshot,context);
  const record=toComparisonRecord(entity),fields={title:record.title,dimensions:record.dimensions,rows:record.rows,assessments:record.assessments};
  const request=SaveSchema.parse({...context,expectedRevision:entity.revision,requestId:'package_graph',fields})as SaveResearchComparisonRequest;
  const problem=validateComparisonFields(snapshot,request);if(problem)throw new StoreError(problem);
 }
}

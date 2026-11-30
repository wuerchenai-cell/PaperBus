/**
 * ResearchComparisonSession —— 比较矩阵的窗口内状态与会话。
 *
 * 边界：
 *   - 只经 ResearchComparisonApi 读写；正文权威在 VaultStore，不在本会话；
 *   - 本地草稿只活在本窗口（尚未接入强杀恢复服务，界面会明说）；
 *   - 保存失败/冲突**不清稿**，重试复用同一个 requestId 与相同字段；
 *   - read_only / 未知 schema 只展示，不提供覆盖入口。
 *
 * 不做事：自动换算单位、给数值排序、评冠军、把用户判断标成已核验。
 */
import type {
  ComparisonDimension,
  ComparisonDimensionKind,
  ComparisonRow,
  ComparabilityAssessment,
  ResearchComparisonApi,
  ResearchComparisonFields,
  ResearchComparisonRecord,
  SaveResearchComparisonRequest,
} from '../../shared/research-comparison-api';
import type { ResearchGoalSelection } from '../../shared/research-goal-api';
import{ResearchRecoveryRecordSchema,type ResearchRecoveryRecord}from'../../shared/research-recovery-api';
import{LocalReadTimeout,withLocalReadDeadline}from'../async/local-read-deadline';

export type ComparisonStatus = 'loading' | 'ready' | 'read_only' | 'conflict' | 'error';

export interface ComparisonSnapshot {
  status: ComparisonStatus;
  record: ResearchComparisonRecord | null;
  draft: ResearchComparisonFields;
  dirty: boolean;
  message: string;
  /** 冲突时服务器返回的最新记录；只能由用户显式核对后采用。 */
  conflict: ResearchComparisonRecord | null;
  unresolvedConflict: boolean;
  storeRevision: number;
  /** 上次保存失败，可用同一 requestId 重试。 */
  canRetry: boolean;
  saving: boolean;
}

export interface UnitConflict {
  membershipId: string;
  dimensionId: string;
  dimensionUnit: string;
  cellUnit: string;
}

export interface ComparisonSessionOptions {
  api: ResearchComparisonApi;
  context: ResearchGoalSelection;
  onDirtyChange?: (dirty: boolean) => void;
}

export interface LeaveCheck {
  ok: boolean;
  reason: string;
}

const emptyFields = (): ResearchComparisonFields => ({ title: '', dimensions: [], rows: [], assessments: [] });

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const newRequestId = (): string => `cmp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

const pairKey = (left: string, right: string): string => (left < right ? `${left}|${right}` : `${right}|${left}`);

const CONDITION_COLUMNS = [
  {label:'方法', kind:'method'},
  {label:'数据与实验条件', kind:'condition'},
  {label:'指标与口径', kind:'metric'},
  {label:'适用边界', kind:'condition'},
] as const satisfies readonly Omit<ComparisonDimension, 'id' | 'unit'>[];

type SaveOutcome = 'saved' | 'conflict' | 'error' | 'read_only';
// These are explicit pre-write rejections from the canonical service. Unknown
// errors keep the original request until its outcome has been confirmed.
const REJECTED_BEFORE_WRITE = new Set([
  'INVALID_REQUEST', 'DOSSIER_MISSING', 'GOAL_MISSING', 'GOAL_DOSSIER_MISMATCH',
  'DUPLICATE_DIMENSION', 'UNKNOWN_DIMENSION', 'DUPLICATE_CELL', 'DUPLICATE_ROW',
  'DUPLICATE_PAPER', 'MEMBERSHIP_MISSING', 'MEMBERSHIP_CONTEXT_MISMATCH',
  'MEMBERSHIP_VERSION_MISSING', 'VERSION_MISMATCH', 'VERSION_MISSING',
  'EVIDENCE_MISSING', 'EVIDENCE_VERSION_MISMATCH', 'EVIDENCE_ASSET_MISMATCH',
  'PAIR_EVIDENCE_OUT_OF_SCOPE', 'ASSESSMENT_SELF', 'DUPLICATE_ASSESSMENT',
  'ASSESSMENT_REASON_REQUIRED', 'TEXT_CONTROL_CHARS',
]);

export class ResearchComparisonSession {
  private snapshot: ComparisonSnapshot = {
    status: 'loading',
    record: null,
    draft: emptyFields(),
    dirty: false,
    message: '正在读取比较矩阵…',
    conflict: null,
    unresolvedConflict: false,
    storeRevision: 0,
    canRetry: false,
    saving: false,
  };

  private readonly listeners = new Set<() => void>();
  private readonly api: ResearchComparisonApi;
  private readonly context: ResearchGoalSelection;
  private readonly onDirtyChange?: (dirty: boolean) => void;
  private pending: SaveResearchComparisonRequest | null = null;
  private inFlight: Promise<SaveOutcome> | null = null;
  private disposed = false;
  private loadGeneration = 0;
  private recoveryBarrier:(()=>Promise<boolean>)|null=null;
  private recoveryCompletion:(()=>Promise<boolean>)|null=null;
  private recoveryUnconfirmed=false;

  setRecoveryCompletion(completion:()=>Promise<boolean>):()=>void {
    this.recoveryCompletion=completion;return()=>{if(this.recoveryCompletion===completion)this.recoveryCompletion=null;};
  }
  async retryRecoveryCompletion():Promise<boolean> {
    const wasUnconfirmed=this.recoveryUnconfirmed;
    this.recoveryUnconfirmed=Boolean(this.recoveryCompletion);
    try{this.recoveryUnconfirmed=this.recoveryCompletion?!await this.recoveryCompletion():false;}
    catch{this.recoveryUnconfirmed=true;}
    if(this.recoveryUnconfirmed)this.publish({message:'正式内容已保存，恢复记录仍待确认；当前输入保留，请重试恢复稿操作。'});
    else if(wasUnconfirmed)this.publish({message:this.snapshot.dirty?'恢复记录已确认；之后的新输入仍未正式保存。':'恢复记录已确认。'});
    return !this.recoveryUnconfirmed;
  }

  setRecoveryBarrier(barrier:()=>Promise<boolean>):()=>void {
    this.recoveryBarrier=barrier;
    return()=>{if(this.recoveryBarrier===barrier)this.recoveryBarrier=null;};
  }

  exportRecovery(viewId:string,force=false):Extract<ResearchRecoveryRecord,{identity:{kind:'comparison'}}> | null {
    if(!force&&!this.snapshot.dirty&&!this.pending&&!this.snapshot.unresolvedConflict)return null;
    return{identity:{kind:'comparison',viewId,entityId:this.snapshot.record?.id??null,dossierId:this.context.dossierId,goalId:this.context.goalId,paperVersionId:null,baseRevision:this.snapshot.record?.revision??0},base:this.snapshot.record?this.toFields(this.snapshot.record):emptyFields(),draft:clone(this.snapshot.draft),pending:this.pending?clone(this.pending):null,unresolvedConflict:this.snapshot.unresolvedConflict};
  }

  restoreRecovery(raw:ResearchRecoveryRecord,viewId:string):boolean {
    if(!ResearchRecoveryRecordSchema.safeParse(raw).success||raw.identity.kind!=='comparison'||raw.identity.viewId!==viewId||raw.identity.dossierId!==this.context.dossierId||raw.identity.goalId!==this.context.goalId)return false;
    if(!this.prepareToLeave().ok||this.snapshot.status==='read_only')return false;
    const saved=raw as Extract<ResearchRecoveryRecord,{identity:{kind:'comparison'}}>;
    if(saved.identity.baseRevision>0&&!saved.identity.entityId)return false;
    const current=this.snapshot.record,advanced=(current?.revision??0)!==saved.identity.baseRevision;
    const baseline:ResearchComparisonRecord|null=saved.identity.baseRevision===0?null:{...this.context,id:saved.identity.entityId!,revision:saved.identity.baseRevision,verification:'user_recorded_unverified',...clone(saved.base)};
    this.loadGeneration++;this.pending=saved.pending?clone(saved.pending):null;
    const conflict=Boolean(saved.unresolvedConflict||(!this.pending&&advanced));
    this.publish({record:baseline,draft:clone(saved.draft),dirty:JSON.stringify(saved.draft)!==JSON.stringify(saved.base),status:conflict?'conflict':this.pending?'error':'ready',saving:false,canRetry:Boolean(this.pending),unresolvedConflict:conflict,conflict:conflict?current:null,message:this.pending?'已恢复原未确认请求与本地稿；请先重试原请求。':conflict?'已恢复本地稿；正式内容已更新或原冲突尚未处置，请核对。':'已恢复本地输入，尚未正式保存。'});
    return true;
  }

  constructor(options: ComparisonSessionOptions) {
    this.api = options.api;
    this.context = { dossierId: options.context.dossierId, goalId: options.context.goalId };
    this.onDirtyChange = options.onDirtyChange;
  }

  getSnapshot = (): ComparisonSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  dispose(): void {
    this.disposed = true;
    this.loadGeneration += 1;
    this.listeners.clear();
  }

  /** React StrictMode replays setup/cleanup on the same session. */
  activate(): void { this.disposed = false; }

  private publish(patch: Partial<ComparisonSnapshot>): void {
    if (this.disposed) return;
    const dirty = patch.dirty ?? this.snapshot.dirty;
    const changedDirty = dirty !== this.snapshot.dirty;
    this.snapshot = { ...this.snapshot, ...patch, dirty };
    if (changedDirty) this.onDirtyChange?.(dirty);
    for (const listener of this.listeners) listener();
  }

  /* ------------------------------------------------------------ 读取 */

  async load(): Promise<void> {
    const generation = ++this.loadGeneration;
    const hasLocalWork = () => Boolean(this.pending || this.snapshot.saving || this.snapshot.dirty || this.snapshot.unresolvedConflict);
    if (!hasLocalWork()) this.publish({ status: 'loading', message: '正在读取比较矩阵…' });
    let result: Awaited<ReturnType<ResearchComparisonApi['readResearchComparison']>>;
    try { result = await withLocalReadDeadline(()=>this.api.readResearchComparison(this.context)); }
    catch (error) {
      if (!this.disposed && generation === this.loadGeneration)
        this.publish({ status: hasLocalWork() ? this.snapshot.status : 'error', message: error instanceof LocalReadTimeout?'比较矩阵读取超时；现有本地输入保留，请重试读取。':'读取比较矩阵失败；现有本地输入保留，请重试读取。' });
      return;
    }
    if (this.disposed || generation !== this.loadGeneration) return;
    if (result.status !== 'ready') {
      this.publish({
        status: result.status === 'read_only' ? 'read_only' : 'error',
        message: result.message,
      });
      return;
    }
    if (result.storeRevision < this.snapshot.storeRevision) return;
    if (hasLocalWork()) {
      // A read is never a receipt for a pending save and never rebases a draft.
      this.publish({ storeRevision: result.storeRevision,
        status: this.snapshot.unresolvedConflict ? 'conflict' : this.pending ? 'error' : 'ready',
        message: this.pending ? '已恢复读取；上次提交仍待确认，请重试原请求，本地新稿保留。' : this.snapshot.conflict ? this.snapshot.message : '已恢复读取，本地未保存输入和原修订基准保留。' });
      return;
    }
    this.publish({
      status: 'ready',
      record: result.record,
      draft: result.record ? this.toFields(result.record) : emptyFields(),
      dirty: false,
      message: '',
      conflict: null,
      unresolvedConflict: false,
      storeRevision: result.storeRevision,
      canRetry: false,
    });
  }

  private toFields(record: ResearchComparisonRecord): ResearchComparisonFields {
    return clone({ title: record.title, dimensions: record.dimensions, rows: record.rows, assessments: record.assessments });
  }

  /* ------------------------------------------------------------ 编辑 */

  private touch(patch: Partial<ResearchComparisonFields>): void {
    if (this.snapshot.status === 'read_only' || this.snapshot.status === 'loading') return;
    const draft = { ...this.snapshot.draft, ...patch };
    const base = this.snapshot.record ? this.toFields(this.snapshot.record) : emptyFields();
    const dirty = JSON.stringify(draft) !== JSON.stringify(base);
    this.publish({ draft, dirty, status: this.snapshot.unresolvedConflict ? 'conflict' : 'ready', message: dirty ? this.snapshot.message : '' });
  }

  editTitle(title: string): void {
    this.touch({ title });
  }

  addDimension(input: { label: string; kind: ComparisonDimensionKind; unit?: string | null }): string {
    const used = new Set(this.snapshot.draft.dimensions.map((d) => d.id));
    let n = used.size + 1;
    let id = `dim_${n}`;
    while (used.has(id)) {
      n += 1;
      id = `dim_${n}`;
    }
    const dimension: ComparisonDimension = { id, label: input.label, kind: input.kind, unit: input.unit ?? null };
    this.touch({ dimensions: [...this.snapshot.draft.dimensions, dimension] });
    return id;
  }

  conditionPresetAvailability() {
    const dimensions = this.snapshot.draft.dimensions;
    const labels = new Set(dimensions.map(dimension => dimension.label.normalize('NFKC').trim()));
    const missing = CONDITION_COLUMNS.filter(column => !labels.has(column.label));
    return {missing, available: Math.max(0, 50 - dimensions.length)};
  }

  addConditionPreset(): boolean {
    if (this.disposed || this.snapshot.status !== 'ready' || this.snapshot.saving ||
        this.snapshot.unresolvedConflict || this.pending || this.recoveryUnconfirmed) return false;
    const {missing, available} = this.conditionPresetAvailability();
    if (missing.length === 0 || missing.length > available) return false;
    const dimensions = this.snapshot.draft.dimensions;
    const used = new Set(dimensions.map(dimension => dimension.id));
    let next = dimensions.length + 1;
    const added = missing.map(column => {
      while (used.has(`dim_${next}`)) next++;
      const id = `dim_${next++}`;
      return {...column, id, unit: null};
    });
    this.touch({dimensions: [...dimensions, ...added]});
    return true;
  }
  updateDimension(id: string, patch: Partial<Omit<ComparisonDimension, 'id'>>): void {
    this.touch({
      dimensions: this.snapshot.draft.dimensions.map((d) => (d.id === id ? { ...d, ...patch } : d)),
    });
  }

  removeDimension(id: string): void {
    this.touch({
      dimensions: this.snapshot.draft.dimensions.filter((d) => d.id !== id),
      rows: this.snapshot.draft.rows.map((row) => ({ ...row, cells: row.cells.filter((c) => c.dimensionId !== id) })),
      assessments: this.snapshot.draft.assessments,
    });
  }

  private rowFor(membershipId: string, paperVersionId: string): ComparisonRow {
    return this.snapshot.draft.rows.find((r) => r.membershipId === membershipId) ?? {
      membershipId,
      paperVersionId,
      cells: [],
    };
  }

  /** 写一个单元格。空字符串就是「未记录」，不会被改成 0。 */
  setCell(membershipId: string, paperVersionId: string, dimensionId: string, value: string, unit: string | null): void {
    const row = this.rowFor(membershipId, paperVersionId);
    const existing = row.cells.find((c) => c.dimensionId === dimensionId);
    const cell = { dimensionId, value, unit, evidenceIds: existing?.evidenceIds ?? [] };
    const cells = existing ? row.cells.map((c) => (c.dimensionId === dimensionId ? cell : c)) : [...row.cells, cell];
    const rows = this.snapshot.draft.rows.some((r) => r.membershipId === membershipId)
      ? this.snapshot.draft.rows.map((r) => (r.membershipId === membershipId ? { ...row, cells } : r))
      : [...this.snapshot.draft.rows, { ...row, cells }];
    this.touch({ rows });
  }

  attachEvidence(membershipId: string, paperVersionId: string, dimensionId: string, evidenceId: string): void {
    const row = this.rowFor(membershipId, paperVersionId);
    const cells = row.cells.map((c) =>
      c.dimensionId === dimensionId && !c.evidenceIds.includes(evidenceId)
        ? { ...c, evidenceIds: [...c.evidenceIds, evidenceId] }
        : c,
    );
    const hasCell = row.cells.some((c) => c.dimensionId === dimensionId);
    const nextCells = hasCell ? cells : [...cells, { dimensionId, value: '', unit: null, evidenceIds: [evidenceId] }];
    const rows = this.snapshot.draft.rows.some((r) => r.membershipId === membershipId)
      ? this.snapshot.draft.rows.map((r) => (r.membershipId === membershipId ? { ...row, cells: nextCells } : r))
      : [...this.snapshot.draft.rows, { ...row, cells: nextCells }];
    this.touch({ rows });
  }

  detachEvidence(membershipId: string, dimensionId: string, evidenceId: string): void {
    const rows = this.snapshot.draft.rows.map((r) =>
      r.membershipId === membershipId
        ? { ...r, cells: r.cells.map((c) => (c.dimensionId === dimensionId ? { ...c, evidenceIds: c.evidenceIds.filter((id) => id !== evidenceId) } : c)) }
        : r,
    );
    this.touch({ rows });
  }

  removeRow(membershipId: string): void {
    this.touch({
      rows: this.snapshot.draft.rows.filter((r) => r.membershipId !== membershipId),
      assessments: this.snapshot.draft.assessments.filter(
        (a) => a.leftMembershipId !== membershipId && a.rightMembershipId !== membershipId,
      ),
    });
  }

  /** 记录一对论文的可比性。判断属于用户记录，未经核验。 */
  setAssessment(
    leftMembershipId: string,
    rightMembershipId: string,
    patch: Partial<Pick<ComparabilityAssessment, 'status' | 'reason' | 'evidenceIds'>>,
  ): void {
    if (leftMembershipId === rightMembershipId) return;
    const key = pairKey(leftMembershipId, rightMembershipId);
    const existing = this.snapshot.draft.assessments.find((a) => pairKey(a.leftMembershipId, a.rightMembershipId) === key);
    const next: ComparabilityAssessment = {
      leftMembershipId: existing?.leftMembershipId ?? leftMembershipId,
      rightMembershipId: existing?.rightMembershipId ?? rightMembershipId,
      status: patch.status ?? existing?.status ?? 'uncertain',
      reason: patch.reason ?? existing?.reason ?? '',
      evidenceIds: patch.evidenceIds ?? existing?.evidenceIds ?? [],
    };
    const assessments = existing
      ? this.snapshot.draft.assessments.map((a) => (pairKey(a.leftMembershipId, a.rightMembershipId) === key ? next : a))
      : [...this.snapshot.draft.assessments, next];
    this.touch({ assessments });
  }

  removeAssessment(leftMembershipId: string, rightMembershipId: string): void {
    const key = pairKey(leftMembershipId, rightMembershipId);
    this.touch({ assessments: this.snapshot.draft.assessments.filter((a) => pairKey(a.leftMembershipId, a.rightMembershipId) !== key) });
  }

  /** 只提示、不换算：维度单位与单元格单位不同，需要人工核对。 */
  unitConflicts(): UnitConflict[] {
    const byId = new Map(this.snapshot.draft.dimensions.map((d) => [d.id, d]));
    const conflicts: UnitConflict[] = [];
    for (const row of this.snapshot.draft.rows) {
      for (const cell of row.cells) {
        const dimension = byId.get(cell.dimensionId);
        if (!dimension?.unit || !cell.unit || dimension.unit === cell.unit) continue;
        conflicts.push({ membershipId: row.membershipId, dimensionId: cell.dimensionId, dimensionUnit: dimension.unit, cellUnit: cell.unit });
      }
    }
    return conflicts;
  }

  /* ------------------------------------------------------------ 保存 / 重试 */

  save(): Promise<SaveOutcome> {
    if (this.inFlight) return this.inFlight;
    if (this.snapshot.status === 'read_only') return Promise.resolve('read_only');
    if (this.snapshot.unresolvedConflict) return Promise.resolve('conflict');
    if (this.snapshot.status === 'loading' || this.snapshot.saving) return Promise.resolve('error');
    this.publish({ saving: true, message: '正在保存比较矩阵…' });
    this.inFlight = this.saveOnce().finally(() => {
      this.inFlight = null;
      this.publish({ saving: false });
    });
    return this.inFlight;
  }

  private async saveOnce(): Promise<SaveOutcome> {
    const request = this.pending ?? {
      dossierId: this.context.dossierId,
      goalId: this.context.goalId,
      expectedRevision: this.snapshot.record?.revision ?? 0,
      requestId: newRequestId(),
      fields: clone(this.snapshot.draft),
    };
    this.pending = request;
    if(this.recoveryBarrier){
      try{if(!await this.recoveryBarrier()){this.publish({status:'error',message:'恢复稿尚未写盘，正式提交未发送；本地输入保留，请重试。',canRetry:true});return 'error';}}
      catch{this.publish({status:'error',message:'恢复稿写入失败，正式提交未发送；本地输入保留，请重试。',canRetry:true});return 'error';}
    }
    let result: Awaited<ReturnType<ResearchComparisonApi['saveResearchComparison']>>;
    try {
      result = await this.api.saveResearchComparison(clone(request));
    } catch {
      this.publish({ status: 'error', message: '保存回执未确认；本地输入仍保留，请重试原请求。', canRetry: true });
      return 'error';
    }

    if (result.status === 'saved' || result.status === 'already_applied') {
      this.pending = null;
      // Canonical save reads HEAD after committing. If another window has
      // already advanced the record, its revision is not our draft's CAS base.
      if (result.record.revision !== request.expectedRevision + 1) {
        this.publish({ status: 'conflict', conflict: result.record, unresolvedConflict: true,
          message: '上次提交已确认，但比较矩阵随后被其他窗口修改；本地输入保留，请核对最新修订。',
          storeRevision: Math.max(this.snapshot.storeRevision, result.storeRevision), canRetry: false });
        return 'conflict';
      }
      const unchanged = JSON.stringify(this.snapshot.draft) === JSON.stringify(request.fields);
      const draft = unchanged ? this.toFields(result.record) : this.snapshot.draft;
      const dirty = JSON.stringify(draft) !== JSON.stringify(this.toFields(result.record));
      this.publish({
        status: 'ready',
        record: result.record,
        draft,
        dirty,
        conflict: null,
        unresolvedConflict: false,
        message: dirty ? '上次提交已确认，之后的新输入仍未保存。' : result.status === 'already_applied' ? '该请求此前已保存，已显示当前记录。' : '已保存',
        storeRevision: result.storeRevision,
        canRetry: false,
      });
      await this.retryRecoveryCompletion();
      return 'saved';
    }
    if (result.status === 'conflict') {
      this.pending = null;
      this.publish({ status: 'conflict', conflict: result.current, unresolvedConflict: true, message: result.message, canRetry: false });
      return 'conflict';
    }
    if (result.status !== 'error' && result.status !== 'read_only') {
      // 联合类型已在上方穷尽；保留兜底以免静默吞掉未知结果。
      this.publish({ status: 'error', message: '保存返回了未知状态；本地输入仍保留。', canRetry: true });
      return 'error';
    }
    const rejected = result.status === 'read_only' || REJECTED_BEFORE_WRITE.has(result.code);
    if (rejected) this.pending = null;
    this.publish({ status: result.status === 'read_only' ? 'read_only' : 'error', message: result.message, canRetry: !rejected });
    return result.status === 'read_only' ? 'read_only' : 'error';
  }

  /** 先确认未决请求；确认成功后，新输入仍为脏稿，再另行提交。 */
  async retry(): Promise<'saved' | 'conflict' | 'error' | 'read_only'> {
    return this.save();
  }

  /** 用户核对冲突后，显式采用最新记录（不自动合并）。 */
  adoptLatest(): void {
    if (this.snapshot.saving) return;
    const latest = this.snapshot.conflict;
    if (!latest) return;
    this.pending = null;
    this.publish({
      status: 'ready',
      record: latest,
      draft: this.toFields(latest),
      dirty: false,
      conflict: null,
      unresolvedConflict: false,
      message: '已采用最新记录；刚才的本地输入已放弃。',
      canRetry: false,
    });
  }

  /** 放弃本地输入，回到已提交内容。 */
  discardLocal(): void {
    if (this.pending || this.snapshot.saving) {
      this.publish({ message: '上次保存尚未确认，请先重试确认；本地输入仍保留。' });
      return;
    }
    const record = this.snapshot.record;
    this.pending = null;
    this.publish({
      status: 'ready',
      draft: record ? this.toFields(record) : emptyFields(),
      dirty: false,
      conflict: null,
      unresolvedConflict: false,
      message: '已放弃本地输入，显示已提交记录。',
      canRetry: false,
    });
  }

  /** 宿主关闭/切走前调用：有未保存内容时不允许静默离开。 */
  prepareToLeave(): LeaveCheck {
    if(this.recoveryUnconfirmed)return{ok:false,reason:'恢复日记的最后操作尚未确认，请先重试恢复稿操作。'};
    if (this.snapshot.status === 'loading') return { ok: false, reason: '正在读取比较矩阵，请稍后。' };
    if (this.snapshot.saving || this.pending) return { ok: false, reason: '比较矩阵的保存尚未确认；请等待或重试原请求。' };
    if (this.snapshot.dirty) return { ok: false, reason: '比较矩阵有未保存的输入；请先保存或放弃本地输入。' };
    if (this.snapshot.unresolvedConflict) return { ok: false, reason: '存在未处理的修订冲突，请先核对。' };
    return { ok: true, reason: '' };
  }
}

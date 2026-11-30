/**
 * ResearchComparisonPanel —— 目标内结构化比较矩阵。
 *
 * 组件只吃 props（api/context/memberships/papers），内部持有窗口会话；
 * 宿主可用 ref 拿到 prepareToLeave()，在关闭窗口或切换目标前守门。
 *
 * 界面原则：
 *   - 每行绑定 (goal, dossier, membership, paperVersion)，标题显示真实版本文件名；
 *   - 单元格为空就是「未记录」，不显示 0；
 *   - 单位不同只提示人工核对，不换算、不排序、不评冠军；
 *   - 可比性判断标注「用户记录 · 未核验」，不冒充已核验事实。
 */
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import type { PaperAsset } from '../../shared/workspace-api';
import type { EvidenceApi, EvidenceRecord } from '../../shared/evidence-api';
import type {
  ComparabilityAssessment,
  ComparisonDimensionKind,
  ResearchComparisonApi,
  ResearchComparisonRecord,
} from '../../shared/research-comparison-api';
import type { ParseApi, PendingReviewRecord } from '../../shared/parse-api';
import type { ResearchGoalSelection, ResearchMembershipRecord } from '../../shared/research-goal-api';
import { ResearchComparisonSession, type LeaveCheck } from './ResearchComparisonSession';
import{ComparisonRecovery}from'./ComparisonRecovery';
import type{ResearchRecoveryApi}from'../../shared/research-recovery-api';
import './research-comparison.css';

export interface ResearchComparisonPanelProps {
  api: ResearchComparisonApi;
  recoveryApi?:ResearchRecoveryApi;
  viewId?:string;
  context: ResearchGoalSelection;
  memberships: readonly ResearchMembershipRecord[];
  papers: readonly PaperAsset[];
  /** 读取本项目真实摘录；未接入时仍可展示旧关联，不提供虚构候选。 */
  evidenceApi?: Pick<EvidenceApi, 'listEvidence'>;
  /** 传入解析接口，获取论文行级来源变更与待复核处置 */
  parseApi?: Pick<ParseApi, 'listPendingReviews' | 'resolvePendingReview' | 'listParses'>;
  onOpenEvidence?: (evidenceId: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export interface ResearchComparisonHandle {
  prepareToLeave: () => LeaveCheck;
  save: () => Promise<'saved' | 'conflict' | 'error' | 'read_only'>;
  session: ResearchComparisonSession;
}

const KIND_LABEL: Record<ComparisonDimensionKind, string> = {
  question: '问题',
  method: '方法',
  condition: '条件',
  metric: '指标',
  other: '其他',
};

const STATUS_LABEL: Record<ComparabilityAssessment['status'], string> = {
  uncertain: '待核对',
  comparable: '可比',
  not_comparable: '不可比',
};

const emptyRows = (record: ResearchComparisonRecord | null) => (record ? record.rows : []);
type EvidenceTarget =
  | { kind: 'cell'; membershipId: string; paperVersionId: string; dimensionId: string }
  | { kind: 'pair'; leftMembershipId: string; rightMembershipId: string }
  | { kind: 'pair-draft'; leftMembershipId: string; rightMembershipId: string };
type EvidenceState = { status: 'loading' | 'ready' | 'error' | 'unavailable'; items: EvidenceRecord[] };

export const ResearchComparisonPanel = forwardRef<ResearchComparisonHandle, ResearchComparisonPanelProps>(
  function ResearchComparisonPanel(props, ref) {
    const { api, context, memberships, papers, evidenceApi, onOpenEvidence, onDirtyChange,recoveryApi,viewId, parseApi } = props;
    const effectiveParseApi = parseApi ?? (typeof (api as any)?.listPendingReviews === 'function' ? (api as any) : undefined);
    const [pendingReviews, setPendingReviews] = useState<PendingReviewRecord[]>([]);
    const [reviewsRefresh, setReviewsRefresh] = useState(0);
    const[recoveryBlocked,setRecoveryBlocked]=useState(Boolean(recoveryApi&&viewId));
    const session = useMemo(
      () => new ResearchComparisonSession({ api, context, onDirtyChange }),
      [api, context.dossierId, context.goalId],
    );
    const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
    const [left, setLeft] = useState('');
    const [right, setRight] = useState('');
    const [pairStatus, setPairStatus] = useState<ComparabilityAssessment['status']>('uncertain');
    const [pairReason, setPairReason] = useState('');
    const [pairEvidenceIds, setPairEvidenceIds] = useState<string[]>([]);
    const [dimensionLabel, setDimensionLabel] = useState('');
    const [dimensionKind, setDimensionKind] = useState<ComparisonDimensionKind>('other');
    const [dimensionUnit, setDimensionUnit] = useState('');
    const [removingDimension, setRemovingDimension] = useState<string | null>(null);
    const [evidenceTarget, setEvidenceTarget] = useState<EvidenceTarget | null>(null);
    const [evidenceState, setEvidenceState] = useState<EvidenceState>({ status: evidenceApi ? 'loading' : 'unavailable', items: [] });
    const [evidenceRevision, setEvidenceRevision] = useState(0);

    useEffect(() => {
      session.activate();
      setLeft(''); setRight(''); setPairStatus('uncertain'); setPairReason(''); setPairEvidenceIds([]);
      setDimensionLabel(''); setDimensionKind('other'); setDimensionUnit(''); setRemovingDimension(null); setEvidenceTarget(null);
      void session.load();
      return () => session.dispose();
    }, [session]);

    useEffect(() => {
      let active = true;
      if (!evidenceApi) { setEvidenceState({ status: 'unavailable', items: [] }); return; }
      setEvidenceState({ status: 'loading', items: [] });
      void evidenceApi.listEvidence().then((items) => {
        if (!Array.isArray(items)) throw new Error('Invalid evidence result');
        if (active) setEvidenceState({ status: 'ready', items: items.filter((item) => item.lifecycle === 'active') });
      }).catch(() => { if (active) setEvidenceState({ status: 'error', items: [] }); });
      return () => { active = false; };
    }, [evidenceApi, session, evidenceRevision]);

    const hasUnrecordedForm = Boolean(dimensionLabel || dimensionUnit || pairReason || pairEvidenceIds.length || pairStatus !== 'uncertain');
    useImperativeHandle(ref, () => ({
      prepareToLeave: () => {
        const check = session.prepareToLeave();
        return !check.ok ? check : hasUnrecordedForm
          ? { ok: false, reason: '还有待添加的维度或待记录的判断；请先添加、记录或清空输入。' }
          : check;
      },
      save: () => session.save(),
      session,
    }), [session, hasUnrecordedForm]);

    const rows = useMemo(
      () => memberships.filter((m) => m.dossierId === context.dossierId && m.goalId === context.goalId && m.paperVersionId),
      [memberships, context.dossierId, context.goalId],
    );
    const versionLabel = (versionId: string): string => {
      const paper = papers.find((p) => p.paperVersionId === versionId);
      return paper?.fileName ?? '原件暂不可用';
    };
    const rowLabel = (membershipId: string): string => {
      const membership = rows.find((m) => m.id === membershipId);
      return membership ? versionLabel(membership.paperVersionId ?? '') : '论文版本暂不可用';
    };

    const readOnly = snapshot.status === 'read_only';
    const busy = snapshot.status === 'loading'||recoveryBlocked;
    const { draft } = snapshot;
    const rowView = useMemo(() => rows.length ? rows : emptyRows(snapshot.record).map((row) => ({
      id: row.membershipId,
      dossierId: context.dossierId,
      goalId: context.goalId,
      paperId: '',
      paperVersionId: row.paperVersionId,
    } as unknown as ResearchMembershipRecord)), [rows, snapshot.record, context.dossierId, context.goalId]);

    const currentMatrixId = snapshot.record?.id ?? null;
    const [reviewError, setReviewError] = useState<string | null>(null);
    const [reviewReadError, setReviewReadError] = useState<string | null>(null);
    const [reviewsLoading, setReviewsLoading] = useState(false);
    const [resolvingIds, setResolvingIds] = useState<Set<string>>(new Set());

    useEffect(() => {
      let active = true;
      if (!effectiveParseApi) {
        setPendingReviews([]);
        setReviewReadError(null); setReviewsLoading(false);
        return;
      }
      // 当前矩阵尚未读到稳定 ID 时不展示其他矩阵记录
      if (!currentMatrixId) {
        setPendingReviews([]);
        setReviewReadError(null); setReviewsLoading(false);
        return;
      }
      const versions = Array.from(new Set(rowView.map((r) => r.paperVersionId).filter(Boolean))) as string[];
      if (!versions.length) {
        setPendingReviews([]);
        setReviewReadError(null); setReviewsLoading(false);
        return;
      }
      setReviewsLoading(true);
      void Promise.all(
        versions.map((vid) =>
          Promise.resolve().then(() => effectiveParseApi.listPendingReviews(vid)).then((res: any) => {
            if (res?.status !== 'ready' || !Array.isArray(res.reviews) || res.reviews.some((r: unknown) => !r || typeof r !== 'object' || typeof (r as PendingReviewRecord).id !== 'string')) {
              throw new Error('待复核列表未返回有效结果');
            }
            return res.reviews;
          })
        )
      ).then((lists) => {
        if (!active) return;
        // 严格匹配：必须属于 comparison_matrix 且 artifactId 严格等于当前矩阵 ID
        const all = lists.flat().filter(
          (r: PendingReviewRecord) =>
            r.reviewStatus === 'pending' &&
            r.artifactType === 'comparison_matrix' &&
            r.artifactId === currentMatrixId &&
            (!r.comparisonRef || r.comparisonRef.matrixId === currentMatrixId)
        );
        setPendingReviews(all);
        setReviewReadError(null);
      }).catch(() => {
        if (active) setReviewReadError('待复核列表读取失败，不能确认来源是否变化。保留上次提醒，请重试读取。');
      }).finally(() => { if (active) setReviewsLoading(false); });
      return () => { active = false; };
    }, [effectiveParseApi, rowView, currentMatrixId, reviewsRefresh]);

    const handleResolveReview = async (
      review: PendingReviewRecord,
      toStatus: 'resolved_reviewed' | 'resolved_unchanged' | 'dismissed'
    ) => {
      if (!effectiveParseApi || disabled || reviewsLoading || reviewReadError || resolvingIds.has(review.id)) return;
      // 处置前再次严格核对当前矩阵上下文（含结构化引用），不跨矩阵处置
      if (!currentMatrixId || review.artifactId !== currentMatrixId || (review.comparisonRef && review.comparisonRef.matrixId !== currentMatrixId)) {
        setReviewError('待复核项不属于当前比较矩阵，已阻止处置');
        return;
      }
      const noteMap = {
        resolved_reviewed: '用户已在比较矩阵中人工核对来源变更',
        resolved_unchanged: '用户确认原比较内容仍适用',
        dismissed: '用户已忽略此来源变更提示',
      };
      setResolvingIds((prev) => new Set(prev).add(review.id));
      setReviewError(null);
      try {
        const res = await effectiveParseApi.resolvePendingReview({
          reviewId: review.id,
          expectedRevision: review.revision,
          requestId: `resolve_${review.id}_${review.revision}`,
          toStatus,
          note: noteMap[toStatus],
        });
        if (res.status === 'saved' || res.status === 'already_applied') {
          setReviewsRefresh((v) => v + 1);
        } else {
          setReviewError('来源复核处置未被确认；原状态保持，请重试');
        }
      } catch {
        setReviewError('来源复核处置失败；原状态保持，请重试');
      } finally {
        setResolvingIds((prev) => {
          const next = new Set(prev);
          next.delete(review.id);
          return next;
        });
      }
    };

    // 行级归属优先用结构化 comparisonRef.membershipId（跨矩阵/跨目标不串）；旧记录无 ref 时回退论文版本匹配
    const rowReviewList = (row: { id: string; paperVersionId: string | null }) =>
      pendingReviews.filter((r) => r.artifactId === currentMatrixId && (r.comparisonRef ? r.comparisonRef.matrixId === currentMatrixId && r.comparisonRef.membershipId === row.id : r.paperVersionId === row.paperVersionId));

    const cellOf = (membershipId: string, dimensionId: string) =>
      draft.rows.find((r) => r.membershipId === membershipId)?.cells.find((c) => c.dimensionId === dimensionId);
    const conflicts = session.unitConflicts();
    const disabled = readOnly || busy;
    const preset = session.conditionPresetAvailability();
    const presetDisabled = disabled || snapshot.status !== 'ready' || snapshot.saving ||
      snapshot.canRetry || snapshot.unresolvedConflict || Boolean(dimensionLabel || dimensionUnit) ||
      preset.missing.length === 0 || preset.missing.length > preset.available;
    const leftRow = rowView.find((row) => row.id === left);
    const rightRow = rowView.find((row) => row.id === right);
    const pairAllowed = Boolean(leftRow?.paperVersionId && rightRow?.paperVersionId && left !== right && leftRow.paperVersionId !== rightRow.paperVersionId);
    const evidenceById = new Map(evidenceState.items.map((entry) => [entry.id, entry]));
    const evidenceLabel = (id: string): string => {
      const entry = evidenceById.get(id);
      return entry
        ? `${versionLabel(entry.anchor.paper_version_id)} · 第 ${entry.anchor.page_index + 1} 页 · ${entry.anchor.quote || '区域摘录（无识别文字）'}`
        : '已关联摘录 · 详情未载入';
    };
    const selectedIds = (): string[] => {
      if (!evidenceTarget) return [];
      if (evidenceTarget.kind === 'cell') return cellOf(evidenceTarget.membershipId, evidenceTarget.dimensionId)?.evidenceIds ?? [];
      if (evidenceTarget.kind === 'pair-draft') return pairEvidenceIds;
      return draft.assessments.find((a) =>
        (a.leftMembershipId === evidenceTarget.leftMembershipId && a.rightMembershipId === evidenceTarget.rightMembershipId) ||
        (a.rightMembershipId === evidenceTarget.leftMembershipId && a.leftMembershipId === evidenceTarget.rightMembershipId))?.evidenceIds ?? [];
    };
    const targetValid = !evidenceTarget ? false : evidenceTarget.kind === 'cell'
      ? draft.dimensions.some((dimension) => dimension.id === evidenceTarget.dimensionId) && rowView.some((row) => row.id === evidenceTarget.membershipId && row.paperVersionId === evidenceTarget.paperVersionId)
      : rowView.some((row) => row.id === evidenceTarget.leftMembershipId) && rowView.some((row) => row.id === evidenceTarget.rightMembershipId);
    useEffect(() => { if (evidenceTarget && !targetValid) setEvidenceTarget(null); }, [evidenceTarget, targetValid]);
    const matchesVersions = (entry: EvidenceRecord, versions: string[]): boolean => versions.includes(entry.anchor.paper_version_id) &&
      papers.some((paper) => paper.paperVersionId === entry.anchor.paper_version_id && paper.sha256 === entry.anchor.asset_sha256);
    const targetVersions = !evidenceTarget ? [] : evidenceTarget.kind === 'cell'
      ? [evidenceTarget.paperVersionId]
      : rowView.filter((row) => row.id === evidenceTarget.leftMembershipId || row.id === evidenceTarget.rightMembershipId).map((row) => row.paperVersionId ?? '');
    const candidates = targetValid ? evidenceState.items.filter((entry) => matchesVersions(entry, targetVersions)) : [];
    const pairEvidenceValid = pairEvidenceIds.every((id) => {
      const entry = evidenceById.get(id);
      return entry && matchesVersions(entry, [leftRow?.paperVersionId ?? '', rightRow?.paperVersionId ?? '']);
    });

    const chooseEvidence = (entry: EvidenceRecord): void => {
      if (disabled || !evidenceTarget || !candidates.some((candidate) => candidate.id === entry.id) || selectedIds().includes(entry.id) || selectedIds().length >= 100) return;
      if (evidenceTarget.kind === 'cell') {
        session.attachEvidence(evidenceTarget.membershipId, evidenceTarget.paperVersionId, evidenceTarget.dimensionId, entry.id);
      } else if (evidenceTarget.kind === 'pair-draft') {
        setPairEvidenceIds([...pairEvidenceIds, entry.id]);
      } else {
        session.setAssessment(evidenceTarget.leftMembershipId, evidenceTarget.rightMembershipId, { evidenceIds: [...selectedIds(), entry.id] });
      }
    };
    const linkedEvidence = (ids: string[], testPrefix: string, removePrefix: string, detach: (id: string) => void) => (
      <span className="wb-comparison-evidence">
        {ids.map((id) => <span className="wb-comparison-evidence-chip" key={id}>
          <button type="button" data-testid={`${testPrefix}-${id}`} title={`摘录 ${id} · ${evidenceLabel(id)}`} disabled={!onOpenEvidence} onClick={() => onOpenEvidence?.(id)}>{evidenceLabel(id)}</button>
          <button type="button" className="wb-comparison-detach" data-testid={`${removePrefix}-${id}`} aria-label={`解除 ${evidenceLabel(id)} 的关联`} title="只解除比较关联，保留原摘录" disabled={disabled} onClick={() => detach(id)}>×</button>
        </span>)}
      </span>
    );
    const requestRemoveDimension = (id: string): void => {
      const hasContent = draft.rows.some((row) => row.cells.some((cell) => cell.dimensionId === id && (cell.value !== '' || Boolean(cell.unit) || cell.evidenceIds.length > 0)));
      if (hasContent) setRemovingDimension(id);
      else { session.removeDimension(id); setEvidenceTarget(null); }
    };

    const addPair = (): void => {
      if (!pairAllowed || !pairEvidenceValid || !draft.dimensions.length || (pairStatus !== 'uncertain' && !pairReason.trim())) return;
      // The canonical contract requires every assessed membership to have a row.
      for (const id of [left, right]) {
        if (!session.getSnapshot().draft.rows.some((row) => row.membershipId === id)) {
          const row = rowView.find((candidate) => candidate.id === id)!;
          session.setCell(id, row.paperVersionId ?? '', draft.dimensions[0].id, '', null);
        }
      }
      session.setAssessment(left, right, { status: pairStatus, reason: pairReason, evidenceIds: pairEvidenceIds });
      setPairReason(''); setPairStatus('uncertain'); setPairEvidenceIds([]); setEvidenceTarget(null);
    };

    return (
      <section className="wb-comparison" data-testid="comparison-panel" aria-label="结构化文献比较">
        <header className="wb-comparison-head">
          <div>
            <h3>结构化比较</h3>
            <p className="wb-comparison-sub">
              当前研究目标 · 每行绑定一个论文版本，摘录始终关联原件
            </p>
            <details className="wb-comparison-meta"><summary>上下文详情</summary><code>专题 {context.dossierId}<br />目标 {context.goalId}</code></details>
          </div>
          <span className="wb-comparison-badge">用户记录 · 未核验</span>
        </header>

        <label className="wb-comparison-title">
          矩阵标题
          <input
            aria-label="矩阵标题"
            data-testid="comparison-title"
            value={draft.title}
            maxLength={300}
            disabled={readOnly || busy}
            placeholder="例如：读出电子学方案对比"
            onChange={(event) => session.editTitle(event.target.value)}
          />
        </label>

        {recoveryApi&&viewId&&<ComparisonRecovery api={recoveryApi} session={session} viewId={viewId} form={{dimensionLabel,dimensionKind,dimensionUnit,left,right,pairStatus,pairReason,pairEvidenceIds}} formDirty={hasUnrecordedForm} onBlocked={setRecoveryBlocked} onRestoreForm={value=>{setDimensionLabel(value.dimensionLabel);setDimensionKind(value.dimensionKind);setDimensionUnit(value.dimensionUnit);setLeft(value.left);setRight(value.right);setPairStatus(value.pairStatus);setPairReason(value.pairReason);setPairEvidenceIds(value.pairEvidenceIds);}}/>}

        <div className="wb-comparison-toolbar">
          <button type="button" data-testid="comparison-reload" disabled={busy || snapshot.saving} onClick={() => void session.load()}>重新读取</button>
          <button type="button" data-testid="comparison-save" disabled={disabled || snapshot.saving || (!snapshot.dirty && !snapshot.canRetry)} onClick={() => void session.save()}>
            保存比较矩阵
          </button>
          <button type="button" data-testid="comparison-retry" disabled={disabled || snapshot.saving || !snapshot.canRetry} onClick={() => void session.retry()}>
            重试上次保存
          </button>
          <button type="button" data-testid="comparison-discard" disabled={disabled || snapshot.saving || (!snapshot.dirty && !snapshot.unresolvedConflict)} onClick={() => session.discardLocal()}>
            放弃本地输入
          </button>
          <span className="wb-comparison-status" data-testid="comparison-status" role="status">
            {snapshot.record ? `已提交 r${snapshot.record.revision}` : '尚未保存'}
            {snapshot.dirty ? ' · 有未保存输入' : ''}
            {snapshot.message ? ` · ${snapshot.message}` : ''}
            {reviewError ? ` · 复核提示：${reviewError}` : ''}
          </span>
        </div>
        {hasUnrecordedForm && <p className="wb-comparison-hint" data-testid="comparison-form-pending">有待添加的维度或待记录的判断；请先点击添加/记录，再保存。清空对应输入后可放弃这部分内容。</p>}
        {effectiveParseApi && currentMatrixId && <div className="wb-comparison-review-read">
          <button type="button" data-testid="comparison-reviews-refresh" disabled={reviewsLoading || busy} onClick={() => setReviewsRefresh(v => v + 1)}>{reviewsLoading ? '正在读取来源提醒…' : '重新读取来源提醒'}</button>
          {reviewReadError && <p role="alert" data-testid="comparison-reviews-error">{reviewReadError}</p>}
        </div>}

        {readOnly && (
          <p className="wb-comparison-lock" data-testid="comparison-readonly">
            当前为只读：{snapshot.message || '矩阵来自未知结构或恢复态'}。原内容保持，不会被覆盖。
          </p>
        )}

        {snapshot.unresolvedConflict && (
          <section className="wb-comparison-conflict" data-testid="comparison-conflict" aria-label="修订冲突">
            <strong>{snapshot.conflict ? `比较矩阵已在其他窗口更新（r${snapshot.conflict.revision}）` : '比较矩阵存在修订冲突，最新记录暂不可用'}</strong>
            <p>{snapshot.message}</p>
            <p className="wb-comparison-hint">本地输入仍保留在表格中。请先核对，再决定是否采用最新记录。</p>
            <button type="button" data-testid="comparison-adopt" disabled={disabled || snapshot.saving || !snapshot.conflict} onClick={() => session.adoptLatest()}>
              已核对，采用最新记录
            </button>
          </section>
        )}

        {conflicts.length > 0 && (
          <ul className="wb-comparison-warn-list" data-testid="comparison-unit-warnings">
            {conflicts.map((conflict) => (
              <li key={`${conflict.membershipId}-${conflict.dimensionId}`}>
                单位不同：{rowLabel(conflict.membershipId)} 记录为 “{conflict.cellUnit}”，维度单位为 “{conflict.dimensionUnit}”，请人工核对；不自动换算。
              </li>
            ))}
          </ul>
        )}

        <section className="wb-comparison-dimensions" aria-label="比较维度">
          <div className="wb-comparison-section-heading"><h4>比较维度</h4><span>{draft.dimensions.length} / 50 列</span></div>
          <p className="wb-comparison-hint">先确定要比较什么，例如方法、实验条件或延迟指标。列名、类型和单位都可修改。</p>
          <div className="wb-comparison-toolbar">
            <button type="button" disabled={presetDisabled} onClick={() => session.addConditionPreset()}>
              加入条件对照列
            </button>
            {preset.missing.length > preset.available && <small>剩余 {preset.available} 列，加入预设需要 {preset.missing.length} 列。</small>}
            {!preset.missing.length && <small>条件对照列已齐。</small>}
          </div>
          <form className="wb-comparison-dimension-add" onSubmit={(event) => {
            event.preventDefault();
            if (disabled || !dimensionLabel.trim() || draft.dimensions.length >= 50) return;
            session.addDimension({ label: dimensionLabel.trim(), kind: dimensionKind, unit: dimensionUnit.trim() || null });
            setDimensionLabel(''); setDimensionUnit('');
          }}>
            <label>名称<input aria-label="新维度名称" value={dimensionLabel} maxLength={200} disabled={disabled} placeholder="例如：采集延迟" onChange={(e) => setDimensionLabel(e.target.value)} /></label>
            <label>类型<select aria-label="新维度类型" value={dimensionKind} disabled={disabled} onChange={(e) => setDimensionKind(e.target.value as ComparisonDimensionKind)}>{Object.entries(KIND_LABEL).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></label>
            <label>单位（可选）<input aria-label="新维度单位" value={dimensionUnit} maxLength={100} disabled={disabled} placeholder="例如：ms" onChange={(e) => setDimensionUnit(e.target.value)} /></label>
            <button type="submit" data-testid="comparison-dimension-add" disabled={disabled || !dimensionLabel.trim() || draft.dimensions.length >= 50}>添加维度</button>
            <button type="button" className="wb-comparison-quiet" data-testid="comparison-dimension-draft-clear" disabled={disabled || (!dimensionLabel && !dimensionUnit)} onClick={() => { setDimensionLabel(''); setDimensionUnit(''); }}>清空待添加维度</button>
          </form>
          {!draft.dimensions.length && <p className="wb-comparison-hint" data-testid="comparison-dimensions-empty">还没有比较列。添加第一个维度，即可在下方记录每篇论文。</p>}
        </section>

        {removingDimension && draft.dimensions.some((d) => d.id === removingDimension) && <section className="wb-comparison-confirm" role="alertdialog" aria-label="删除比较维度">
          <strong>删除“{draft.dimensions.find((d) => d.id === removingDimension)?.label}”及本列记录？</strong>
          <p>本列含文字、单位或证据关联。确认后将从本地比较矩阵移除；原论文和原摘录会保留。保存前仍可放弃本地输入。</p>
          <button type="button" data-testid="comparison-dimension-remove-cancel" onClick={() => setRemovingDimension(null)}>取消，保留本列</button>
          <button type="button" data-testid="comparison-dimension-remove-confirm" disabled={disabled} onClick={() => { session.removeDimension(removingDimension); setRemovingDimension(null); setEvidenceTarget(null); }}>确认删除本列记录</button>
        </section>}

        {!evidenceApi && <p className="wb-comparison-hint" data-testid="comparison-evidence-unavailable">尚未接入本项目摘录列表，暂不能新增证据关联；已有引用仍可查看来源或解除关联。</p>}

        <div className="wb-comparison-grid-wrap">
          <table className="wb-comparison-grid">
            <thead>
              <tr>
                <th scope="col">论文版本</th>
                {draft.dimensions.map((dimension) => (
                  <th scope="col" key={dimension.id} data-testid={`comparison-column-${dimension.id}`}>
                    <input className="wb-comparison-dim-label" aria-label={`${dimension.label || '未命名维度'} 名称`} data-testid={`comparison-dimension-label-${dimension.id}`} value={dimension.label} maxLength={200} disabled={disabled} onChange={(e) => session.updateDimension(dimension.id, { label: e.target.value })} />
                    <label className="wb-comparison-dim-kind">类型 <select aria-label={`${dimension.label || '未命名维度'} 类型`} data-testid={`comparison-dimension-kind-${dimension.id}`} value={dimension.kind} disabled={disabled} onChange={(e) => session.updateDimension(dimension.id, { kind: e.target.value as ComparisonDimensionKind })}>{Object.entries(KIND_LABEL).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></label>
                    <label className="wb-comparison-dim-unit">单位 <input aria-label={`${dimension.label || '未命名维度'} 维度单位`} data-testid={`comparison-dimension-unit-${dimension.id}`} value={dimension.unit ?? ''} maxLength={100} disabled={disabled} placeholder="无" onChange={(e) => session.updateDimension(dimension.id, { unit: e.target.value || null })} /></label>
                    {dimension.unit && <span className="wb-comparison-dim-summary">单位 {dimension.unit}</span>}
                    <button type="button" className="wb-comparison-quiet" data-testid={`comparison-dimension-remove-${dimension.id}`} disabled={disabled} onClick={() => requestRemoveDimension(dimension.id)}>删除列</button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rowView.map((row) => (
                <tr key={row.id} data-testid={`comparison-row-${row.id}`}>
                  <th scope="row">
                    <span className="wb-comparison-paper" title={versionLabel(row.paperVersionId ?? '')}>{versionLabel(row.paperVersionId ?? '')}</span>
                    <span className="wb-comparison-membership" title={`成员关系 ${row.id} · 论文版本 ${row.paperVersionId ?? ''}`}>版本已绑定</span>
                    {rowReviewList(row).map((rev) => (
                      <div key={rev.id} className="wb-comparison-row-review-bar" data-testid={`comparison-row-review-${row.id}`}>
                        <span className="wb-comparison-row-pending" data-testid={`comparison-row-pending-${row.id}`}>
                          来源待复核{rev.changedPages.length ? ` · 第 ${rev.changedPages.map((p) => p + 1).join(',')} 页` : (rev.impact === 'undetermined' ? ' · 影响未定' : '')}
                        </span>
                        <div className="wb-comparison-row-review-reason" title={rev.reason}>{rev.reason}</div>
                        <div className="wb-comparison-row-review-sources" data-testid={`comparison-row-sources-${row.id}`} title={rev.comparisonRef ? `证据 ${rev.comparisonRef.evidenceIds.length} 条 · 维度 ${rev.comparisonRef.dimensionIds.join(',') || '无'} · 解析 ${rev.comparisonRef.parseRevisionId ?? '未知'}` : '旧记录：无结构化来源引用'}>
                          {rev.comparisonRef
                            ? `来源：证据 ${rev.comparisonRef.evidenceIds.length} 条（维度 ${rev.comparisonRef.dimensionIds.join(', ') || '无'}）· 解析修订 ${String(rev.comparisonRef.parseRevisionId ?? '').slice(0, 18)}`
                            : '来源：旧记录（无结构化引用）'}
                        </div>
                        <div className="wb-comparison-row-review-actions">
                          <button type="button" className="wb-comparison-quiet" data-testid={`comparison-row-resolve-${row.id}`} disabled={disabled || reviewsLoading || Boolean(reviewReadError) || resolvingIds.has(rev.id)} onClick={() => void handleResolveReview(rev, 'resolved_reviewed')}>已核对</button>
                          <button type="button" className="wb-comparison-quiet" data-testid={`comparison-row-unchanged-${row.id}`} disabled={disabled || reviewsLoading || Boolean(reviewReadError) || resolvingIds.has(rev.id)} onClick={() => void handleResolveReview(rev, 'resolved_unchanged')}>原内容适用</button>
                          <button type="button" className="wb-comparison-quiet" data-testid={`comparison-row-dismiss-${row.id}`} disabled={disabled || reviewsLoading || Boolean(reviewReadError) || resolvingIds.has(rev.id)} onClick={() => void handleResolveReview(rev, 'dismissed')}>忽略</button>
                        </div>
                      </div>
                    ))}
                  </th>
                  {draft.dimensions.map((dimension) => {
                    const cell = cellOf(row.id, dimension.id);
                    const empty = !cell || (cell.value === '' && cell.evidenceIds.length === 0);
                    return (
                      <td key={dimension.id}>
                        <input
                          aria-label={`${versionLabel(row.paperVersionId ?? '')} · ${dimension.label}`}
                          data-testid={`comparison-cell-${row.id}-${dimension.id}`}
                          value={cell?.value ?? ''}
                          maxLength={10000}
                          disabled={readOnly || busy}
                          placeholder="未记录"
                          onChange={(event) => session.setCell(row.id, row.paperVersionId ?? '', dimension.id, event.target.value, cell?.unit ?? dimension.unit)}
                        />
                        {empty && <span className="wb-comparison-empty" data-testid={`comparison-empty-${row.id}-${dimension.id}`}>未记录</span>}
                        <input
                          aria-label={`${versionLabel(row.paperVersionId ?? '')} · ${dimension.label} 单位`}
                          data-testid={`comparison-cell-unit-${row.id}-${dimension.id}`}
                          className="wb-comparison-cell-unit"
                          value={cell?.unit ?? ''}
                          maxLength={100}
                          disabled={readOnly || busy}
                          placeholder={dimension.unit ? `单位 ${dimension.unit}` : '单位'}
                          onChange={(event) => session.setCell(row.id, row.paperVersionId ?? '', dimension.id, cell?.value ?? '', event.target.value || null)}
                        />
                        {linkedEvidence(cell?.evidenceIds ?? [], 'comparison-evidence', `comparison-evidence-detach-${row.id}-${dimension.id}`, (id) => session.detachEvidence(row.id, dimension.id, id))}
                        <button type="button" className="wb-comparison-quiet" data-testid={`comparison-evidence-add-${row.id}-${dimension.id}`} disabled={disabled || !evidenceApi} onClick={() => setEvidenceTarget({ kind: 'cell', membershipId: row.id, paperVersionId: row.paperVersionId ?? '', dimensionId: dimension.id })}>关联摘录</button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {evidenceTarget && <section className="wb-comparison-evidence-picker" data-testid="comparison-evidence-picker" aria-label="选择来源摘录">
          <div className="wb-comparison-section-heading"><h4>{evidenceTarget.kind === 'cell' ? `${rowLabel(evidenceTarget.membershipId)} · 选择摘录` : '为两篇论文的判断选择摘录'}</h4><button type="button" className="wb-comparison-quiet" onClick={() => setEvidenceTarget(null)}>完成选择</button></div>
          <p className="wb-comparison-hint">只列出所选论文版本且原件摘要一致的本机摘录。关联只建立引用，不复制或改写原摘录。</p>
          <div className="wb-comparison-evidence-tools"><span role="status" data-testid="comparison-evidence-load-status">{evidenceState.status === 'loading' ? '正在读取来源摘录…' : evidenceState.status === 'error' ? '读取摘录失败，已有输入仍保留，请重试。' : evidenceState.status === 'unavailable' ? '尚未接入摘录列表。' : `找到 ${candidates.length} 条匹配摘录`}</span><button type="button" className="wb-comparison-quiet" data-testid="comparison-evidence-refresh" disabled={!evidenceApi || evidenceState.status === 'loading'} onClick={() => setEvidenceRevision((n) => n + 1)}>刷新摘录</button></div>
          {evidenceState.status === 'ready' && !candidates.length && <p className="wb-comparison-hint" data-testid="comparison-evidence-empty">该原件版本暂无匹配摘录。请先在阅读器摘录文字或区域，再刷新列表。</p>}
          <ul className="wb-comparison-evidence-options">{candidates.map((entry) => <li key={entry.id} title={`摘录 ${entry.id}`}><div><strong>{versionLabel(entry.anchor.paper_version_id)} · 第 {entry.anchor.page_index + 1} 页</strong><p>{entry.anchor.quote || '区域摘录（无识别文字）'}</p></div><button type="button" data-testid={`comparison-evidence-select-${entry.id}`} disabled={disabled || selectedIds().includes(entry.id) || selectedIds().length >= 100} onClick={() => chooseEvidence(entry)}>{selectedIds().includes(entry.id) ? '已关联' : '关联此摘录'}</button></li>)}</ul>
          {selectedIds().length >= 100 && <p className="wb-comparison-hint">此处已关联 100 条摘录，请先解除不需要的关联。</p>}
        </section>}

        <section className="wb-comparison-pairs" aria-label="成对可比性">
          <h4>成对可比性（用户判断，未核验）</h4>
          <p className="wb-comparison-hint">
            可比/不可比必须写明理由；不同单位或条件只提示人工核对，系统不换算、不排序、不给出优劣结论。
          </p>
          <div className="wb-comparison-pair-add">
            <label>
              左
              <select aria-label="左侧论文" data-testid="comparison-pair-left" value={left} disabled={readOnly || busy} onChange={(e) => { setLeft(e.target.value); setPairEvidenceIds([]); setEvidenceTarget(null); }}>
                <option value="">选择版本</option>
                {rowView.map((row) => <option key={row.id} value={row.id}>{versionLabel(row.paperVersionId ?? '')}</option>)}
              </select>
            </label>
            <label>
              右
              <select aria-label="右侧论文" data-testid="comparison-pair-right" value={right} disabled={readOnly || busy} onChange={(e) => { setRight(e.target.value); setPairEvidenceIds([]); setEvidenceTarget(null); }}>
                <option value="">选择版本</option>
                {rowView.map((row) => <option key={row.id} value={row.id}>{row.id === left ? `${versionLabel(row.paperVersionId ?? '')}（不可自比）` : versionLabel(row.paperVersionId ?? '')}</option>)}
              </select>
            </label>
            <label>
              判断
              <select aria-label="可比性判断" data-testid="comparison-pair-status" value={pairStatus} disabled={readOnly || busy} onChange={(e) => setPairStatus(e.target.value as ComparabilityAssessment['status'])}>
                <option value="uncertain">待核对</option>
                <option value="comparable">可比</option>
                <option value="not_comparable">不可比</option>
              </select>
            </label>
            <label className="wb-comparison-pair-reason">
              理由
              <input aria-label="可比性理由" data-testid="comparison-pair-reason" value={pairReason} maxLength={4000} disabled={readOnly || busy} onChange={(e) => setPairReason(e.target.value)} placeholder="例如：同一任务、同一测量口径" />
            </label>
            <button type="button" className="wb-comparison-quiet" data-testid="comparison-pair-evidence-add" disabled={disabled || !evidenceApi || !pairAllowed} onClick={() => setEvidenceTarget({ kind: 'pair-draft', leftMembershipId: left, rightMembershipId: right })}>选择判断证据</button>
            <button type="button" data-testid="comparison-pair-add" disabled={disabled || !pairAllowed || !pairEvidenceValid || !draft.dimensions.length || (pairStatus !== 'uncertain' && !pairReason.trim())} onClick={addPair}>
              记录判断
            </button>
            <button type="button" className="wb-comparison-quiet" data-testid="comparison-pair-draft-clear" disabled={disabled || (!pairReason && !pairEvidenceIds.length && pairStatus === 'uncertain')} onClick={() => { setPairReason(''); setPairStatus('uncertain'); setPairEvidenceIds([]); setEvidenceTarget(null); }}>清空待记录判断</button>
          </div>
          {linkedEvidence(pairEvidenceIds, 'comparison-pair-draft-evidence', 'comparison-pair-draft-evidence-detach', (id) => setPairEvidenceIds((ids) => ids.filter((existing) => existing !== id)))}
          {!pairEvidenceValid && <p className="wb-comparison-hint" data-testid="comparison-pair-evidence-invalid">所选摘录正在重读或已与论文版本/原件不一致；请刷新核对，必要时解除后重新选择。待记录内容仍保留。</p>}
          {!draft.dimensions.length && <p className="wb-comparison-hint">请先添加至少一个比较维度，再记录两篇论文的判断。</p>}

          <ul className="wb-comparison-pair-list">
            {draft.assessments.map((assessment) => (
              <li key={`${assessment.leftMembershipId}-${assessment.rightMembershipId}`} data-testid={`comparison-assessment-${assessment.leftMembershipId}-${assessment.rightMembershipId}`}>
                <span className="wb-comparison-pair-names">
                  {rowLabel(assessment.leftMembershipId)} ↔ {rowLabel(assessment.rightMembershipId)}
                </span>
                <span className={`wb-comparison-pair-status is-${assessment.status}`}>{STATUS_LABEL[assessment.status]}</span>
                <span className="wb-comparison-pair-text">{assessment.reason || '（未写理由）'}</span>
                {linkedEvidence(assessment.evidenceIds, 'comparison-pair-evidence', `comparison-pair-evidence-detach-${assessment.leftMembershipId}-${assessment.rightMembershipId}`, (id) => session.setAssessment(assessment.leftMembershipId, assessment.rightMembershipId, { evidenceIds: assessment.evidenceIds.filter((existing) => existing !== id) }))}
                <button type="button" className="wb-comparison-quiet" data-testid={`comparison-pair-evidence-add-${assessment.leftMembershipId}-${assessment.rightMembershipId}`} disabled={disabled || !evidenceApi} onClick={() => setEvidenceTarget({ kind: 'pair', leftMembershipId: assessment.leftMembershipId, rightMembershipId: assessment.rightMembershipId })}>关联摘录</button>
                <button
                  type="button"
                  className="wb-comparison-quiet"
                  data-testid={`comparison-pair-remove-${assessment.leftMembershipId}-${assessment.rightMembershipId}`}
                  disabled={readOnly || busy}
                  onClick={() => session.removeAssessment(assessment.leftMembershipId, assessment.rightMembershipId)}
                >
                  删除
                </button>
              </li>
            ))}
            {draft.assessments.length === 0 && <li className="wb-comparison-hint">尚未记录任何成对判断。</li>}
          </ul>
        </section>

        <footer className="wb-comparison-foot">
          <p>{recoveryApi&&viewId?'恢复稿写盘状态见上方；“恢复稿已写盘”不等于正式提交。重开后可明确恢复输入，保存失败或冲突仍需处理。':'未提交输入只保留在本窗口，尚未接入恢复日记；请及时保存。'}</p>
        </footer>
      </section>
    );
  },
);

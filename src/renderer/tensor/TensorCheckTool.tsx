import{useToolCompositionGuard}from'../workbench/useToolCompositionGuard';
/** 轨道 Z：公式张量 Shape 与候选代码核对工作台（画布可重复实例）。
 * 严禁使用 eval / new Function 执行外部输入代码；
 * 显式区分未运行候选与参考实现验证状态；
 * 支持多视图实例独立草稿，提供纯 TS 小样本数值探针与反例诊断；
 * 支持明确动作插入独立笔记，严禁静默篡改笔记库。 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ToolViewInstance, ViewCommand } from '../../shared/workspace';
import type { PaperAsset } from '../../shared/workspace-api';
import type { TemplateKind, VerificationStatus } from '../../shared/tensor-check-api';
import {
  deriveMatMul,
  deriveElementwiseBroadcast,
  deriveReductionSum,
  runNumericalReferenceProbe,
  type TensorDerivationResult,
  type NumericalProbeResult
} from '../../main/tensor/TensorShapeEngine';
import { TensorCheckSession } from './TensorCheckSession';
import {
  TENSOR_FORM_DEFAULTS,
  adoptDraftPaper,
  adoptDraftVerification,
  emptyTensorInsertDraft,
  emptyTensorTarget,
  encodeTensorDraft,
  readTensorDraft,
  tensorChangedFields,
  tensorFormSignature,
  tensorProbeSignature,
  type TensorDraft,
  type TensorDraftRead,
  type TensorDraftV2,
  type TensorFormValues,
  type TensorInsertDraft,
  type TensorTargetMode,
  type TensorTargetSelection,
  type TensorVerification,
} from './tensor-form';
import {
  buildTensorNoteSaveRequest,
  type TensorNotePayload,
  type TensorNoteResult,
  type TensorNoteTarget,
} from './tensor-note-insert';
import './tensor-check.css';
import {RecoveryDraftCopy} from './RecoveryDraftCopy';

interface TensorCheckLocal {
  active_tab: 'workbench' | 'list';
  selected_check_id: string | null;
  paper_version_id: string | null;
  scroll_left: number;
  scroll_top: number;
}

function readLocal(raw: unknown): TensorCheckLocal {
  const v = raw as Partial<TensorCheckLocal>;
  return {
    active_tab: v.active_tab === 'list' ? 'list' : 'workbench',
    selected_check_id: typeof v.selected_check_id === 'string' ? v.selected_check_id : null,
    paper_version_id: typeof v.paper_version_id === 'string' ? v.paper_version_id : null,
    scroll_left: Number(v.scroll_left ?? 0) || 0,
    scroll_top: Number(v.scroll_top ?? 0) || 0
  };
}

export interface TensorPersistence {
  status: 'loading' | 'saved' | 'saving' | 'error' | 'conflict' | 'read_only' | 'closing';
  pending: number;
}

/** 恢复稿的脏态键：表单、目标、编辑代次、验证标记、插入请求状态都参与。 */
function tensorDraftKey(input: {
  signature: string;
  target: TensorTargetSelection;
  editGeneration: number;
  verification: TensorVerification;
  insert: TensorInsertDraft;
}): string {
  return JSON.stringify([
    input.signature,
    input.target.mode,
    input.target.noteId,
    input.editGeneration,
    input.verification.status,
    input.verification.summary,
    input.verification.signature,
    input.insert.status,
    input.insert.requestId,
    input.insert.receiptNoteId,
  ]);
}

function insertRequiresResolution(status: TensorInsertDraft['status']): boolean {
  return status === 'prepared' || status === 'ack_unconfirmed';
}

/** 参数对象的键顺序不参与语义比较；规范实体读回后仍应逐字段相等。 */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    return `{${Object.keys(source)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(source[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export function TensorCheckTool({
  view,
  papers,
  session,
  onCommand,
  onInsertNote,
  noteTargets,
  persistence,
  onPersist
}: {
  view: ToolViewInstance;
  papers: readonly PaperAsset[];
  session: TensorCheckSession;
  onCommand: (action: ViewCommand) => boolean;
  /** 插入笔记的生产边界：论文身份与回执由它各自把关，组件不自行编造成功 */
  onInsertNote?: (payload: TensorNotePayload) => Promise<TensorNoteResult>;
  /** 可明确选择的既有笔记；为空时只允许新建独立笔记 */
  noteTargets?: readonly TensorNoteTarget[];
  /** 工作区的落盘状态；缺省时组件只敢说"已写入视图状态"，不谎称已落盘 */
  persistence?: TensorPersistence;
  /** 宿主实际 flush：本代恢复稿确认落盘后才能发送造成规范写入的请求 */
  onPersist?: () => Promise<void>;
}) {
 const composition=useToolCompositionGuard(session,view.view_id);
  const store = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const local = readLocal(view.local_state);
  const [mirror, setMirror] = useState(local);

  useEffect(() => {
    setMirror(local);
  }, [view.local_state]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // —— 逐视图草稿：本视图已落盘的表单优先，其次才是默认值 ——
  const availablePapers = useMemo(() => papers.map((p) => p.paperVersionId), [papers]);
  const draftRead = useRef<TensorDraftRead>(
    readTensorDraft((view.local_state as Record<string, unknown> | null)?.draft),
  ).current;
  const restoredDraft = draftRead.kind === 'ok' ? draftRead.draft : null;
  const readOnlyDraft = draftRead.kind === 'invalid' || draftRead.kind === 'read_only';
  const seed = useMemo<TensorFormValues>(() => {
    const base = restoredDraft ? restoredDraft.fields : TENSOR_FORM_DEFAULTS;
    const adopted = adoptDraftPaper(base.paperVersionId, availablePapers);
    // 既有草稿的来源论文不在了：留空让用户重选，绝不回落到第一篇。
    const paper = adopted.paperVersionId || (restoredDraft ? '' : availablePapers[0] ?? '');
    return { ...base, paperVersionId: paper };
    // 只在挂载时决定初始表单；后续资料变化由用户选择驱动
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const seedTarget = restoredDraft?.target ?? emptyTensorTarget();
  const seedInsert = restoredDraft?.insert ?? emptyTensorInsertDraft();
  const seedGeneration = restoredDraft?.editGeneration ?? 0;
  const seedProbe = tensorProbeSignature(seed);
  const seedVerification: { verification: TensorVerification; downgraded: boolean } = restoredDraft
    ? adoptDraftVerification(restoredDraft, seedProbe)
    : { verification: { status: 'unrun_candidate', summary: '', signature: null }, downgraded: false };

  const [paperVersionId, setPaperVersionId] = useState(seed.paperVersionId);
  const [name, setName] = useState(seed.name);
  const [formulaLatex, setFormulaLatex] = useState(seed.formulaLatex);
  const [pageIndex, setPageIndex] = useState(seed.pageIndex);
  const [quote, setQuote] = useState(seed.quote);
  const [note, setNote] = useState(seed.note);
  const [targetMode, setTargetMode] = useState<TensorTargetMode>(seedTarget.mode);
  const [targetNoteId, setTargetNoteId] = useState(seedTarget.noteId ?? '');
  const [insertDraft, setInsertDraft] = useState<TensorInsertDraft>(seedInsert);
  const [editGeneration, setEditGeneration] = useState(seedGeneration);
  const editGenerationRef = useRef(seedGeneration);
  const submitSeqRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // 工具可能先于论文列表挂载：列表到达后一次性恢复恢复稿记录的论文，不改用户之后的选择。
  const restoredPaperApplied = useRef(false);
  useEffect(() => {
    if (restoredPaperApplied.current || !restoredDraft) return;
    if (!availablePapers.length) return;
    restoredPaperApplied.current = true;
    if (!paperVersionId && availablePapers.includes(restoredDraft.fields.paperVersionId)) {
      setPaperVersionId(restoredDraft.fields.paperVersionId);
    }
  }, [availablePapers, paperVersionId, restoredDraft]);
  const availableNoteTargets = useMemo(
    () => (noteTargets ?? []).filter(target => target.paperVersionId === paperVersionId),
    [noteTargets, paperVersionId],
  );
  const selectedTargetNote = useMemo(
    () => (targetMode === 'existing' && targetNoteId
      ? availableNoteTargets.find(target => target.noteId === targetNoteId) ?? null
      : null),
    [availableNoteTargets, targetMode, targetNoteId],
  );
  const targetUnavailable = targetMode === 'existing' && !selectedTargetNote;

  // 模板类型与参数
  const [templateKind, setTemplateKind] = useState<TemplateKind>(seed.templateKind);
  const [matmulShapeA, setMatmulShapeA] = useState(seed.matmulShapeA);
  const [matmulShapeB, setMatmulShapeB] = useState(seed.matmulShapeB); // 故意预设一个需要转置或核对的形状
  const [broadcastShapeA, setBroadcastShapeA] = useState(seed.broadcastShapeA);
  const [broadcastShapeB, setBroadcastShapeB] = useState(seed.broadcastShapeB);
  const [broadcastOp, setBroadcastOp] = useState(seed.broadcastOp);
  const [reductionShapeA, setReductionShapeA] = useState(seed.reductionShapeA);
  const [reductionAxes, setReductionAxes] = useState(seed.reductionAxes);
  const [reductionKeepdims, setReductionKeepdims] = useState(seed.reductionKeepdims);

  // 数值参考探针与核对状态
  const [probeResult, setProbeResult] = useState<NumericalProbeResult | null>(null);
  const [executionStatus, setExecutionStatus] = useState<VerificationStatus>(seedVerification.verification.status);
  const [probeSummary, setProbeSummary] = useState(seedVerification.verification.summary);
  // 该验证标记对应的探针签名；来源/形状一变就作废
  const [verifiedFor, setVerifiedFor] = useState<string | null>(seedVerification.verification.signature);

  const values: TensorFormValues = {
    paperVersionId,
    name,
    formulaLatex,
    pageIndex,
    quote,
    note,
    templateKind,
    matmulShapeA,
    matmulShapeB,
    broadcastShapeA,
    broadcastShapeB,
    broadcastOp,
    reductionShapeA,
    reductionAxes,
    reductionKeepdims
  };
  const signature = tensorFormSignature(values);
  const probeSignature = tensorProbeSignature(values);
  const verification: TensorVerification = {
    status: executionStatus,
    summary: probeSummary,
    signature: verifiedFor,
  };
  const targetSelection: TensorTargetSelection = {
    mode: targetMode,
    noteId: targetMode === 'existing' ? targetNoteId || null : null,
  };
  const draftKey = tensorDraftKey({ signature, target: targetSelection, editGeneration, verification, insert: insertDraft });

  // 基准 = 最后一次确认落盘的恢复稿；新实例以种子值为基准，所以不脏。
  const persisted = useRef<{ signature: string; values: TensorFormValues }>({
    signature: tensorFormSignature(seed),
    values: seed
  });
  const persistedKey = useRef<string>(
    tensorDraftKey({
      signature: tensorFormSignature(seed),
      target: seedTarget,
      editGeneration: seedGeneration,
      verification: seedVerification.verification,
      insert: seedInsert,
    }),
  );
  const lastWritten = useRef<{
    key: string;
    serial: number;
    signature: string;
    values: TensorFormValues;
    draft: TensorDraftV2;
  } | null>(null);
  const [pendingWrite, setPendingWrite] = useState(false);
  const [insertBusy, setInsertBusy] = useState(false);
  const latestRef = useRef({
    values,
    verification,
    target: targetSelection,
    editGeneration,
    insert: insertDraft,
  });
  latestRef.current = { values, verification, target: targetSelection, editGeneration, insert: insertDraft };

  const dirty = draftKey !== persistedKey.current;
  const changed = tensorChangedFields(values, persisted.current.values);
  const appliedDraft = (view.local_state as Record<string, unknown> | null)?.draft;
  const appliedDraftKey = appliedDraft === undefined ? null : JSON.stringify(appliedDraft);

  const localStateRef = useRef<Record<string, unknown>>({});
  const writeSerial = useRef(0);
  useEffect(() => {
    localStateRef.current = (view.local_state as Record<string, unknown> | null) ?? {};
  }, [view.local_state]);

  // 恢复草稿的三种结果都要有明确出口：ok 显示输入；invalid/read_only 走只读原稿视图。
  useEffect(() => {
    if (readOnlyDraft) return;
    if (!restoredDraft) return;
    const dropped = adoptDraftPaper(restoredDraft.fields.paperVersionId, availablePapers).dropped;
    const pending = insertRequiresResolution(restoredDraft.insert.status);
    if (pending) {
      setNotice(
        `发现未完成的插入请求（${restoredDraft.insert.requestId}，状态 ${restoredDraft.insert.status}）。` +
          '恢复只显示输入，不会自动发送；请检查原目标后点击「重试原请求」。',
      );
    } else if (dropped) {
      setNotice('已恢复本视图上次未提交的输入；原草稿的论文不在当前资料中，请重新选择论文版本后再保存或插入笔记。');
    } else if (draftRead.kind === 'ok' && draftRead.originVersion === 1) {
      setNotice('已恢复旧版草稿；旧稿没有记录插入目标，请明确选择「新建」或已有笔记后再插入。');
    } else {
      setNotice('已恢复本视图上次未提交的输入。');
    }
    if (restoredDraft.target.mode === 'existing' && !(noteTargets ?? []).some((target) => target.noteId === restoredDraft.target.noteId)) {
      setError('原插入目标当前不可用；目标 ID 与原请求已保留，未降级为新建笔记。请重新选择目标或核对后再操作。');
    } else if (seedVerification.downgraded) {
      setError('已恢复表单，但原「验证通过」标记对应的论文或形状已不同，已降为候选未运行；请重新运行参考探针。');
    }
    // 只在挂载时提示一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const makeDraft = useCallback(
    (snapshot: {
      values: TensorFormValues;
      verification: TensorVerification;
      target: TensorTargetSelection;
      editGeneration: number;
      insert: TensorInsertDraft;
    }) => {
      const paper = papers.find((item) => item.paperVersionId === snapshot.values.paperVersionId);
      const pageNumber = Number(snapshot.values.pageIndex);
      return encodeTensorDraft(snapshot.values, snapshot.verification, new Date().toISOString(), {
        source: {
          paperVersionId: snapshot.values.paperVersionId,
          assetSha256: paper?.sha256 ?? '',
          pageIndex: Number.isInteger(pageNumber) && pageNumber >= 0 ? pageNumber : null,
        },
        target: snapshot.target,
        editGeneration: snapshot.editGeneration,
        insert: snapshot.insert,
        pendingCheck: null,
      });
    },
    [papers],
  );

  const applyDraft = useCallback(
    (draft: TensorDraftV2, key: string, snapshotSignature: string, snapshotValues: TensorFormValues): boolean => {
      const base = {
        ...localStateRef.current,
        ...((view.local_state as Record<string, unknown> | null) ?? {}),
      };
      const next = { ...base, paper_version_id: draft.fields.paperVersionId || null, draft };
      const serial = ++writeSerial.current;
      if (!onCommand({ type: 'UpdateViewState', view_id: view.view_id, local_state: next })) {
        lastWritten.current = null;
        setPendingWrite(false);
        setError('草稿未能写入视图状态（工作区可能只读或布局版本冲突），输入仍保留在本窗口，请不要关闭。');
        return false;
      }
      localStateRef.current = next;
      lastWritten.current = {
        key,
        serial,
        signature: snapshotSignature,
        values: snapshotValues,
        draft,
      };
      setPendingWrite(true);
      return true;
    },
    [onCommand, view.view_id, view.local_state],
  );

  const writeDraft = useCallback(() => {
    if (draftKey === persistedKey.current) return;
    const snapshot = latestRef.current;
    const snapshotSignature = tensorFormSignature(snapshot.values);
    const key = tensorDraftKey({
      signature: snapshotSignature,
      target: snapshot.target,
      editGeneration: snapshot.editGeneration,
      verification: snapshot.verification,
      insert: snapshot.insert,
    });
    if (key === persistedKey.current) return;
    let draft: TensorDraftV2;
    try {
      draft = makeDraft(snapshot);
    } catch (e) {
      setError(`草稿无法安全写入：${String((e as Error)?.message ?? e)}；输入仍保留在本窗口。`);
      return;
    }
    applyDraft(draft, key, snapshotSignature, snapshot.values);
  }, [draftKey, makeDraft, applyDraft]);

  /**
   * 本代恢复稿写入 → 宿主 flush 确认 → 才允许调用 saveNote。
   * 没有 onPersist 且确实有未落盘改动时，明确拒绝发送，不做 quiet fallback。
   */
  const ensureDraftFlushed = useCallback(
    async (insertOverride?: TensorInsertDraft): Promise<{ ok: boolean; reason?: string }> => {
      const snapshot = { ...latestRef.current, insert: insertOverride ?? latestRef.current.insert };
      const snapshotSignature = tensorFormSignature(snapshot.values);
      const key = tensorDraftKey({
        signature: snapshotSignature,
        target: snapshot.target,
        editGeneration: snapshot.editGeneration,
        verification: snapshot.verification,
        insert: snapshot.insert,
      });
      if (key === persistedKey.current) return { ok: true };
      if (!onPersist) {
        return {
          ok: false,
          reason: '宿主未提供恢复稿 flush 入口；为避免“规范已写、原请求未落盘”的崩溃窗口，本次未发送。',
        };
      }
      let draft: TensorDraftV2;
      try {
        draft = makeDraft(snapshot);
      } catch (e) {
        return { ok: false, reason: `恢复稿无法写入：${String((e as Error)?.message ?? e)}` };
      }
      if (!applyDraft(draft, key, snapshotSignature, snapshot.values)) {
        return { ok: false, reason: '恢复稿写入视图状态失败（只读或布局冲突），本次未发送。' };
      }
      try {
        await onPersist();
      } catch (e) {
        return {
          ok: false,
          reason: `工作区未确认本次恢复稿落盘，本次未发送：${String((e as Error)?.message ?? e)}`,
        };
      }
      persisted.current = { signature: snapshotSignature, values: snapshot.values };
      if (!lastWritten.current || lastWritten.current.key === key) {
        persistedKey.current = key;
        lastWritten.current = null;
        setPendingWrite(false);
      }
      return { ok: true };
    },
    [applyDraft, makeDraft, onPersist],
  );

  // 输入停止 400ms 后把恢复稿写进本视图状态；同一份内容不重复提交。
  useEffect(() => {
    if (!dirty) return;
    if (lastWritten.current?.key === draftKey) return;
    const timer = setTimeout(() => writeDraft(), 400);
    return () => clearTimeout(timer);
  }, [draftKey, dirty, writeDraft]);

  // 只有「视图里已经是这份草稿」且工作区报告已保存，才算落盘；否则一律不写"草稿已保存"。
  useEffect(() => {
    const written = lastWritten.current;
    if (!pendingWrite || !written) return;
    if (appliedDraftKey !== JSON.stringify(written.draft)) return;
    if (!persistence) return;
    if (persistence.status === 'saved' && persistence.pending === 0) {
      persisted.current = { signature: written.signature, values: written.values };
      persistedKey.current = written.key;
      if (lastWritten.current === written) {
        lastWritten.current = null;
        setPendingWrite(false);
      }
      return;
    }
    if (persistence.status === 'error' || persistence.status === 'conflict' || persistence.status === 'read_only') {
      lastWritten.current = null;
      setPendingWrite(false);
      setError(
        `草稿尚未确认落盘（${
          persistence.status === 'read_only' ? '工作区只读' : persistence.status === 'conflict' ? '布局版本冲突' : '保存失败'
        }），输入仍保留；请重试写入草稿或先解决冲突。`,
      );
    }
  }, [pendingWrite, appliedDraftKey, persistence?.status, persistence?.pending]);

  // 关闭门禁：改过未落盘、正在插入、或恢复出的原请求仍待核对时都拦。
  const insertPending = insertRequiresResolution(insertDraft.status);
  useLayoutEffect(() => {
    session.setFormDirty(view.view_id, dirty || pendingWrite || insertBusy || insertPending);
  }, [session, view.view_id, dirty, pendingWrite, insertBusy, insertPending]);

  useEffect(() => () => session.setFormDirty(view.view_id, false), [session, view.view_id]);

  useEffect(() => {
    void session.refresh();
  }, [session]);

  useLayoutEffect(() => {
    if (scrollRef.current && store.status !== 'loading') {
      scrollRef.current.scrollLeft = mirror.scroll_left;
      scrollRef.current.scrollTop = mirror.scroll_top;
    }
  }, [view.view_id, store.status]);

  function patch(value: Partial<TensorCheckLocal>) {
    const base = {
      ...localStateRef.current,
      ...((view.local_state as Record<string, unknown> | null) ?? {}),
    };
    const localPatch = { ...mirror, ...value };
    const next = { ...base, ...localPatch };
    if (JSON.stringify(next) === JSON.stringify(base)) return;
    if (!onCommand({ type: 'UpdateViewState', view_id: view.view_id, local_state: next })) {
      setError('面板状态回写未成功，请保留窗口并重试。');
    } else {
      localStateRef.current = next;
      setMirror(readLocal(next));
    }
  }

  function bumpEditGeneration() {
    editGenerationRef.current += 1;
    setEditGeneration(editGenerationRef.current);
  }

  // 纯函数实时推导 Shape 与候选代码
  let derivation: TensorDerivationResult;
  const parsedAxes = reductionAxes
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n));
  if (templateKind === 'matmul') {
    derivation = deriveMatMul(matmulShapeA, matmulShapeB);
  } else if (templateKind === 'elementwise_broadcast') {
    derivation = deriveElementwiseBroadcast(broadcastShapeA, broadcastShapeB, broadcastOp as '+' | '-' | '*' | '/');
  } else {
    derivation = deriveReductionSum(reductionShapeA, parsedAxes, reductionKeepdims);
  }

  // 参数变动时重置探针状态
  // 改参数或换论文：旧的数值结果与验证标记一律作废，不许借用上一次（或另一篇论文）的结论。
  function handleParamChange(fn: () => void) {
    fn();
    bumpEditGeneration();
    setProbeResult(null);
    setProbeSummary('');
    setExecutionStatus('unrun_candidate');
    setVerifiedFor(null);
    setNotice('');
    setError('');
  }

  // 运行纯 TS 数值探针（真实绑定输入形状，绝不使用 eval/new Function）
  function handleRunReferenceProbe() {
    setError('');
    setNotice('');
    const params =
      templateKind === 'matmul'
        ? { shapeA: matmulShapeA, shapeB: matmulShapeB }
        : templateKind === 'elementwise_broadcast'
        ? { shapeA: broadcastShapeA, shapeB: broadcastShapeB, operator: broadcastOp as '+' | '-' | '*' | '/' }
        : { shapeA: reductionShapeA, axes: parsedAxes, keepdims: reductionKeepdims };

    const res = runNumericalReferenceProbe(templateKind, params);
    setProbeResult(res);

    if (!res.success) {
      if (res.budgetExceeded) {
        setExecutionStatus('invalid_params');
        setError(`张量计算预算超限（元素数 <= 10000，阶数 <= 6）：${res.error}`);
      } else if (res.hasCounterExample) {
        setExecutionStatus('shape_mismatch');
        setError(`参考探针检测到形状冲突反例：${res.counterExampleReport || res.error}`);
      } else {
        setExecutionStatus('invalid_params');
        setError(`参考探针执行失败：${res.error}`);
      }
      setProbeSummary(res.error || '探针执行失败');
    } else {
      if (res.evaluated) {
        setExecutionStatus('verified_with_reference');
        const shapeStr = res.actualOutputShape ? `[${res.actualOutputShape.join(', ')}]` : (derivation.outputShapeStr ?? '');
        const sampleStr = res.sampleOutputPreview ? `；前缀样本: [${res.sampleOutputPreview.slice(0, 5).join(', ')}]` : '';
        const summary = `纯 TS 参考探针验证通过 (实际计算输出维度: ${shapeStr}${sampleStr})；确定性数值计算完成，无 NaN/Inf。`;
        setProbeSummary(summary);
        setVerifiedFor(probeSignature);
        setNotice(summary);
      } else {
        setExecutionStatus('unrun_candidate');
        const summary = `纯形状推导完成 (推导形状: ${derivation.outputShapeStr})；输入包含符号维度，未实例化具体数值，探针保持候选未运行状态 (unrun_candidate)。`;
        setProbeSummary(summary);
        setVerifiedFor(null);
        setNotice(summary);
      }
    }
  }

  // 插入到独立笔记：点击即冻结标题/正文/论文/核对状态；回执与身份由生产边界核对。
  function handleTargetChange(value: string) {
    if (value === '__unset') {
      setTargetMode('unset');
      setTargetNoteId('');
    } else if (value === '') {
      setTargetMode('new');
      setTargetNoteId('');
    } else {
      setTargetMode('existing');
      setTargetNoteId(value);
    }
    bumpEditGeneration();
    setError('');
    setNotice(
      insertRequiresResolution(insertDraft.status)
        ? '原插入请求仍未确认，已保留原目标与原请求；改变选择不会改写它，请先核对或重试原请求。'
        : '',
    );
  }

  async function persistInsertDraft(insertion: TensorInsertDraft): Promise<boolean> {
    setInsertDraft(insertion);
    const flushed = await ensureDraftFlushed(insertion);
    if (!flushed.ok) {
      setError(flushed.reason ?? '恢复稿未确认落盘，本次请求未发送。');
      return false;
    }
    return true;
  }

  async function submitInsertion(insertion: TensorInsertDraft, seq: number) {
    if (!onInsertNote || !insertion.payload || !insertion.request) {
      setError('插入接口或原请求不可用；输入与原请求保留。');
      return;
    }
    setInsertBusy(true);
    setError('');
    setNotice('正在发送已冻结的插入请求；发送期间原请求与后输入会分别保留。');
    try {
      const result = await onInsertNote({
        ...insertion.payload,
        knownNoteId: insertion.knownNoteId ?? undefined,
        targetNote: insertion.payload.targetNote ?? null,
        exactRequest: insertion.request,
      });
      if (!mountedRef.current) return;
      if (submitSeqRef.current !== seq) return;
      if (latestRef.current.insert.requestId !== insertion.requestId) return;
      const uncertain =
        result.status === 'error' &&
        ['TENSOR_NOTE_ACK_UNCONFIRMED', 'TENSOR_NOTE_ACK_INCOMPLETE', 'TENSOR_NOTE_TARGET_MISMATCH', 'TENSOR_NOTE_PAPER_MISMATCH'].includes(
          result.code,
        );
      const next: TensorInsertDraft =
        result.status === 'saved'
          ? {
              ...insertion,
              status: 'acknowledged',
              knownNoteId: result.noteId,
              receiptNoteId: result.noteId,
              message: result.message,
            }
          : result.status === 'conflict'
          ? { ...insertion, status: 'conflict', message: result.message }
          : {
              ...insertion,
              status: uncertain ? 'ack_unconfirmed' : 'prepared',
              message: result.message,
            };
      setInsertDraft(next);
      if (result.status === 'saved') setNotice(result.message);
      else setError(result.message);
      // 第二次 flush 失败也必须保留已收到的回执与原 request；只提示，不自动再插一次。
      const flushed = await ensureDraftFlushed(next);
      if (!flushed.ok && mountedRef.current) {
        setError(`${result.message}；回执已保留在本窗口，但恢复稿尚未确认落盘：${flushed.reason ?? 'flush 失败'}`);
      }
    } catch (e) {
      if (!mountedRef.current || submitSeqRef.current !== seq) return;
      const next: TensorInsertDraft = {
        ...insertion,
        status: 'ack_unconfirmed',
        message: `插入回执未确认：${String((e as Error)?.message ?? e)}；输入与原请求已保留，请重试原请求。`,
      };
      setInsertDraft(next);
      setError(next.message);
      await ensureDraftFlushed(next).catch(() => undefined);
    } finally {
      if (mountedRef.current && submitSeqRef.current === seq) setInsertBusy(false);
    }
  }

  async function retryOriginalInsert(insertion: TensorInsertDraft) {
    if (insertBusy) return;
    if (!insertion.payload || !insertion.request) {
      setError('原插入请求不完整，无法重试；输入仍保留。');
      return;
    }
    if (insertion.payload.targetNote) {
      const target = (noteTargets ?? []).find((item) => item.noteId === insertion.payload?.targetNote?.noteId);
      if (!target || target.paperVersionId !== insertion.payload.paperVersionId) {
        setError('原插入目标当前不可用；目标 ID 与原请求已保留，未降级为新建笔记。请核对后再处理。');
        return;
      }
    }
    const seq = ++submitSeqRef.current;
    const flushed = await ensureDraftFlushed(insertion);
    if (!flushed.ok) {
      setError(flushed.reason ?? '原请求对应的恢复稿未确认落盘，未重试。');
      return;
    }
    await submitInsertion(insertion, seq);
  }

  async function handleInsertToNote() {
    if (insertBusy) return;
    setError('');
    setNotice('');
    const frozenTitle = `张量核对: ${name.trim() || '未命名张量核对'}`;
    const frozenPaper = paperVersionId;
    const frozenSummary = probeSummary;
    const frozenShape = derivation.outputShapeStr ?? '推导失败';
    const frozenNote = note;
    const md = [
      `### 公式张量 Shape 核对结果: ${name}`,
      `- **关联公式**: $${formulaLatex}$`,
      `- **算子模板**: \`${templateKind}\``,
      `- **核对状态**: \`${executionStatus}\``,
      `- **输出 Shape**: \`${frozenShape}\``,
      `- **纯 TS 参考探针结果**: ${frozenSummary || '未执行或候选状态'}`,
      '',
      '#### 候选代码 (PyTorch)',
      '```python',
      derivation.candidateCodePyTorch ?? '# 无可用候选代码',
      '```',
      '',
      '#### 候选代码 (NumPy)',
      '```python',
      derivation.candidateCodeNumPy ?? '# 无可用候选代码',
      '```',
      '',
      `> 来源注记: ${frozenNote || '无额外注记'}`
    ].join('\n');

    if (!onInsertNote) {
      try {
        await navigator.clipboard.writeText(md);
        setNotice('笔记接口未挂载，已把结构化 Markdown 核对卡片复制到剪贴板。');
      } catch {
        setError('无法写入剪贴板或笔记。');
      }
      return;
    }

    const currentKey = JSON.stringify([
      frozenTitle,
      md,
      frozenPaper,
      targetMode,
      targetMode === 'existing' ? targetNoteId : '',
    ]);
    // 同内容/同目标的再次点击就是原请求重试：绝不按刷新后的列表重拼。
    if (insertDraft.request && insertDraft.payload && insertDraft.payloadKey === currentKey) {
      await retryOriginalInsert(insertDraft);
      return;
    }
    if (insertRequiresResolution(insertDraft.status)) {
      setError('上一次插入请求尚未确认；请先根据恢复面板核对或重试原请求，再建立新的插入。');
      return;
    }
    if (targetMode === 'unset') {
      setError('请先明确选择插入方式：新建独立笔记，或追加到已有笔记。旧版草稿不会替用户决定新建。');
      return;
    }
    if (targetMode === 'existing' && !selectedTargetNote) {
      setError('目标笔记已不在当前论文的可用列表；目标 ID 保留，未降级为新建。请重新选择目标。');
      return;
    }
    const targetNote = targetMode === 'existing' ? selectedTargetNote : null;
    const requestId = 'tc_' + crypto.randomUUID().replaceAll('-', '');
    const frozenPayload: TensorNotePayload = {
      title: frozenTitle,
      content: md,
      paperVersionId: frozenPaper,
      requestId,
      checkStatus: executionStatus,
      probeSummary: frozenSummary,
      targetNote: targetNote ? structuredClone(targetNote) : null,
    };
    const built = buildTensorNoteSaveRequest(frozenPayload, availablePapers);
    if (!built.ok) {
      // 校验失败时不生成可恢复请求，但仍走一次生产边界，让论文/目标身份错误由同一处给出。
      try {
        const result = await onInsertNote(frozenPayload);
        setError(result.status === 'saved' ? '插入边界返回了不一致的成功回执；未计为成功。' : result.message);
      } catch (e) {
        setError(`插入前校验失败：${String((e as Error)?.message ?? e)}`);
      }
      return;
    }
    const seq = ++submitSeqRef.current;
    const insertion: TensorInsertDraft = {
      status: 'prepared',
      requestId,
      payloadKey: currentKey,
      submittedGeneration: seq,
      payload: { ...frozenPayload, targetNote: built.target },
      request: built.request,
      knownNoteId: null,
      receiptNoteId: null,
      message: '',
    };
    if (!(await persistInsertDraft(insertion))) return;
    await submitInsertion(insertion, seq);
  }

  // 保存到实体存储（通过 Session 和 CommandService）
  async function handleSaveCheck() {
    setError('');
    setNotice('');
    if (insertBusy) {
      setError('插入笔记的原请求仍在提交；请先确认回执，再保存核对记录。');
      return;
    }
    // 点击即冻结本次要保存的值；flush 期间的后输入不得混进这条记录。
    const snapshot = values;
    const snapshotSignature = tensorFormSignature(snapshot);
    const paper = papers.find((p) => p.paperVersionId === snapshot.paperVersionId);
    if (!paper) {
      setError('请选择所属的论文版本。');
      return;
    }
    const pIdx = Number(snapshot.pageIndex);
    if (!Number.isInteger(pIdx) || pIdx < 0 || pIdx >= paper.pageCount) {
      setError(`出处页码需为 0 到 ${paper.pageCount - 1} 之间的整数。`);
      return;
    }

    let parameters: Record<string, unknown> = {};
    if (snapshot.templateKind === 'matmul') {
      parameters = { shapeA: snapshot.matmulShapeA, shapeB: snapshot.matmulShapeB };
    } else if (snapshot.templateKind === 'elementwise_broadcast') {
      parameters = {
        shapeA: snapshot.broadcastShapeA,
        shapeB: snapshot.broadcastShapeB,
        operator: snapshot.broadcastOp,
      };
    } else {
      parameters = {
        shapeA: snapshot.reductionShapeA,
        axes: snapshot.reductionAxes,
        keepdims: snapshot.reductionKeepdims,
      };
    }

    const statusToSave: VerificationStatus = !derivation.success
      ? 'shape_mismatch'
      : executionStatus === 'verified_with_reference' && verifiedFor === probeSignature
      ? 'verified_with_reference'
      : 'unrun_candidate';

    // 实体保存前先确认本代恢复稿已落盘；否则用户强杀后会留下“有记录、无草稿”的窗口。
    const flushed = await ensureDraftFlushed();
    if (!flushed.ok) {
      setError(flushed.reason ?? '恢复稿未确认落盘，本次未保存核对记录。');
      return;
    }
    if (tensorFormSignature(latestRef.current.values) !== snapshotSignature) {
      setError('保存准备期间输入已变化；本次未写入，请以当前内容重新点击保存。');
      return;
    }

    const req = {
      paperVersionId: paper.paperVersionId,
      expectedRevision: 0,
      requestId: 'tc_' + crypto.randomUUID().replaceAll('-', ''),
      fields: {
        paperVersionId: paper.paperVersionId,
        paperId: paper.paperId,
        name: snapshot.name.trim() || '未命名张量核对',
        formulaLatex: snapshot.formulaLatex.trim() || 'N/A',
        sourceAnchor: {
          paper_version_id: paper.paperVersionId,
          asset_sha256: paper.sha256,
          page_index: pIdx,
          page_label: null,
          coordinate_space: 'unrotated_crop_top_left_normalized' as const,
          rectangles: [[0, 0, 1, 1]] as [[number, number, number, number]],
          quote: snapshot.quote.trim(),
          prefix: '',
          suffix: ''
        },
        templateKind: snapshot.templateKind,
        parameters,
        derivedShape: derivation.outputShapeStr ?? '',
        candidateCode: derivation.candidateCodePyTorch ?? '',
        executionStatus: statusToSave,
        verificationNote: probeSummary,
        note: snapshot.note.trim()
      }
    };

    const before = session.checks().length;
    const res = await session.saveCheck(req, view.view_id);
    if (res.status === 'saved' || res.status === 'already_applied') {
      // 不拿绿色提示当成功：必须从规范列表按回执 id 读回并逐字段核对。
      await session.refresh().catch(() => undefined);
      const checks = session.checks();
      const found = checks.find((record) => record.id === res.record.id) ?? null;
      const countOk =
        res.status === 'already_applied' ? checks.length >= before : checks.length === before + 1;
      const sourceOk =
        found &&
        found.sourceAnchor.paper_version_id === paper.paperVersionId &&
        found.sourceAnchor.asset_sha256 === paper.sha256 &&
        found.sourceAnchor.page_index === pIdx;
      const fieldsOk =
        found &&
        found.paperVersionId === req.fields.paperVersionId &&
        found.paperId === req.fields.paperId &&
        found.templateKind === req.fields.templateKind &&
        found.derivedShape === req.fields.derivedShape &&
        found.executionStatus === req.fields.executionStatus &&
        canonicalJson(found.parameters) === canonicalJson(req.fields.parameters);
      if (!countOk || !found || !sourceOk || !fieldsOk) {
        setError(
          `保存回执（${res.record.id}）未能在规范实体中完整读回（记录数 ${before}→${checks.length}）；` +
            '本次不计为已保存，请重开核对实际记录后再重试。',
        );
        return;
      }
      // 记录已进实体库：此刻的草稿内容有据可查，作为新的「已确认」基准。
      const flushedAfter = await ensureDraftFlushed();
      if (!flushedAfter.ok) {
        setError(`核对记录 ${res.record.id} 已读回，但恢复稿未确认落盘：${flushedAfter.reason ?? 'flush 失败'}`);
        return;
      }
      persisted.current = { signature: snapshotSignature, values: snapshot };
      setNotice(`张量核对记录已保存并读回：${res.record.id}（当前 ${checks.length} 条，状态 ${found.executionStatus}）。`);
    } else if (res.status === 'conflict') {
      setError('存在并发更新冲突，请核对后重试。');
    } else {
      setError('message' in res ? res.message : '保存失败，请检查参数后重试。');
    }
  }

  // 草稿状态只反映"能否确认落盘"，不拿"已经点了按钮"冒充保存。
  const persistSaved = Boolean(persistence && persistence.status === 'saved' && persistence.pending === 0);
  const waitingConfirm = pendingWrite || Boolean(lastWritten.current && !persistSaved);
  const draftState: 'pending' | 'dirty' | 'saved' | 'unconfirmed' = waitingConfirm
    ? 'pending'
    : dirty
    ? 'dirty'
    : persistSaved
    ? 'saved'
    : 'unconfirmed';
  // Backup is permitted only for this exact durable v2 envelope, including
  // original request and later fields. Leave/delete remain independently blocked.
  useLayoutEffect(() => {
    let ready = false;
    if (!readOnlyDraft && draftState === 'saved' && !insertBusy) {
      const stored = readTensorDraft(appliedDraft);
      if (stored.kind === 'ok' && stored.originVersion === 2) {
        try {
          const desired = makeDraft(latestRef.current);
          ready = JSON.stringify({ ...desired, savedAt: stored.draft.savedAt }) === JSON.stringify(stored.draft);
        } catch { ready = false; }
      }
    }
    session.setFormRecoveryReady(view.view_id, ready);
    return () => session.setFormRecoveryReady(view.view_id, false);
  }, [session, view.view_id, appliedDraftKey, draftKey, draftState, insertBusy, readOnlyDraft, makeDraft]);
  const draftText =
    draftState === 'pending'
      ? '草稿写入中：等待工作区确认落盘，此时先不要关闭窗口。'
      : draftState === 'dirty'
      ? `未写入的改动：${changed.join('、') || '插入目标/请求状态/验证标记'}（停止输入后自动写入本视图草稿）`
      : draftState === 'saved'
      ? '草稿已保存到工作区（随本视图状态，重开或切换布局可恢复）。'
      : '草稿已写入视图状态；宿主未确认落盘，暂不称为「已保存」。';
  const badgeState = derivation.success ? executionStatus : 'shape_mismatch';
  if (readOnlyDraft) {
    return (
      <div className="pb-tc-root" {...composition} data-view-id={view.view_id}>
        <div className="pb-tc-header">
          <div className="pb-tc-title-group">
            <span className="pb-tc-title">张量 Shape 与代码核对</span>
            <span className="pb-tc-badge pb-tc-badge-error">恢复稿只读</span>
          </div>
        </div>
        <div className="pb-tc-body">
          <div className="pb-tc-alert pb-tc-alert-error" data-testid="tensor-draft-readonly">
            本视图的恢复稿无法自动适配（{draftRead.reason}）。原稿字节未被改动，也不会自动写回或执行；
            请联系协调者或保留原稿后重建视图。
          </div>
          <div className="pb-tc-section">
            <div className="pb-tc-section-title">原始恢复稿 JSON</div>
            <RecoveryDraftCopy key={view.view_id} raw={draftRead.raw}/>
          </div>
          {notice && <div className="pb-tc-alert pb-tc-alert-notice">{notice}</div>}
          {error && <div className="pb-tc-alert pb-tc-alert-error">{error}</div>}
        </div>
      </div>
    );
  }

  return (
    <div className="pb-tc-root" {...composition} data-view-id={view.view_id}>
      {/* 顶部标题栏与 Tab 切换 */}
      <div className="pb-tc-header">
        <div className="pb-tc-title-group">
          <span className="pb-tc-title">张量 Shape 与代码核对</span>
          <span
            className={`pb-tc-badge ${
              badgeState === 'verified_with_reference'
                ? 'pb-tc-badge-verified'
                : badgeState === 'unrun_candidate'
                ? 'pb-tc-badge-unrun'
                : 'pb-tc-badge-error'
            }`}
          >
            {badgeState === 'verified_with_reference'
              ? '参考实现验证通过'
              : badgeState === 'unrun_candidate'
              ? '候选未运行 (Unrun)'
              : '形状冲突/参数错误'}
          </span>
        </div>
        <div className="pb-tc-tabs">
          <button
            className={`pb-tc-tab-btn ${mirror.active_tab === 'workbench' ? 'active' : ''}`}
            onClick={() => patch({ active_tab: 'workbench' })}
          >
            核对工作台
          </button>
          <button
            className={`pb-tc-tab-btn ${mirror.active_tab === 'list' ? 'active' : ''}`}
            onClick={() => patch({ active_tab: 'list' })}
          >
            已存记录 ({session.checks().length})
          </button>
        </div>
      </div>

      {/* 主体区域 */}
      <div
        className="pb-tc-body"
        ref={scrollRef}
        onScroll={(e) => {
          const t = e.currentTarget;
          patch({ scroll_left: t.scrollLeft, scroll_top: t.scrollTop });
        }}
      >
        {notice && <div className="pb-tc-alert pb-tc-alert-notice">{notice}</div>}
        {error && <div className="pb-tc-alert pb-tc-alert-error">{error}</div>}

        {mirror.active_tab === 'workbench' ? (
          <>
            {/* 论文来源与锚点 */}
            <div className="pb-tc-section">
              <div className="pb-tc-section-title">1. 论文与公式锚点</div>
              <div className="pb-tc-row">
                <div className="pb-tc-field">
                  <label className="pb-tc-label">论文版本</label>
                  <select
                    className="pb-tc-select"
                    data-testid="tensor-paper"
                    value={paperVersionId}
                    onChange={(e) => handleParamChange(() => setPaperVersionId(e.target.value))}
                  >
                    {/* 空值必须有自己的选项：否则浏览器会把"没选"显示成第一篇，
                        用户看到的来源就和实际请求不一致了。 */}
                    <option value="">（未选择论文版本）</option>
                    {papers.map((p) => (
                      <option key={p.paperVersionId} value={p.paperVersionId}>
                        {p.fileName || p.paperId} (共 {p.pageCount} 页)
                      </option>
                    ))}
                  </select>
                </div>
                <div className="pb-tc-field" style={{ flex: '0 0 80px' }}>
                  <label className="pb-tc-label">页码 (0-index)</label>
                  <input
                    type="number"
                    className="pb-tc-input"
                    data-testid="tensor-page"
                    value={pageIndex}
                    onChange={(e) => handleParamChange(() => setPageIndex(e.target.value))}
                  />
                </div>
              </div>
              <div className="pb-tc-row">
                <div className="pb-tc-field">
                  <label className="pb-tc-label">核对项名称</label>
                  <input
                    type="text"
                    className="pb-tc-input"
                    data-testid="tensor-name"
                    value={name}
                    onChange={(e) => handleParamChange(() => setName(e.target.value))}
                  />
                </div>
                <div className="pb-tc-field">
                  <label className="pb-tc-label">LaTeX 公式表达式</label>
                  <input
                    type="text"
                    className="pb-tc-input"
                    data-testid="tensor-formula"
                    value={formulaLatex}
                    onChange={(e) => handleParamChange(() => setFormulaLatex(e.target.value))}
                  />
                </div>
              </div>
              <div className="pb-tc-row">
                <div className="pb-tc-field">
                  <label className="pb-tc-label">原文引文（来源锚点）</label>
                  <input
                    type="text"
                    className="pb-tc-input"
                    data-testid="tensor-quote"
                    value={quote}
                    onChange={(e) => handleParamChange(() => setQuote(e.target.value))}
                    placeholder="粘贴论文里对应的原句，作为这条核对的来源锚点"
                  />
                </div>
              </div>
            </div>

            {/* 算子模板与参数 */}
            <div className="pb-tc-section">
              <div className="pb-tc-section-title">2. 算子模板选择与维度配置</div>
              <div className="pb-tc-field">
                <label className="pb-tc-label">算子模板</label>
                <select
                  className="pb-tc-select"
                  data-testid="tensor-template"
                  value={templateKind}
                  onChange={(e) =>
                    handleParamChange(() => setTemplateKind(e.target.value as TemplateKind))
                  }
                >
                  <option value="matmul">矩阵乘法 (Matrix Multiplication, A @ B)</option>
                  <option value="elementwise_broadcast">逐元素广播运算 (Elementwise Broadcasting, A + B)</option>
                  <option value="reduction_sum">指定轴规约求和 (Reduction Sum, sum(A, axes))</option>
                </select>
              </div>

              {templateKind === 'matmul' && (
                <div className="pb-tc-row">
                  <div className="pb-tc-field">
                    <label className="pb-tc-label">张量 A 形状 (..., M, K)</label>
                    <input
                      type="text"
                      className="pb-tc-input"
                      data-testid="tensor-matmul-a"
                      value={matmulShapeA}
                      onChange={(e) => handleParamChange(() => setMatmulShapeA(e.target.value))}
                      placeholder="例如: B, H, M, K 或 3, 4"
                    />
                  </div>
                  <div className="pb-tc-field">
                    <label className="pb-tc-label">张量 B 形状 (..., K, N)</label>
                    <input
                      type="text"
                      className="pb-tc-input"
                      data-testid="tensor-matmul-b"
                      value={matmulShapeB}
                      onChange={(e) => handleParamChange(() => setMatmulShapeB(e.target.value))}
                      placeholder="例如: B, H, K, N 或 4, 5"
                    />
                  </div>
                </div>
              )}

              {templateKind === 'elementwise_broadcast' && (
                <>
                  <div className="pb-tc-row">
                    <div className="pb-tc-field">
                      <label className="pb-tc-label">张量 A 形状</label>
                      <input
                        type="text"
                        className="pb-tc-input"
                        data-testid="tensor-broadcast-a"
                        value={broadcastShapeA}
                        onChange={(e) => handleParamChange(() => setBroadcastShapeA(e.target.value))}
                        placeholder="例如: B, 1, D 或 3, 1, 4"
                      />
                    </div>
                    <div className="pb-tc-field" style={{ flex: '0 0 90px' }}>
                      <label className="pb-tc-label">运算操作符</label>
                      <select
                        className="pb-tc-select"
                        data-testid="tensor-broadcast-op"
                        value={broadcastOp}
                        onChange={(e) => handleParamChange(() => setBroadcastOp(e.target.value))}
                      >
                        <option value="+">+</option>
                        <option value="-">-</option>
                        <option value="*">*</option>
                        <option value="/">/</option>
                      </select>
                    </div>
                    <div className="pb-tc-field">
                      <label className="pb-tc-label">张量 B 形状</label>
                      <input
                        type="text"
                        className="pb-tc-input"
                        data-testid="tensor-broadcast-b"
                        value={broadcastShapeB}
                        onChange={(e) => handleParamChange(() => setBroadcastShapeB(e.target.value))}
                        placeholder="例如: B, N, D 或 3, 2, 4"
                      />
                    </div>
                  </div>
                </>
              )}

              {templateKind === 'reduction_sum' && (
                <div className="pb-tc-row">
                  <div className="pb-tc-field">
                    <label className="pb-tc-label">张量 A 形状</label>
                    <input
                      type="text"
                      className="pb-tc-input"
                      data-testid="tensor-reduction-a"
                      value={reductionShapeA}
                      onChange={(e) => handleParamChange(() => setReductionShapeA(e.target.value))}
                      placeholder="例如: B, M, N 或 2, 3, 4"
                    />
                  </div>
                  <div className="pb-tc-field" style={{ flex: '0 0 120px' }}>
                    <label className="pb-tc-label">求和轴 (axes)</label>
                    <input
                      type="text"
                      className="pb-tc-input"
                      data-testid="tensor-reduction-axes"
                      value={reductionAxes}
                      onChange={(e) => handleParamChange(() => setReductionAxes(e.target.value))}
                      placeholder="例如: -1 或 1, 2"
                    />
                  </div>
                  <div className="pb-tc-field" style={{ flex: '0 0 100px', justifyContent: 'center' }}>
                    <label className="pb-tc-label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <input
                        type="checkbox"
                        data-testid="tensor-keepdims"
                        checked={reductionKeepdims}
                        onChange={(e) => handleParamChange(() => setReductionKeepdims(e.target.checked))}
                      />
                      保持维度
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* 推导结果与代码候选 */}
            <div className="pb-tc-section">
              <div className="pb-tc-section-title">3. 维度推导诊断与代码候选</div>
              <div className={`pb-tc-derivation-output ${derivation.success ? '' : 'error'}`}>
                <strong>推导结论：</strong> {derivation.explanation}
                {derivation.outputShapeStr && (
                  <div style={{ marginTop: 4 }}>
                    <strong>输出张量 Shape：</strong> <code>{derivation.outputShapeStr}</code>
                  </div>
                )}
              </div>

              {derivation.candidateCodePyTorch && (
                <div>
                  <div className="pb-tc-code-label">候选 PyTorch 代码 (自动由模板生成，非外部 eval)</div>
                  <pre className="pb-tc-code-block">{derivation.candidateCodePyTorch}</pre>
                </div>
              )}

              {derivation.candidateCodeNumPy && (
                <div>
                  <div className="pb-tc-code-label">候选 NumPy 代码</div>
                  <pre className="pb-tc-code-block">{derivation.candidateCodeNumPy}</pre>
                </div>
              )}
            </div>

            {/* 数值探针执行区 */}
            <div className="pb-tc-section">
              <div className="pb-tc-section-title">4. 纯 TS 数值参考探针 (防注入、真实绑定输入形状)</div>
              <div style={{ fontSize: 12, color: '#64748b' }}>
                使用用户输入形状在沙箱内确定性执行参考算法。当输入具体数值维度（如 3×4 @ 4×5）时真实计算并返回对应维度（3×5）样本；若输入符号维度则保持未实例化候选状态；超预算（元素数 &gt; 10,000 或阶数 &gt; 6）自动拦截防挂死。
              </div>
              <div className="pb-tc-actions" style={{ justifyContent: 'flex-start' }}>
                <button
                  type="button"
                  className="pb-tc-btn pb-tc-btn-secondary"
                  data-testid="tensor-run-probe"
                  onClick={handleRunReferenceProbe}
                  disabled={!derivation.success}
                >
                  ▶ 运行纯 TS 数值参考探针
                </button>
              </div>

              {probeResult && (
                <div className={`pb-tc-probe-box ${probeResult.success ? '' : 'warn'}`}>
                  <strong>探针反馈：</strong>
                  {probeResult.success ? (
                    probeResult.evaluated ? (
                      <div>
                        <div>✓ 执行通过。真实输入样本计算完成，无 NaN/Infinity，形状匹配验证一致。</div>
                        {probeResult.actualOutputShape && (
                          <div style={{ marginTop: 4 }}>
                            <strong>实际计算输出维度：</strong> <code>[{probeResult.actualOutputShape.join(', ')}]</code>
                          </div>
                        )}
                        {probeResult.sampleOutputPreview && (
                          <div style={{ marginTop: 4 }}>
                            <strong>数值样本前缀：</strong> <code>[{probeResult.sampleOutputPreview.join(', ')}]</code>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div>
                        <div>○ 纯形状推导完成。输入包含符号维度（未实例化具体数值），探针明确保持候选未运行状态 (unrun_candidate)。</div>
                      </div>
                    )
                  ) : (
                    <div>
                      ⚠ 探针拦截到错误：{probeResult.error}
                      {probeResult.hasCounterExample && (
                        <div style={{ marginTop: 4, color: '#b91c1c' }}>
                          <strong>反例报告：</strong> {probeResult.counterExampleReport}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 注记与操作区 */}
            <div className="pb-tc-section">
              <div className="pb-tc-section-title">5. 注记与持久化操作</div>
              <div className="pb-tc-field">
                <label className="pb-tc-label">工作台核对注记</label>
                <textarea
                  className="pb-tc-textarea"
                  data-testid="tensor-note"
                  rows={2}
                  value={note}
                  onChange={(e) => handleParamChange(() => setNote(e.target.value))}
                  placeholder="填写核对结论、论文中的特别假设或上下文字段..."
                />
              </div>

              <div className={`pb-tc-draft pb-tc-draft-${draftState}`} data-testid="tensor-draft" data-state={draftState}>
                <span>{draftText}</span>
                {dirty && (
                  <button
                    type="button"
                    className="pb-tc-btn"
                    style={{ padding: '2px 8px', fontSize: 11, marginLeft: 8 }}
                    data-testid="tensor-write-draft"
                    onClick={() => writeDraft()}
                  >
                    立即写入草稿
                  </button>
                )}
              </div>

              <div className="pb-tc-field">
                <label className="pb-tc-label">插入目标</label>
                <select
                  className="pb-tc-select"
                  data-testid="tensor-note-target"
                  value={targetMode === 'new' ? '' : targetMode === 'unset' ? '__unset' : targetNoteId}
                  onChange={(e) => handleTargetChange(e.target.value)}
                >
                  {targetMode === 'unset' && <option value="__unset">（请选择插入方式）</option>}
                  <option value="">新建独立笔记</option>
                  {targetUnavailable && (
                    <option value={targetNoteId}>{`原目标 ${targetNoteId}（当前不可用）`}</option>
                  )}
                  {availableNoteTargets.map((target) => (
                    <option key={target.noteId} value={target.noteId}>
                      {target.title} · rev {target.revision}（追加到已有笔记）
                    </option>
                  ))}
                </select>
                <small style={{ color: '#64748b', fontSize: 11 }}>
                  目标和 noteId 会随本视图恢复；追加按原请求冻结的 base revision 做 CAS，过期修订保留本次输入，不覆盖正文。
                </small>
              </div>

              {insertDraft.status !== 'none' && insertDraft.request && (
                <div className="pb-tc-draft pb-tc-draft-pending" data-testid="tensor-insert-recovery" data-state={insertDraft.status}>
                  <span>
                    {insertDraft.status === 'acknowledged'
                      ? `已确认插入（笔记 ${insertDraft.receiptNoteId}）；再次点击只会按原请求回放。`
                      : insertDraft.status === 'conflict'
                      ? `原插入请求冲突（${insertDraft.requestId}），未写入；原目标与原请求仍保留。`
                      : insertDraft.status === 'ack_unconfirmed'
                      ? `原插入请求回执未确认（${insertDraft.requestId}），可能已写入；请核对后重试原请求。`
                      : `原插入请求已准备但未确认（${insertDraft.requestId}）；恢复不会自动发送。`}
                    {' '}目标：{insertDraft.payload?.targetNote?.noteId ?? '新建独立笔记'}；
                    base revision：{insertDraft.request.expectedRevision}。
                  </span>
                  <button
                    type="button"
                    className="pb-tc-btn"
                    data-testid="tensor-retry-insert"
                    disabled={insertBusy}
                    onClick={() => void retryOriginalInsert(insertDraft)}
                  >
                    重试原请求
                  </button>
                </div>
              )}

              <div className="pb-tc-actions">
                <button
                  type="button"
                  className="pb-tc-btn"
                  data-testid="tensor-insert-note"
                  onClick={handleInsertToNote}
                  disabled={insertBusy}
                >
                  {insertBusy ? '插入中…' : '📝 插入到独立笔记 (Insert to Note)'}
                </button>
                <button
                  type="button"
                  className="pb-tc-btn pb-tc-btn-primary"
                  data-testid="tensor-save-check"
                  onClick={handleSaveCheck}
                  disabled={store.busy}
                >
                  💾 保存核对记录
                </button>
              </div>
            </div>
          </>
        ) : (
          /* 已存记录列表 Tab */
          <div className="pb-tc-section">
            <div className="pb-tc-section-title">已保存的张量核对记录列表</div>
            {session.checks().length === 0 ? (
              <div style={{ color: '#94a3b8', fontSize: 13, padding: '12px 0' }}>
                暂无保存的张量核对记录。请在核对工作台中配置并点击“保存核对记录”。
              </div>
            ) : (
              <table className="pb-tc-table">
                <thead>
                  <tr>
                    <th>名称</th>
                    <th>公式</th>
                    <th>算子模板</th>
                    <th>输出 Shape</th>
                    <th>状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {session.checks().map((c) => (
                    <tr key={c.id}>
                      <td><strong>{c.name}</strong></td>
                      <td><code>{c.formulaLatex}</code></td>
                      <td>{c.templateKind}</td>
                      <td><code>{c.derivedShape}</code></td>
                      <td>
                        <span
                          className={`pb-tc-badge ${
                            c.executionStatus === 'verified_with_reference'
                              ? 'pb-tc-badge-verified'
                              : c.executionStatus === 'unrun_candidate'
                              ? 'pb-tc-badge-unrun'
                              : 'pb-tc-badge-error'
                          }`}
                        >
                          {c.executionStatus}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="pb-tc-btn"
                          style={{ padding: '2px 6px', fontSize: 11 }}
                          onClick={() => {
                            setName(c.name);
                            setFormulaLatex(c.formulaLatex);
                            setTemplateKind(c.templateKind);
                            setNote(c.note);
                            // 记录里的形状参数要一起回到表单，否则推导结论会沿用上一个模板。
                            const p = c.parameters as Record<string, unknown>;
                            const str = (v: unknown, fallback: string) => (typeof v === 'string' ? v : fallback);
                            if (c.templateKind === 'matmul') {
                              setMatmulShapeA(str(p.shapeA, matmulShapeA));
                              setMatmulShapeB(str(p.shapeB, matmulShapeB));
                            } else if (c.templateKind === 'elementwise_broadcast') {
                              setBroadcastShapeA(str(p.shapeA, broadcastShapeA));
                              setBroadcastShapeB(str(p.shapeB, broadcastShapeB));
                              setBroadcastOp(str(p.operator, broadcastOp));
                            } else {
                              setReductionShapeA(str(p.shapeA, reductionShapeA));
                              setReductionAxes(str(p.axes, reductionAxes));
                              setReductionKeepdims(p.keepdims === true);
                            }
                            // 验证状态来自历史记录，不当作本次探针运行结果。
                            setExecutionStatus(c.executionStatus);
                            setProbeSummary(c.verificationNote);
                            setVerifiedFor(null);
                            setProbeResult(null);
                            bumpEditGeneration();
                            if (availablePapers.includes(c.paperVersionId)) {
                              setPaperVersionId(c.paperVersionId);
                              setNotice('已载入已存记录（验证状态来自历史记录，未重新运行探针）。');
                            } else {
                              setNotice('已载入已存记录的参数；该记录的论文不在当前资料中，请重新选择论文版本。');
                            }
                            setError('');
                            patch({ active_tab: 'workbench', selected_check_id: c.id });
                          }}
                        >
                          载入工作台
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

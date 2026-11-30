import {ConflictDraftExport} from './ConflictDraftExport';
import{useToolCompositionGuard}from'../workbench/useToolCompositionGuard';
/** 轨道 Z：符号对照与人工自评复习工具（画布可重复实例）。
 * 原则：不改原 PDF、不做全局替换；跨论文/跨章节映射由用户明确选择状态；
 * 自评只来自用户点击；滚动/打开次数/AI 内容不会升级状态；不生成综合掌握分。 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ToolViewInstance, ViewCommand } from '../../shared/workspace';
import type { PaperAsset } from '../../shared/workspace-api';
import type { EvidenceRecord } from '../../shared/evidence-api';
import type { CognitionState, MappingStatus, ReviewAction, SymbolRecord } from '../../shared/symbol-review-api';
import type { SymbolPendingActionDTO } from '../../shared/symbol-recovery-api';
import { SymbolReviewSession } from './SymbolReviewSession';
import { createFormBase, draftBaseOf, restoreFormBase, type SymbolFormBase } from './symbol-form-base';
import './symbol-review.css';

const STATE_LABEL: Record<CognitionState, string> = {
  exposed: '接触过',
  understanding: '正在理解',
  can_explain: '自评能解释',
  can_apply: '自评能应用',
  needs_review: '需要复习'
};
const STATE_ORDER: CognitionState[] = ['exposed', 'understanding', 'can_explain', 'can_apply', 'needs_review'];
const MAPPING_LABEL: Record<MappingStatus, string> = {
  suggested: '建议',
  confirmed: '已确认',
  conditionally_equivalent: '条件等价',
  not_equivalent: '不等价'
};
const MAPPING_ORDER: MappingStatus[] = ['suggested', 'confirmed', 'conditionally_equivalent', 'not_equivalent'];
const REVIEW_LABEL: Record<ReviewAction, string> = {
  forgot: '忘记了，展开前置概念',
  explanation_problem: '这个解释有问题',
  kept_new_understanding: '保留本次新理解'
};
const SHAPES = [
  ['', '（未填）'],
  ['scalar', '标量'],
  ['vector', '向量'],
  ['matrix', '矩阵'],
  ['tensor', '张量'],
  ['set', '集合'],
  ['function', '函数'],
  ['distribution', '分布'],
  ['other', '其他']
] as const;

interface SymbolLocal {
  symbol_tab: 'table' | 'review';
  selected_symbol_id: string | null;
  mapping_left: string | null;
  mapping_right: string | null;
  scroll_left: number;
  scroll_top: number;
}

function readLocal(raw: unknown): SymbolLocal {
  const v = raw as Partial<SymbolLocal>;
  return {
    symbol_tab: v.symbol_tab === 'review' ? 'review' : 'table',
    selected_symbol_id: typeof v.selected_symbol_id === 'string' ? v.selected_symbol_id : null,
    mapping_left: typeof v.mapping_left === 'string' ? v.mapping_left : null,
    mapping_right: typeof v.mapping_right === 'string' ? v.mapping_right : null,
    scroll_left: Number(v.scroll_left ?? 0) || 0,
    scroll_top: Number(v.scroll_top ?? 0) || 0
  };
}

export function SymbolReviewTool({
  view,
  papers,
  session,
  onCommand,
  onOpen
}: {
  view: ToolViewInstance;
  papers: readonly PaperAsset[];
  session: SymbolReviewSession;
  onCommand: (action: ViewCommand) => boolean;
  onOpen: (entry: EvidenceRecord) => void;
}) {
 const composition=useToolCompositionGuard(session,view.view_id);
  const store = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const local = readLocal(view.local_state);
  // 画布 local_state 是持久权威；mirror 承载本渲染周期内的即时选择，等 view 回写后同步。
  const [mirror, setMirror] = useState(local);
  useEffect(() => {
    setMirror(local);
  }, [view.local_state]);

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState({
    paperVersionId: '',
    notation: '',
    meaning: '',
    unit: '',
    shape: '',
    domain: '',
    sectionScope: '',
    personalNotation: '',
    pageIndex: '0',
    quote: ''
  });
  const [condition, setCondition] = useState('');
  const [question, setQuestion] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [remoteConflict, setRemoteConflict] = useState<SymbolRecord | null>(null);
  const [dismissedRecovery, setDismissedRecovery] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const formBase = useRef<SymbolFormBase | null>(null);
  const pendingKind = useRef('');

  const blocked = store.busy || store.pending || Boolean(store.recoveryProblem) || store.status !== 'ready';
  const dirty = Boolean(
    form.notation ||
      form.meaning ||
      form.sectionScope ||
      form.unit ||
      form.domain ||
      form.personalNotation ||
      form.quote ||
      condition ||
      question ||
      reviewNote
  );
  const latestDirty = useRef(dirty);
  latestDirty.current = dirty;
  const currentView = useRef(view.view_id);
  currentView.current = view.view_id;
  const discardInFlight = useRef(false);
  const discardAttempt = useRef(0);
  const [discardPending, setDiscardPending] = useState(false);
  const [discardEpoch, setDiscardEpoch] = useState(0);
  useEffect(() => {
    discardAttempt.current++;
    discardInFlight.current = false;
    setDiscardPending(false);
  }, [view.view_id, session]);

  const recoverySignature = JSON.stringify({ ...form, condition, question, reviewNote, formBase: draftBaseOf(formBase.current) });
  const latestRecovery = useRef(recoverySignature);
  latestRecovery.current = recoverySignature;
  const recoveryAlive = useRef(true);
  const recoveryEditGeneration = useRef(0);
  useLayoutEffect(() => {
    recoveryEditGeneration.current++;
    session.setFormDirty(view.view_id, dirty);
    session.setFormRecoveryReady(view.view_id, !dirty);
  }, [session, view.view_id, dirty, recoverySignature]);

  useEffect(() => { recoveryAlive.current = true; return () => {
    recoveryAlive.current = false;
    session.setFormDirty(view.view_id, false);
    session.setFormRecoveryReady(view.view_id, false);
  }; }, [session, view.view_id]);

  useEffect(() => {
    void session.refresh(6000);
    void session.loadRecovery();
  }, [session]);

  const recoveredEntry = store.recoveredEntries.find(e => e.record.viewId === view.view_id);
  const hasRecoverableDraft = Boolean(
    recoveredEntry?.record.draft &&
      (recoveredEntry.record.draft.notation ||
        recoveredEntry.record.draft.meaning ||
        recoveredEntry.record.draft.sectionScope ||
        recoveredEntry.record.draft.unit ||
        recoveredEntry.record.draft.domain ||
        recoveredEntry.record.draft.personalNotation ||
        recoveredEntry.record.draft.quote ||
        recoveredEntry.record.draft.condition ||
        recoveredEntry.record.draft.question ||
        recoveredEntry.record.draft.reviewNote)
  );

  // 恢复本地输入
  function restoreDraft() {
    if (!recoveredEntry?.record.draft) return;
    const d = recoveredEntry.record.draft;
    setForm({
      paperVersionId: d.paperVersionId || '',
      notation: d.notation || '',
      meaning: d.meaning || '',
      unit: d.unit || '',
      shape: d.shape || '',
      domain: d.domain || '',
      sectionScope: d.sectionScope || '',
      personalNotation: d.personalNotation || '',
      pageIndex: d.pageIndex || '0',
      quote: d.quote || ''
    });
    setCondition(d.condition || '');
    setQuestion(d.question || '');
    setReviewNote(d.reviewNote || '');
    if (d.formBase) {
      formBase.current = restoreFormBase(d.formBase);
    }
    setDismissedRecovery(true);
    setNotice('已恢复本地输入，并保持基线版本。');
  }

  // 放弃本地草稿
  async function discardDraft() {
    if (discardInFlight.current || store.busy || store.pending) return;
    const ok = window.confirm('确认放弃此视图未保存草稿吗？放弃后无法恢复。');
    if (!ok) return;
    const owner = view.view_id;
    const editGeneration = recoveryEditGeneration.current;
    const attempt = ++discardAttempt.current;
    discardInFlight.current = true;
    setDiscardPending(true);
    const gen = session.getGeneration(view.view_id);
    try {
      const r = await session.discardRecovery(owner, gen);
      if (!recoveryAlive.current || currentView.current !== owner || attempt !== discardAttempt.current) return;
      if (r?.status === 'saved') {
        if (editGeneration !== recoveryEditGeneration.current) {
          session.setFormDirty(owner, latestDirty.current);
          session.setFormRecoveryReady(owner, !latestDirty.current);
          setDiscardEpoch(value => value + 1);
          setDismissedRecovery(true);
          setNotice('已放弃确认时的旧草稿，等待期间的新输入保留，正在按最新恢复状态保存。');
          return;
        }
        clearSymbol();
        setCondition('');
        setQuestion('');
        setReviewNote('');
        setDismissedRecovery(true);
        setNotice('已放弃未保存草稿。');
      } else {
        setError(r?.message || '放弃草稿失败，请重试。');
      }
    } finally {
      if (attempt === discardAttempt.current) {
        discardInFlight.current = false;
        if (recoveryAlive.current && currentView.current === owner) setDiscardPending(false);
      }
    }
  }

  // 键入防抖自动存草稿（300ms），保留原始输入，锁定基线
  useEffect(() => {
    if (!dirty || discardPending || store.busy || store.pending || store.recoveryProblem) return;
    const timer = setTimeout(() => {
      const currentGen = session.getGeneration(view.view_id);
      const capturedSignature = recoverySignature;
      const capturedGeneration = recoveryEditGeneration.current;
      void session.saveDraft(
        view.view_id,
        form.paperVersionId,
        {
          ...form,
          condition,
          question,
          reviewNote,
          formBase: draftBaseOf(formBase.current)
        },
        currentGen
      ).then(result => {
        if (recoveryAlive.current && recoveryEditGeneration.current === capturedGeneration && latestRecovery.current === capturedSignature) {
          session.setFormRecoveryReady(view.view_id, result?.status === 'saved');
        }
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [form, condition, question, reviewNote, dirty, discardPending, discardEpoch, store.busy, store.pending,store.recoveryProblem, view.view_id, session]);

  function clearSymbol() {
    setForm(f => ({
      paperVersionId: f.paperVersionId,
      notation: '',
      meaning: '',
      unit: '',
      shape: '',
      domain: '',
      sectionScope: '',
      personalNotation: '',
      pageIndex: '0',
      quote: ''
    }));
    formBase.current = null;
    setRemoteConflict(null);
  }

  async function retry() {
    const r = await session.retry();
    if (r.status === 'saved' || r.status === 'already_applied') {
      if (pendingKind.current === 'symbol') clearSymbol();
      setCondition('');
      setQuestion('');
      setReviewNote('');
      setError('');
      setNotice('原请求已确认保存。');
      pendingKind.current = '';
      setDismissedRecovery(true);
    } else if (r.status === 'conflict') {
      setError('本次输入未保存，另一窗口已更新记录。原输入保留，请核对后再提交。');
    } else if (r.status === 'read_only') {
      setError(r.message);
    }
  }

  useLayoutEffect(() => {
    if (scroll.current && store.status !== 'loading') {
      scroll.current.scrollLeft = mirror.scroll_left;
      scroll.current.scrollTop = mirror.scroll_top;
    }
  }, [view.view_id, store.status]);

  function patch(value: Partial<SymbolLocal>) {
    const next = { ...mirror, ...value };
    if (JSON.stringify(next) === JSON.stringify(mirror)) return;
    if (!onCommand({ type: 'UpdateViewState', view_id: view.view_id, local_state: next })) {
      setError('面板现场尚未保存，请保留窗口并重试。');
    } else {
      setMirror(next);
      setError('');
    }
  }

  function field<K extends keyof typeof form>(key: K, value: string) {
    if (blocked) return;
    const next = { ...form, [key]: value };
    const identity = [next.paperVersionId, next.notation.trim(), next.sectionScope.trim()];
    if (identity.every(Boolean)) {
      const k = JSON.stringify(identity);
      if (formBase.current?.key !== k) {
        const prior = session
          .symbols()
          .find(r => r.paperVersionId === identity[0] && r.notation === identity[1] && r.sectionScope === identity[2]);
        formBase.current = createFormBase(k, prior ? { id: prior.id, revision: prior.revision ?? 0 } : null);
      }
    }
    setForm(next);
  }

  function paperOf(id: string) {
    return papers.find(p => p.paperVersionId === id) ?? null;
  }

  async function saveSymbol() {
    setNotice('');
    setError('');
    const paper = paperOf(form.paperVersionId);
    if (!paper) {
      setError('请选择符号所属的论文版本（来源范围由你明确选择）。');
      return;
    }
    const notation = form.notation.trim(),
      meaning = form.meaning.trim(),
      sectionScope = form.sectionScope.trim();
    if (!notation || !meaning || !sectionScope) {
      setError('原写法、含义和论文/章节范围是必填项；主键不只用字符，范围不同即为不同符号。');
      return;
    }
    const pageIndex = Number(form.pageIndex);
    if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= paper.pageCount) {
      setError(`出处页码需为 0 到 ${paper.pageCount - 1} 的文件页序号。`);
      return;
    }
    const existing = session
      .symbols()
      .find(s => s.paperVersionId === paper.paperVersionId && s.notation === notation && s.sectionScope === sectionScope);
    const base = draftBaseOf(formBase.current ?? createFormBase(JSON.stringify([notation, sectionScope]), existing ? { id: existing.id, revision: existing.revision ?? 0 } : null));
    const requestId = 'symbol_save_' + crypto.randomUUID().replaceAll('-', '');
    const request = {
      ...(base.id ? { symbolId: base.id } : {}),
      expectedRevision: base.revision,
      requestId,
      paperVersionId: paper.paperVersionId,
      fields: {
        notation,
        meaning,
        unit: form.unit.trim() || null,
        shape: (form.shape || null) as SymbolRecord['shape'],
        domain: form.domain.trim() || null,
        sectionScope,
        personalNotation: form.personalNotation.trim() || null,
        anchor: {
          paper_version_id: paper.paperVersionId,
          asset_sha256: paper.sha256,
          page_index: pageIndex,
          page_label: null,
          coordinate_space: 'unrotated_crop_top_left_normalized' as const,
          rectangles: [[0, 0, 1, 1]] as [[number, number, number, number]],
          quote: form.quote.trim(),
          prefix: '',
          suffix: ''
        },
        note: ''
      }
    };
    const actionDto: SymbolPendingActionDTO = {
      method: 'save_symbol',
      requestId,
      viewId: view.view_id,
      paperVersionId: paper.paperVersionId,
      assetSha256: paper.sha256 ?? null,
      targetId: base.id ?? null,
      expectedRevision: base.revision,
      request,
      submittedAt: new Date().toISOString()
    };
    const currentGen = session.getGeneration(view.view_id);
    const draftPayload = {
      ...form,
      condition,
      question,
      reviewNote,
      formBase: draftBaseOf(formBase.current)
    };
    pendingKind.current = 'symbol';
    const r = await session.submitAction(actionDto, draftPayload, currentGen);
    if (r.status === 'saved' || r.status === 'already_applied') {
      setNotice('符号记录已保存。');
      clearSymbol();
      setDismissedRecovery(true);
    } else if (r.status === 'conflict') {
      setRemoteConflict(r.current);
      setError('另一窗口已更新这条符号记录；你的输入保留，请核对后重试。');
    } else {
      setError(r.status==='error'&&r.code==='SYMBOL_RECOVERY_CLEAR_UNCONFIRMED'?'':('message' in r ? r.message : '符号信息写入回执未确认，请保留原输入重试。'));
    }
  }

  async function setMapping(status: MappingStatus) {
    setNotice('');
    setError('');
    const left = mirror.mapping_left,
      right = mirror.mapping_right;
    if (!left || !right) {
      setError('请先在表格中勾选两个符号（可跨论文、也可同文不同章节）再设定映射。');
      return;
    }
    if (left === right) {
      setError('不能把一个符号映射到它自己。');
      return;
    }
    const existing = session
      .mappings()
      .find(m => [m.leftSymbolId, m.rightSymbolId].sort().join() === [left, right].sort().join());
    const conditionInput = condition;
    let conditionValue: string | null = null;
    if (status === 'conditionally_equivalent') {
      conditionValue = conditionInput.trim();
      if (!conditionValue) {
        setError('条件等价必须写明条件，未保存。');
        return;
      }
    }
    const requestId = 'symbol_map_' + crypto.randomUUID().replaceAll('-', '');
    const request = {
      ...(existing ? { mappingId: existing.id } : {}),
      leftSymbolId: left,
      rightSymbolId: right,
      expectedRevision: existing?.revision ?? 0,
      requestId,
      fields: { mappingStatus: status, condition: conditionValue, note: '' }
    };
    const actionDto: SymbolPendingActionDTO = {
      method: 'save_mapping',
      requestId,
      viewId: view.view_id,
      paperVersionId: null,
      assetSha256: null,
      targetId: existing?.id ?? null,
      expectedRevision: existing?.revision ?? 0,
      request,
      submittedAt: new Date().toISOString()
    };
    const currentGen = session.getGeneration(view.view_id);
    const draftPayload = {
      ...form,
      condition,
      question,
      reviewNote,
      formBase: draftBaseOf(formBase.current)
    };
    pendingKind.current = 'mapping';
    const r = await session.submitAction(actionDto, draftPayload, currentGen);
    if (r.status === 'saved' || r.status === 'already_applied') {
      setCondition('');
      setQuestion('');
      setReviewNote('');
      setNotice(`映射已保存：${MAPPING_LABEL[status]}。跨论文映射由你确认，软件不做全局替换。`);
      setDismissedRecovery(true);
    } else if (r.status === 'conflict') {
      setError('另一窗口已更新这条映射；请刷新后重试。');
    } else {
      setError(r.status==='error'&&r.code==='SYMBOL_RECOVERY_CLEAR_UNCONFIRMED'?'':('message' in r ? r.message : '符号信息写入回执未确认，请保留原输入重试。'));
    }
  }

  async function assess(symbolId: string, state: CognitionState) {
    setNotice('');
    setError('');
    const existing = session.cognitionFor(symbolId),
      symbol = session.symbols().find(s => s.id === symbolId);
    const entryQuestion = state === 'needs_review' && symbol ? question.trim() : null;
    const requestId = 'symbol_cog_' + crypto.randomUUID().replaceAll('-', '');
    const request = {
      ...(existing ? { cognitionId: existing.id } : {}),
      symbolId,
      expectedRevision: existing?.revision ?? 0,
      requestId,
      entry: { state, question: entryQuestion || null, note: null }
    };
    const actionDto: SymbolPendingActionDTO = {
      method: 'save_cognition',
      requestId,
      viewId: view.view_id,
      paperVersionId: symbol?.paperVersionId ?? null,
      assetSha256: null,
      targetId: symbolId,
      expectedRevision: existing?.revision ?? 0,
      request,
      submittedAt: new Date().toISOString()
    };
    const currentGen = session.getGeneration(view.view_id);
    const draftPayload = {
      ...form,
      condition,
      question,
      reviewNote,
      formBase: draftBaseOf(formBase.current)
    };
    pendingKind.current = 'cognition';
    const r = await session.submitAction(actionDto, draftPayload, currentGen);
    if (r.status === 'saved' || r.status === 'already_applied') {
      setCondition('');
      setQuestion('');
      setReviewNote('');
      setNotice(`自评已保存：${STATE_LABEL[state]}。状态可随时修改或回退，历史全部保留。`);
      setDismissedRecovery(true);
    } else if (r.status === 'conflict') {
      setError('另一窗口已更新这条自评；请核对后重试。');
    } else {
      setError(r.status==='error'&&r.code==='SYMBOL_RECOVERY_CLEAR_UNCONFIRMED'?'':('message' in r ? r.message : '符号信息写入回执未确认，请保留原输入重试。'));
    }
  }

  async function review(symbolId: string, action: ReviewAction) {
    setNotice('');
    setError('');
    const existing = session.cognitionFor(symbolId);
    if (!existing) {
      setError('请先给这个符号做一次自评，再记录复习动作。');
      return;
    }
    const note = reviewNote.trim();
    const requestId = 'symbol_rev_' + crypto.randomUUID().replaceAll('-', '');
    const request = {
      cognitionId: existing.id,
      symbolId,
      expectedRevision: existing.revision,
      requestId,
      entry: { action, note: note || null }
    };
    const actionDto: SymbolPendingActionDTO = {
      method: 'record_review',
      requestId,
      viewId: view.view_id,
      paperVersionId: null,
      assetSha256: null,
      targetId: symbolId,
      expectedRevision: existing.revision,
      request,
      submittedAt: new Date().toISOString()
    };
    const currentGen = session.getGeneration(view.view_id);
    const draftPayload = {
      ...form,
      condition,
      question,
      reviewNote,
      formBase: draftBaseOf(formBase.current)
    };
    pendingKind.current = 'review';
    const r = await session.submitAction(actionDto, draftPayload, currentGen);
    if (r.status === 'saved' || r.status === 'already_applied') {
      setCondition('');
      setQuestion('');
      setReviewNote('');
      setNotice(`复习动作已记录：${REVIEW_LABEL[action]}。复习动作不会自动升级或回退你的自评。`);
      setDismissedRecovery(true);
    } else if (r.status === 'conflict') {
      setError('另一窗口已更新这条记录；请核对后重试。');
    } else {
      setError(r.status==='error'&&r.code==='SYMBOL_RECOVERY_CLEAR_UNCONFIRMED'?'':('message' in r ? r.message : '符号信息写入回执未确认，请保留原输入重试。'));
    }
  }

  function jumpSource(symbol: SymbolRecord) {
    try {
      onOpen({ id: symbol.id, anchor: symbol.anchor } as EvidenceRecord);
      setNotice('已打开独立原文视图并定位出处页。');
    } catch (e) {
      setError(String((e as Error).message || '来源版本不匹配，无法回跳；符号记录保留。'));
    }
  }

  const symbols = session.symbols(),
    cognition = session.cognitions();
  const reviewQueue = symbols.filter(s => {
    const c = session.cognitionFor(s.id);
    return c && (c.currentState === 'needs_review' || c.entries.some(e => e.kind === 'review_action'));
  });
  const tab = local.symbol_tab;

  return (
    <section
      className="wb-symbol"
      data-testid={'symbol-tool-' + view.view_id}
      {...composition}
      data-view-id={view.view_id}
      aria-label="符号对照与复习"
    >
      <div className="wb-symbol-heading">
        <strong>符号与复习</strong>
        <span>
          {symbols.length} 个符号 · {session.mappings().length} 条映射 · {reviewQueue.length} 项待复习
        </span>
      </div>
      <p className="wb-symbol-scope">
        同一写法在不同论文或不同章节可以是不同含义：主键按“论文版本+写法+章节范围”区分；对照不修改原
        PDF，也不做全局替换。
      </p>
      <nav className="wb-symbol-tabs" aria-label="符号工作方式">
        <button aria-pressed={tab === 'table'} onClick={() => patch({ symbol_tab: 'table' })}>
          符号对照
        </button>
        <button aria-pressed={tab === 'review'} onClick={() => patch({ symbol_tab: 'review' })}>
          复习队列
        </button>
      </nav>

      {hasRecoverableDraft && !dismissedRecovery && (
        <div className="wb-symbol-recovery-banner" role="status" style={{ padding: '8px', background: '#eef2ff', border: '1px solid #c7d2fe', borderRadius: '4px', margin: '8px 0', display: 'flex', gap: '8px', alignItems: 'center' }}>
          <span>检测到本视图存在未保存草稿</span>
          <button onClick={restoreDraft}>恢复本地输入</button>
          <button disabled={discardPending||store.busy||store.pending} onClick={() => void discardDraft()}>放弃未保存草稿</button>
        </div>
      )}

      {store.recoveryProblem && <div role="alert" className="wb-symbol-error"><p>{store.recoveryProblem}</p><button type="button" disabled={store.busy||store.pending} onClick={()=>void session.loadRecovery()}>重新读取恢复记录</button></div>}
      {store.message && (
        <p className="wb-symbol-error" role="status">
          {store.message}
        </p>
      )}
      {store.pending && store.pendingOwner === view.view_id && (
        <div className="wb-symbol-retry">
          <button disabled={store.busy} onClick={() => void retry()}>
            {store.cleanupPending ? '重试确认恢复记录' : '重试原请求'}
          </button>
          <button disabled={store.busy} onClick={() => session.abandonPending()}>
            {store.cleanupPending ? '暂不处理，保留恢复记录' : '核对实际记录后解除重试'}
          </button>
        </div>
      )}

      <fieldset className="wb-symbol-controls" disabled={blocked}>
        {remoteConflict && (
          <div className="wb-symbol-error">
            <p>
              对方已保存：{remoteConflict.notation} · {remoteConflict.sectionScope} · 修订 {remoteConflict.revision}
            </p>
            <p>{remoteConflict.meaning}</p>
            <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
              <button
                onClick={() => {
                  const identity = [form.paperVersionId, form.notation.trim(), form.sectionScope.trim()];
                  if (
                    identity[0] !== remoteConflict.paperVersionId ||
                    identity[1] !== remoteConflict.notation ||
                    identity[2] !== remoteConflict.sectionScope
                  ) {
                    setError('当前输入的来源或范围已变化，请按新记录核对。');
                    return;
                  }
                  formBase.current = createFormBase(JSON.stringify(identity), { id: remoteConflict.id, revision: remoteConflict.revision });
                  setRemoteConflict(null);
                  setError('');
                  setNotice('已明确采用核对过的修订为基线，本地输入保持；请检查后再保存。');
                }}
              >
                核对后采用此修订为基线
              </button>
              <ConflictDraftExport key={view.view_id} viewId={view.view_id} getDraft={()=>({viewId:view.view_id,timestamp:new Date().toISOString(),localDraft:{...form,condition,question,reviewNote,base:formBase.current},remoteConflict})}/>
            </div>
          </div>
        )}
        {dirty && !store.pending && (
          <button
            disabled={store.busy}
            onClick={() => {
              clearSymbol();
              setCondition('');
              setQuestion('');
              setReviewNote('');
              setError('');
              setNotice('已明确清空本视图未保存输入，已提交记录保持。');
            }}
          >
            清空本视图未保存输入
          </button>
        )}
        {error && (
          <p className="wb-symbol-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="wb-symbol-status" role="status">
            {notice}
          </p>
        )}
        {store.status === 'read_only' && (
          <p className="wb-symbol-error" role="alert">
            {store.message}当前只读展示。
          </p>
        )}
        {store.status === 'loading' && <p role="status">正在读取符号记录…</p>}
        {store.status === 'error' && (
          <p className="wb-symbol-error" role="alert">
            {store.message}
            <button type="button" disabled={store.busy||store.pending} onClick={()=>void session.refresh(6000)}>重新读取符号记录</button>
          </p>
        )}

        <div
          className="wb-symbol-scroll nodrag nowheel nopan"
          ref={scroll}
          style={tab === 'review' ? { display: 'none' } : undefined}
          onScroll={e => {
            if (tab === 'table') patch({ scroll_left: e.currentTarget.scrollLeft, scroll_top: e.currentTarget.scrollTop });
          }}
        >
          <details className="wb-symbol-form" open={!symbols.length}>
            <summary>记录一个符号（原写法 · 含义 · 单位 · 形状 · 定义域 · 章节范围 · 个人习惯写法 · 出处）</summary>
            <div>
              <label>
                所属论文（来源范围）
                <select
                  aria-label="符号所属论文"
                  value={form.paperVersionId}
                  onChange={e => field('paperVersionId', e.target.value)}
                >
                  <option value="">请选择论文</option>
                  {papers.map(p => (
                    <option key={p.paperVersionId} value={p.paperVersionId}>
                      {p.fileName}（{p.pageCount} 页）
                    </option>
                  ))}
                </select>
              </label>
              <label>
                原写法
                <input
                  aria-label="符号原写法"
                  maxLength={200}
                  value={form.notation}
                  onChange={e => field('notation', e.target.value)}
                  placeholder="如 σ²、J(θ)"
                />
              </label>
              <label>
                含义
                <input
                  aria-label="符号含义"
                  maxLength={2000}
                  value={form.meaning}
                  onChange={e => field('meaning', e.target.value)}
                  placeholder="在这篇/这节里它表示什么"
                />
              </label>
              <label>
                单位
                <input
                  aria-label="符号单位"
                  maxLength={200}
                  value={form.unit}
                  onChange={e => field('unit', e.target.value)}
                  placeholder="可留空"
                />
              </label>
              <label>
                形状
                <select aria-label="符号形状" value={form.shape} onChange={e => field('shape', e.target.value)}>
                  {SHAPES.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                定义域/取值范围
                <input
                  aria-label="符号定义域"
                  maxLength={2000}
                  value={form.domain}
                  onChange={e => field('domain', e.target.value)}
                  placeholder="可留空"
                />
              </label>
              <label>
                论文/章节范围
                <input
                  aria-label="符号章节范围"
                  maxLength={300}
                  value={form.sectionScope}
                  onChange={e => field('sectionScope', e.target.value)}
                  placeholder="如 §3 方法 / §5 实验"
                />
              </label>
              <label>
                个人习惯写法
                <input
                  aria-label="个人习惯写法"
                  maxLength={200}
                  value={form.personalNotation}
                  onChange={e => field('personalNotation', e.target.value)}
                  placeholder="可留空"
                />
              </label>
              <label>
                出处页（文件页序，0 起）
                <input
                  aria-label="出处页序"
                  value={form.pageIndex}
                  onChange={e => field('pageIndex', e.target.value)}
                  inputMode="numeric"
                />
              </label>
              <label>
                出处摘录文字
                <input
                  aria-label="出处摘录"
                  maxLength={2000}
                  value={form.quote}
                  onChange={e => field('quote', e.target.value)}
                  placeholder="原文里这个符号出现的上下文"
                />
              </label>
              <button data-testid="symbol-save" onClick={() => void saveSymbol()}>
                保存符号记录
              </button>
            </div>
          </details>

          <p className="wb-symbol-note">出处按手工指定的整页定位；尚未选择精确文本或矩形，不代表摘录已经核验。</p>
          <label className="wb-symbol-inline">
            条件等价说明
            <input
              aria-label="条件等价说明"
              value={condition}
              maxLength={2000}
              onChange={e => setCondition(e.target.value)}
              placeholder="仅设为条件等价时必填"
            />
          </label>
          <label className="wb-symbol-inline">
            关联问题
            <input
              aria-label="自评关联问题"
              value={question}
              maxLength={500}
              onChange={e => setQuestion(e.target.value)}
              placeholder="自评需要复习时，可保留具体问题"
            />
          </label>

          <div className="wb-symbol-mapping">
            <span>
              映射两端（已选 {Number(Boolean(mirror.mapping_left)) + Number(Boolean(mirror.mapping_right))}/2）：
            </span>
            <code>{labelOf(symbols, mirror.mapping_left)}</code>
            <code>{labelOf(symbols, mirror.mapping_right)}</code>
            <span>状态由你明确选择：</span>
            {MAPPING_ORDER.map(status => (
              <button
                key={status}
                aria-label={'设定映射 ' + MAPPING_LABEL[status]}
                onClick={() => void setMapping(status)}
              >
                {MAPPING_LABEL[status]}
              </button>
            ))}
          </div>

          {!symbols.length ? (
            <div className="wb-symbol-empty">
              <strong>先记录第一批符号</strong>
              <p>同一写法在不同论文/章节可重复记录；映射在两个符号之间建立。</p>
            </div>
          ) : (
            <table className="wb-symbol-table">
              <thead>
                <tr>
                  <th />
                  <th>原写法</th>
                  <th>含义</th>
                  <th>单位</th>
                  <th>形状</th>
                  <th>定义域</th>
                  <th>章节范围</th>
                  <th>个人写法</th>
                  <th>当前自评</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {symbols.map(s => {
                  const c = session.cognitionFor(s.id);
                  return (
                    <tr key={s.id} data-symbol-id={s.id} data-symbol-paper={s.paperVersionId}>
                      <td>
                        <input
                          aria-label={'映射选择 ' + s.notation}
                          type="checkbox"
                          checked={mirror.mapping_left === s.id || mirror.mapping_right === s.id}
                          onChange={e => {
                            const cur = mirror;
                            if (!e.target.checked) {
                              patch({
                                mapping_left: cur.mapping_left === s.id ? null : cur.mapping_left,
                                mapping_right: cur.mapping_right === s.id ? null : cur.mapping_right
                              });
                            } else if (!cur.mapping_left) {
                              patch({ mapping_left: s.id });
                            } else if (!cur.mapping_right && cur.mapping_left !== s.id) {
                              patch({ mapping_right: s.id });
                            } else {
                              patch({ mapping_left: s.id, mapping_right: null });
                            }
                          }}
                        />
                      </td>
                      <td>
                        <b>{s.notation}</b>
                      </td>
                      <td>{s.meaning}</td>
                      <td>{s.unit ?? '—'}</td>
                      <td>{s.shape ? SHAPES.find(([v]) => v === s.shape)?.[1] ?? s.shape : '—'}</td>
                      <td>{s.domain ?? '—'}</td>
                      <td>{s.sectionScope}</td>
                      <td>{s.personalNotation ?? '—'}</td>
                      <td>{c?.currentState ? STATE_LABEL[c.currentState] : '未自评'}</td>
                      <td>
                        <button aria-label={'查看原文 ' + s.notation} onClick={() => jumpSource(s)}>
                          查看原文 ↗
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {session.mappings().length > 0 && (
            <div className="wb-symbol-mapping-list">
              <h4>已保存映射（{session.mappings().length}）</h4>
              {session.mappings().map(m => (
                <p key={m.id} data-mapping-id={m.id}>
                  {labelOf(symbols, m.leftSymbolId)} ↔ {labelOf(symbols, m.rightSymbolId)}：
                  <b>{MAPPING_LABEL[m.mappingStatus]}</b>
                  {m.condition ? `（条件：${m.condition}）` : ''}
                </p>
              ))}
            </div>
          )}

          {symbols.length > 0 && (
            <div className="wb-symbol-assess">
              <h4>自评（只来自你的明确选择；可修改可回退）</h4>
              {symbols.map(s => {
                const c = session.cognitionFor(s.id);
                return (
                  <p key={s.id}>
                    <b>{s.notation}</b>（{s.sectionScope}）当前：{c?.currentState ? STATE_LABEL[c.currentState] : '未自评'}
                    {STATE_ORDER.map(state => (
                      <button
                        key={state}
                        aria-label={`自评 ${s.notation} ${STATE_LABEL[state]}`}
                        onClick={() => void assess(s.id, state)}
                      >
                        {STATE_LABEL[state]}
                      </button>
                    ))}
                  </p>
                );
              })}
            </div>
          )}
        </div>

        <div
          className="wb-symbol-scroll nodrag nowheel nopan"
          style={tab === 'table' ? { display: 'none' } : undefined}
        >
          <label className="wb-symbol-inline">
            复习说明
            <input
              aria-label="复习说明"
              value={reviewNote}
              maxLength={2000}
              onChange={e => setReviewNote(e.target.value)}
              placeholder="记录你刚才的问题或新理解"
            />
          </label>
          {!reviewQueue.length ? (
            <div className="wb-symbol-empty">
              <strong>当前没有待复习符号</strong>
              <p>自评为“需要复习”、或记录过“忘记了/解释有问题”的符号会出现在这里。</p>
            </div>
          ) : (
            reviewQueue.map(s => {
              const c = session.cognitionFor(s.id)!;
              return (
                <article
                  className="wb-symbol-card"
                  key={s.id}
                  data-testid={'review-card-' + s.id}
                  data-review-card={s.id}
                >
                  <header>
                    <b>{s.notation}</b>
                    <span>{s.meaning}</span>
                  </header>
                  <p>
                    {paperOf(s.paperVersionId)?.fileName ?? '原件不在当前库'} · {s.sectionScope} · 当前自评：
                    {c.currentState ? STATE_LABEL[c.currentState] : '未自评'}
                  </p>
                  {c.entries
                    .slice(-3)
                    .reverse()
                    .map((e, i) => (
                      <small key={i}>
                        {e.kind === 'self_assessment' ? `自评 ${STATE_LABEL[e.state]}` : REVIEW_LABEL[e.action]} ·{' '}
                        {e.at}
                      </small>
                    ))}
                  <div>
                    {(['forgot', 'explanation_problem', 'kept_new_understanding'] as ReviewAction[]).map(action => (
                      <button
                        key={action}
                        aria-label={`复习 ${s.notation} ${REVIEW_LABEL[action]}`}
                        onClick={() => void review(s.id, action)}
                      >
                        {REVIEW_LABEL[action]}
                      </button>
                    ))}
                    <button aria-label={'查看原文 ' + s.notation} onClick={() => jumpSource(s)}>
                      查看原文 ↗
                    </button>
                  </div>
                </article>
              );
            })
          )}
          <p className="wb-symbol-note">
            认知自评、研究适用性判断与实验已复现事件是三类独立记录：本面板只保存前一类，不生成综合掌握分。
          </p>
        </div>
      </fieldset>
    </section>
  );
}

function labelOf(symbols: readonly SymbolRecord[], id: string | null) {
  if (!id) return '（未选）';
  const s = symbols.find(x => x.id === id);
  return s ? `${s.notation}@${s.sectionScope}` : '（符号不在当前库）';
}

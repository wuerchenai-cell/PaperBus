/**
 * ResearchGoalsPanel.tsx
 *
 * 同库研究目标与逐篇筛选界面组件。
 * 遵循 R31 样式规范，支持专题与目标管理、逐篇筛选、CAS冲突保稿、离开保护与鉴别性测试。
 */

import React, { useEffect, useState, useMemo, useRef, useSyncExternalStore } from 'react';
import type{ResearchRecoveryApi}from'../../shared/research-recovery-api';
import{GoalsRecoveryController,type GoalsRecoveryState}from'./GoalsRecoveryController';
import{GoalsRecovery}from'./GoalsRecovery';
import {
  ResearchGoalApi,
  ResearchGoalSelection,
  GoalStatus,
  MembershipState,
} from '../../shared/research-goal-api';
import { PaperAsset } from '../../shared/workspace-api';
import {
  ResearchGoalsSession,
  MembershipDraft,
  GoalDraft,
  DossierDraft,
} from './ResearchGoalsSession';
import './research-goals.css';

export interface ResearchGoalsPanelProps {
  api: ResearchGoalApi;
  recoveryApi?:ResearchRecoveryApi;
  recoveryViewId?:string;
  papers: readonly PaperAsset[];
  initialSelection?: ResearchGoalSelection | null;
  /** 检索命中已定位到某个专题时传进来：只做定位与标记，不改动当前目标选择。 */
  focusedDossierId?: string | null;
  onSelectionChange?: (sel: ResearchGoalSelection | null) => void;
  onOpenPaper?: (paperVersionId: string) => void;
  onDirtyChange?: (isDirty: boolean) => void;
  sessionRef?: React.MutableRefObject<ResearchGoalsSession | null>;
}

const GOAL_STATUS_LABELS: Record<GoalStatus, string> = {
  draft: '草稿',
  in_progress: '推进中',
  converging: '收敛中',
  completed: '已完成',
  paused: '已暂停',
  archived: '已归档',
};

const MEMBERSHIP_STATE_LABELS: Record<MembershipState, string> = {
  to_screen: '待筛选',
  skimmed: '已粗读',
  deep_read: '已精读',
  background: '背景文献',
  deferred: '暂缓',
  excluded: '已排除',
  evidence_extracted: '已提取证据',
};

const noRecovery:GoalsRecoveryState={ready:true,status:'ready',message:'',candidates:[]};
const noSubscribe=()=>()=>{};
const noSnapshot=()=>noRecovery;
export function ResearchGoalsPanel({
  api,
  recoveryApi,
  recoveryViewId='research_goals',
  papers,
  initialSelection,
  focusedDossierId = null,
  onSelectionChange,
  onOpenPaper,
  onDirtyChange,
  sessionRef,
}: ResearchGoalsPanelProps): React.ReactElement {
  // 维护内部单例 session
  const session = useMemo(() => {
    return new ResearchGoalsSession(
      api,
      papers,
      initialSelection,
      onSelectionChange,
      onDirtyChange
    );
  }, [api]);
  const recovery=useMemo(()=>recoveryApi?new GoalsRecoveryController(session,recoveryApi,recoveryViewId):null,[session,recoveryApi,recoveryViewId]);
  const recoveryState=useSyncExternalStore(recovery?.subscribe??noSubscribe,recovery?.getSnapshot??noSnapshot,recovery?.getSnapshot??noSnapshot);
  useEffect(()=>{if(!recovery)return;void recovery.start();return()=>recovery.dispose();},[recovery]);
  const recoveryControls=recovery?<GoalsRecovery controller={recovery} session={session}/>:null;

  // 同步 session 到外界 ref（若提供）
  if (sessionRef) {
    sessionRef.current = session;
  }

  // 响应式监听 session 状态
  const [, setTick] = useState(0);
  const focusedDossierRef = useRef<HTMLDivElement | null>(null);
  // 「再次新建」会丢弃未保存稿时，先显式询问，不再静默覆盖（586 缺陷）
  const [blockedNew, setBlockedNew] = useState<
    { kind: 'dossier' } | { kind: 'goal'; dossierId: string } | null
  >(null);

  const requestNewDossier = (force = false) => {
    const res = session.startNewDossier(force);
    setBlockedNew(res.started ? null : { kind: 'dossier' });
  };

  const requestNewGoal = (dossierId: string, force = false) => {
    const res = session.startNewGoal(dossierId, force);
    setBlockedNew(res.started ? null : { kind: 'goal', dossierId });
  };
  useEffect(() => {
    const unsubscribe = session.subscribe(() => {
      setTick(t => t + 1);
    });
    session.load();
    return () => {
      unsubscribe();
    };
  }, [session]);

  // 同步 papers 变更
  useEffect(() => {
    session.setPapers(papers);
  }, [session, papers]);

  // 命中定位到的专题：滚动到可见位置，并只在这一层做标记（不改变选择）
  useEffect(() => {
    if (!focusedDossierId) return;
    const node = focusedDossierRef.current;
    if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' });
  }, [focusedDossierId, session]);

  const loadStatus = session.getLoadStatus();
  const loadError = session.getLoadErrorMessage();
  const snapshot = session.getSnapshot();
  const selection = session.getSelection();
  const pendingSelection = session.getPendingSelection();
  const dossierDraft = session.getDossierDraft();
  const goalDraft = session.getGoalDraft();
  const membershipDrafts = session.getMembershipDrafts();
  const selectionUnavailable = session.isSelectionUnavailable();
  const unconfirmedSave = session.hasUnconfirmedSaves();
  const canonicalUnconfirmed = session.hasUnconfirmedCanonicalSaves();
  const unresolvedConflict = session.hasUnresolvedConflicts();

  if (loadStatus === 'loading') {
    return (
      <div className="rg-container">
        {recoveryControls}
        <div className="rg-empty-state">
          <p>正在加载同库研究目标与筛选记录...</p>
        </div>
      </div>
    );
  }

  if (loadStatus === 'error') {
    return (
      <div className="rg-container">
        {recoveryControls}
        <div className="rg-empty-state">
          <h3 style={{ color: 'var(--pb-error)' }}>加载失败</h3>
          <p>{loadError || '无法连接到研究目标服务'}</p>
          <button
            className="rg-btn rg-btn-primary"
            onClick={() => session.load()}
            data-testid="btn-retry-load"
          >
            重试
          </button>
        </div>
      </div>
    );
  }

  const dossiers = snapshot?.dossiers ?? [];
  const goals = snapshot?.goals ?? [];

  return (
    <div className="rg-container" data-testid="research-goals-panel">
      {recoveryControls}
      <fieldset disabled={!recoveryState.ready} aria-label="研究目标与筛选编辑" style={{border:0,padding:0,margin:0,minWidth:0,display:'contents'}}>
      {/* 顶部栏 */}
      <header className="rg-header">
        <div className="rg-title-group">
          <h2>同库研究目标与筛选</h2>
          <span className="rg-tip-badge" title="单篇阅读无需先建目标，您可直接打开论文；如需体系化跟踪多个课题，可在此组织目标与逐篇筛选。">
            💡 提示：单篇阅读无需先建目标，加入目标不复制原件文件
          </span>
        </div>
        <div className="rg-header-actions">
          <button
            className="rg-btn rg-btn-sm"
            onClick={() => requestNewDossier()}
            data-testid="btn-create-dossier"
          >
            + 新建专题
          </button>
          <button
            className="rg-btn rg-btn-sm"
            onClick={() => session.load()}
            title="刷新数据"
            data-testid="btn-refresh"
          >
            刷新
          </button>
        </div>
      </header>

      {/* 主体分栏 */}
      <div className="rg-body">
        {/* 左侧栏：专题与目标 */}
        <aside className="rg-sidebar">
          <div className="rg-sidebar-header">
            <h3>专题与课题</h3>
          </div>
          <div className="rg-sidebar-list">
            {/* 新建专题表单 */}
            {dossierDraft && (
              <div className="rg-dossier-card" data-testid="form-new-dossier">
                <div className="rg-form-group">
                  <label>专题名称</label>
                  <input
                    type="text"
                    className="rg-input"
                    value={dossierDraft.title}
                    onChange={e => session.updateDossierDraft({ title: e.target.value })}
                    placeholder="输入专题标题 (1-300字)"
                    data-testid="input-dossier-title"
                  />
                </div>
                <div className="rg-form-group" style={{ marginTop: 6 }}>
                  <label>专题描述</label>
                  <textarea
                    className="rg-textarea"
                    style={{ minHeight: 48 }}
                    value={dossierDraft.description}
                    onChange={e => session.updateDossierDraft({ description: e.target.value })}
                    placeholder="输入专题描述 (可选)"
                    data-testid="input-dossier-desc"
                  />
                </div>
                {dossierDraft.saveError && (
                  <div className="rg-error-msg">{dossierDraft.saveError}</div>
                )}
                {dossierDraft.conflictNotice && (
                  <div className="rg-conflict-box" data-testid="dossier-conflict-box">
                    <div>
                      {dossierDraft.conflictNotice.message}。远端最新标题为: "
                      {dossierDraft.conflictNotice.current?.title}"。
                    </div>
                    <div className="rg-conflict-actions">
                      <button
                        className="rg-btn rg-btn-primary rg-btn-sm"
                        data-testid="btn-override-dossier-conflict"
                        onClick={() => session.resolveDossierConflict('keep_draft_and_override')}
                      >
                        保留我的草稿并覆盖
                      </button>
                      <button
                        className="rg-btn rg-btn-sm"
                        data-testid="btn-discard-dossier-conflict"
                        onClick={() => session.resolveDossierConflict('discard_draft_load_latest')}
                      >
                        放弃草稿，取远端版本
                      </button>
                    </div>
                  </div>
                )}
                <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                  <button
                    className="rg-btn rg-btn-primary rg-btn-sm"
                    disabled={dossierDraft.isSaving}
                    onClick={() => session.saveDossier()}
                    data-testid="btn-save-dossier"
                  >
                    {dossierDraft.isSaving ? '保存中...' : '确定保存'}
                  </button>
                  <button
                    className="rg-btn rg-btn-sm"
                    onClick={() => session.cancelDossierDraft()}
                  >
                    取消
                  </button>
                </div>
              </div>
            )}

            {dossiers.length === 0 && !dossierDraft && (
              <div style={{ padding: 16, color: 'var(--pb-text-muted)', fontSize: 13, textAlign: 'center' }}>
                暂无专题，点击上方“+ 新建专题”开始
              </div>
            )}

            {dossiers.map(dossier => {
              const dossierGoals = goals.filter(g => g.dossierIds.includes(dossier.id));
              return (
                <div
                  key={dossier.id}
                  className={`rg-dossier-card${focusedDossierId === dossier.id ? ' rg-dossier-focused' : ''}`}
                  data-testid={`dossier-card-${dossier.id}`}
                  data-focused={focusedDossierId === dossier.id ? 'true' : 'false'}
                  ref={focusedDossierId === dossier.id ? focusedDossierRef : undefined}
                >
                  <div className="rg-dossier-head">
                    <span className="rg-dossier-title">{dossier.title}</span>
                    <button
                      className="rg-btn rg-btn-sm"
                      style={{ padding: '2px 6px', minHeight: 28 }}
                      onClick={() => requestNewGoal(dossier.id)}
                      data-testid={`btn-create-goal-${dossier.id}`}
                      title="在此专题下新建目标"
                    >
                      + 目标
                    </button>
                  </div>
                  {dossier.description && (
                    <div className="rg-dossier-desc">{dossier.description}</div>
                  )}

                  <div className="rg-goal-item-list">
                    {dossierGoals.length === 0 && (
                      <div style={{ fontSize: 12, color: 'var(--pb-text-muted)', padding: '4px 6px' }}>
                        暂无目标
                      </div>
                    )}
                    {dossierGoals.map(goal => {
                      const isActive =
                        selection?.dossierId === dossier.id && selection?.goalId === goal.id;
                      return (
                        <div
                          key={goal.id}
                          className={`rg-goal-item ${isActive ? 'rg-active' : ''}`}
                          onClick={() => session.requestSelectGoal({ dossierId: dossier.id, goalId: goal.id })}
                          data-testid={`goal-item-${goal.id}`}
                        >
                          <span className="rg-goal-item-title">{goal.title}</span>
                          <span className="rg-goal-badge">
                            {GOAL_STATUS_LABELS[goal.goalStatus] || goal.goalStatus}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* 右侧内容区 */}
        <main className="rg-content">
          {focusedDossierId && dossiers.some(d => d.id === focusedDossierId) && (
            <div className="rg-inline-note" data-testid="dossier-focus-note" role="status">
              {`已定位到专题「${dossiers.find(d => d.id === focusedDossierId)!.title}」。${
                selection?.dossierId === focusedDossierId
                  ? '该专题下已选中的目标保持不变。'
                  : '专题命中不会自动选中其中的目标，请从左侧选择这个专题下的目标。'
              }`}
            </div>
          )}
          {selectionUnavailable && (
            <div className="rg-inline-warn" data-testid="research-selection-unavailable" role="alert">
              原布局选择的研究目标暂不可用（专题 {selection?.dossierId}，目标 {selection?.goalId}）。
              原选择已保留，请刷新或从左侧重新选择。
            </div>
          )}
          {unconfirmedSave && (
            <div className="rg-inline-warn" data-testid="research-unconfirmed-save" role="status">
              {canonicalUnconfirmed?'上次提交尚未确认，请先重试原请求。您可以继续输入；确认后新稿仍会保留，再次保存即可提交新稿。':'恢复副本尚未确认。请先查看恢复选择或重试恢复副本操作；当前输入会保留。'}
              确认前不能切换目标或放弃草稿。
            </div>
          )}
          {blockedNew && (
            <div className="rg-inline-warn" data-testid="unsaved-new-draft-warn" role="alert">
              <span>
                {unconfirmedSave ? '有尚未确认的提交，请先重试确认，再新建。' : unresolvedConflict ? '请先核对并处置当前冲突，再新建。' :
                  `当前有未保存的${blockedNew.kind === 'goal' ? '目标或筛选' : '专题'}草稿，继续新建会丢弃它。`}
              </span>
              <span className="rg-inline-warn-actions">
                <button
                  className="rg-btn rg-btn-primary rg-btn-sm"
                  disabled={unconfirmedSave || unresolvedConflict}
                  data-testid="unsaved-new-draft-continue"
                  onClick={() => {
                    if (blockedNew.kind === 'goal') requestNewGoal(blockedNew.dossierId, true);
                    else requestNewDossier(true);
                  }}
                >
                  丢弃草稿并新建
                </button>
                <button
                  className="rg-btn rg-btn-sm"
                  data-testid="unsaved-new-draft-cancel"
                  onClick={() => setBlockedNew(null)}
                >
                  保留草稿
                </button>
              </span>
            </div>
          )}
          {/* 新建/编辑目标区域 */}
          {goalDraft ? (
            <section className="rg-goal-meta-card" data-testid="goal-meta-card">
              <h3>
                <span>{goalDraft.isNew ? '新建研究目标' : `目标：${goalDraft.title}`}</span>
                <span className="rg-goal-badge">
                  {GOAL_STATUS_LABELS[goalDraft.goalStatus] || goalDraft.goalStatus}
                </span>
              </h3>

              <div className="rg-form-grid">
                <div className="rg-form-group rg-form-full">
                  <label>目标标题 *</label>
                  <input
                    type="text"
                    className="rg-input"
                    value={goalDraft.title}
                    onChange={e => session.updateGoalDraft({ title: e.target.value })}
                    placeholder="简明清晰的目标标题 (1-300字)"
                    data-testid="input-goal-title"
                  />
                </div>

                <div className="rg-form-group rg-form-full">
                  <label>核心问题 (Core Question) *</label>
                  <textarea
                    className="rg-textarea"
                    value={goalDraft.coreQuestion}
                    onChange={e => session.updateGoalDraft({ coreQuestion: e.target.value })}
                    placeholder="此研究目标旨在解答什么核心学术或工程问题？(1-2000字)"
                    data-testid="input-goal-core-question"
                  />
                </div>

                <div className="rg-form-group">
                  <label>完成条件 (Completion Criteria)</label>
                  <textarea
                    className="rg-textarea"
                    value={goalDraft.completionCriteria}
                    onChange={e => session.updateGoalDraft({ completionCriteria: e.target.value })}
                    placeholder="满足哪些指标或证据时认为目标收敛或完成？(可选)"
                    data-testid="input-goal-completion-criteria"
                  />
                </div>

                <div className="rg-form-group">
                  <label>比较维度 (Comparison Fields，以逗号分隔)</label>
                  <textarea
                    className="rg-textarea"
                    value={goalDraft.comparisonFieldsText}
                    onChange={e => session.updateGoalDraft({ comparisonFieldsText: e.target.value })}
                    placeholder="如：模型架构, 数据集, 准确率, 训练代价"
                    data-testid="input-goal-comparison-fields"
                  />
                </div>

                <div className="rg-form-group">
                  <label>研究推进状态</label>
                  <select
                    className="rg-select"
                    value={goalDraft.goalStatus}
                    onChange={e => session.updateGoalDraft({ goalStatus: e.target.value as GoalStatus })}
                    data-testid="select-goal-status"
                  >
                    <option value="draft">草稿 (draft)</option>
                    <option value="in_progress">推进中 (in_progress)</option>
                    <option value="converging">收敛中 (converging)</option>
                    <option value="completed">已完成 (completed)</option>
                    <option value="paused">已暂停 (paused)</option>
                    <option value="archived">已归档 (archived)</option>
                  </select>
                </div>

                <div className="rg-form-group" style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'flex-end' }}>
                  <button
                    className="rg-btn rg-btn-primary"
                    disabled={goalDraft.isSaving}
                    onClick={() => session.saveGoal()}
                    data-testid="btn-save-goal"
                  >
                    {goalDraft.isSaving ? '保存中...' : '保存目标设定'}
                  </button>
                </div>
              </div>

              {goalDraft.saveError && (
                <div className="rg-error-msg" data-testid="goal-save-error">
                  {goalDraft.saveError}
                </div>
              )}

              {/* 目标冲突核对框 */}
              {goalDraft.conflictNotice && (
                <div className="rg-conflict-box" data-testid="goal-conflict-box">
                  <div>
                    <strong>并发冲突提示：</strong>
                    {goalDraft.conflictNotice.message}。最新远端标题为: "
                    {goalDraft.conflictNotice.current?.title}"。
                  </div>
                  <div className="rg-conflict-actions">
                    <button
                      className="rg-btn rg-btn-primary rg-btn-sm"
                      onClick={() => session.resolveGoalConflict('keep_draft_and_override')}
                      data-testid="btn-override-goal-conflict"
                    >
                      以当前草稿重新保存
                    </button>
                    <button
                      className="rg-btn rg-btn-sm"
                      onClick={() => session.resolveGoalConflict('discard_draft_load_latest')}
                      data-testid="btn-discard-goal-conflict"
                    >
                      放弃本地修改，载入最新
                    </button>
                  </div>
                </div>
              )}
            </section>
          ) : (
            <div className="rg-empty-state">
              <h3>请在左侧选择或新建一个研究目标</h3>
              <p>
                选择目标后，您可以在此统一浏览本库全部文献版本，并针对当前目标独立记录阅读用途、筛选状态与排除理由。
              </p>
            </div>
          )}

          {/* 逐篇筛选列表 */}
          {selection && !selectionUnavailable && !goalDraft?.isNew && (
            <section className="rg-screening-section" data-testid="screening-section">
              <div className="rg-screening-head">
                <h3>逐篇文献筛选与纳入</h3>
                <span style={{ fontSize: 12, color: 'var(--pb-text-muted)' }}>
                  共 {membershipDrafts.size} 篇文献记录（独立于其他研究目标）
                </span>
              </div>

              <div className="rg-paper-card-list">
                {Array.from(membershipDrafts.entries()).map(([key, draft]) => {
                  const isExcluded = draft.membershipState === 'excluded';
                  return (
                    <div
                      key={key}
                      className={`rg-paper-card ${draft.isLegacyUnbound ? 'rg-legacy' : ''}`}
                      data-testid={`paper-card-${key}`}
                    >
                      <div className="rg-paper-header">
                        <div>
                          <div className="rg-paper-title">{draft.fileName}</div>
                          <div className="rg-paper-meta">
                            {draft.isLegacyUnbound
                              ? '历史未绑定版本关系（只读），请勿猜测版本'
                              : `版本识别码: ${draft.paperVersionId}`}
                          </div>
                        </div>

                        {!draft.isLegacyUnbound && onOpenPaper && (
                          <button
                            className="rg-btn rg-btn-sm"
                            onClick={() => onOpenPaper(draft.paperVersionId)}
                            data-testid={`btn-open-paper-${draft.paperVersionId}`}
                            title="在阅读器中直接打开并研读此篇论文"
                          >
                            📖 阅读原文
                          </button>
                        )}
                      </div>

                      {draft.isLegacyUnbound ? (
                        <div style={{ fontSize: 13, color: 'var(--pb-text-muted)', padding: '6px 0' }}>
                          此条目为早前历史记录，未明确关联具体的论文版本文件。按协议保持只读，不进行隐式绑定。
                          状态：{MEMBERSHIP_STATE_LABELS[draft.membershipState] || draft.membershipState}，
                          用途：{draft.purpose || '无'}。
                        </div>
                      ) : (
                        <>
                          <div className={`rg-screening-fields ${isExcluded ? 'rg-with-exclusion' : ''}`}>
                            <div className="rg-field-col">
                              <label>筛选状态 *</label>
                              <select
                                className="rg-select"
                                value={draft.membershipState}
                                onChange={e =>
                                  session.updateMembershipDraft(draft.paperVersionId, {
                                    membershipState: e.target.value as MembershipState,
                                  })
                                }
                                data-testid={`select-membership-state-${draft.paperVersionId}`}
                              >
                                <option value="to_screen">待筛选 (to_screen)</option>
                                <option value="skimmed">已粗读 (skimmed)</option>
                                <option value="deep_read">已精读 (deep_read)</option>
                                <option value="background">背景文献 (background)</option>
                                <option value="deferred">暂缓 (deferred)</option>
                                <option value="excluded">排除 (excluded)</option>
                                <option value="evidence_extracted">已提取证据 (evidence_extracted)</option>
                              </select>
                            </div>

                            <div className="rg-field-col">
                              <label>针对本目标的用途 (Purpose)</label>
                              <input
                                type="text"
                                className="rg-input"
                                value={draft.purpose}
                                onChange={e =>
                                  session.updateMembershipDraft(draft.paperVersionId, {
                                    purpose: e.target.value,
                                  })
                                }
                                placeholder="如：提供基线比对模型"
                                data-testid={`input-membership-purpose-${draft.paperVersionId}`}
                              />
                            </div>

                            <div className="rg-field-col">
                              <label>相关性说明 (Relevance)</label>
                              <input
                                type="text"
                                className="rg-input"
                                value={draft.relevance}
                                onChange={e =>
                                  session.updateMembershipDraft(draft.paperVersionId, {
                                    relevance: e.target.value,
                                  })
                                }
                                placeholder="说明与本课题问题的关联程度"
                                data-testid={`input-membership-relevance-${draft.paperVersionId}`}
                              />
                            </div>

                            {isExcluded && (
                              <div className="rg-field-col">
                                <label style={{ color: 'var(--pb-error)' }}>排除理由 (必填) *</label>
                                <input
                                  type="text"
                                  className="rg-input"
                                  style={{ borderColor: 'var(--pb-error)' }}
                                  value={draft.exclusionReason}
                                  onChange={e =>
                                    session.updateMembershipDraft(draft.paperVersionId, {
                                      exclusionReason: e.target.value,
                                    })
                                  }
                                  placeholder="排除必须填写具体原因"
                                  data-testid={`input-membership-exclusion-${draft.paperVersionId}`}
                                />
                              </div>
                            )}
                          </div>

                          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                            <button
                              className="rg-btn rg-btn-primary rg-btn-sm"
                              disabled={draft.isSaving}
                              onClick={() => session.saveMembership(draft.paperVersionId)}
                              data-testid={`btn-save-membership-${draft.paperVersionId}`}
                            >
                              {draft.isSaving ? '保存中...' : '保存筛选'}
                            </button>
                          </div>

                          {draft.saveError && (
                            <div
                              className="rg-error-msg"
                              data-testid={`error-membership-${draft.paperVersionId}`}
                            >
                              {draft.saveError}
                            </div>
                          )}

                          {draft.conflictNotice && (
                            <div
                              className="rg-conflict-box"
                              data-testid={`conflict-membership-${draft.paperVersionId}`}
                            >
                              <div>
                                <strong>并发冲突：</strong>
                                {draft.conflictNotice.message}。远端最新状态为: "
                                {MEMBERSHIP_STATE_LABELS[draft.conflictNotice.current?.membershipState ?? 'to_screen']}"。
                              </div>
                              <div className="rg-conflict-actions">
                                <button
                                  className="rg-btn rg-btn-primary rg-btn-sm"
                                  onClick={() =>
                                    session.resolveMembershipConflict(
                                      draft.paperVersionId,
                                      'keep_draft_and_override'
                                    )
                                  }
                                  data-testid={`btn-override-conflict-${draft.paperVersionId}`}
                                >
                                  以我的草稿重新保存
                                </button>
                                <button
                                  className="rg-btn rg-btn-sm"
                                  onClick={() =>
                                    session.resolveMembershipConflict(
                                      draft.paperVersionId,
                                      'discard_draft_load_latest'
                                    )
                                  }
                                  data-testid={`btn-discard-conflict-${draft.paperVersionId}`}
                                >
                                  放弃我的修改，载入远端
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </main>
      </div>

      {/* 离开/切换保护确认弹窗 */}
      {pendingSelection !== null && (
        <div className="rg-modal-overlay" data-testid="leave-confirm-modal">
          <div className="rg-modal">
            <h4>未保存内容保护</h4>
            <p>
              {unconfirmedSave ? '提交尚未确认，请先重试原请求，确认前不能切换目标。' :
                '检测到当前研究目标或文献筛选存在未保存的本地草稿。切换到新目标将丢弃这些本地未保存的内容；如有冲突请先明确处置。'}
            </p>
            <div className="rg-modal-actions">
              <button
                className="rg-btn rg-btn-danger"
                disabled={unconfirmedSave || unresolvedConflict}
                onClick={() => session.confirmPendingSwitch()}
                data-testid="btn-confirm-switch"
              >
                放弃修改并切换
              </button>
              <button
                className="rg-btn"
                onClick={() => session.cancelPendingSwitch()}
                data-testid="btn-cancel-switch"
              >
                取消，继续编辑
              </button>
            </div>
          </div>
        </div>
      )}
      </fieldset>
    </div>
  );
}
export default ResearchGoalsPanel;

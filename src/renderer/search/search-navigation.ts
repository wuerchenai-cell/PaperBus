import {LocalReadTimeout,withLocalReadDeadline} from '../async/local-read-deadline';
/**
 * 检索命中 → 研究目标/专题的精确定位。
 *
 * 设计约束（来自返修任务书）：
 * 1. 只认研究库里的**真实记录**：命中的 goalId/dossierId 必须能在当前快照里找到，
 *    且目标确实归入该专题；找不到就明确说失效，不落到别的实体。
 * 2. 不猜身份：不用同名、数组第一项、上一次目标或未核验的命中字段顶替真实实体；
 *    目标横跨多个专题而又无法确定是哪一个时，交回用户选择。
 * 3. 沿用既有保护：研究表单有脏稿/未决提交时，切换必须走会话的既有门禁，
 *    拒绝时保留原稿与原选择，绝不先写新选择再显示旧草稿。
 * 4. 慢响应不能覆盖新选择：调用方给单调 token，回来时代次不符就整体丢弃。
 *
 * 这里只做「解析 + 编排」，不碰 DOM，也不自行持久化：持久化与会话由宿主注入，
 * 这样工作台里跑的是同一条路径，测试也能用真实会话验证门禁。
 */
import type { ResearchGoalSelection, ResearchGoalSnapshot, ResearchListResult } from '../../shared/research-goal-api';
import type { SearchHit } from '../../shared/search-api';

export type SearchNavTarget =
  | { kind: 'goal'; dossierId: string; goalId: string; dossierTitle: string; goalTitle: string }
  | { kind: 'dossier'; dossierId: string; dossierTitle: string };

export type SearchNavResolution =
  | { ok: true; target: SearchNavTarget; revisionDrift: boolean }
  | { ok: false; code: string; message: string };

const label = (value: string): string => (value.length > 80 ? value.slice(0, 80) + '…' : value);

/**
 * 把命中解析成"真实存在且关系成立"的导航目标。纯函数，便于逐条核对码表。
 */
export function resolveSearchTarget(
  snapshot: ResearchGoalSnapshot,
  hit: SearchHit,
  current: ResearchGoalSelection | null,
): SearchNavResolution {
  if (hit.kind === 'dossier') {
    if (!hit.dossierId) return { ok: false, code: 'SEARCH_TARGET_INCOMPLETE', message: '这条专题命中缺少专题 ID，无法定位；命中记录保留。' };
    const dossier = snapshot.dossiers.find((item) => item.id === hit.dossierId);
    if (!dossier) {
      return { ok: false, code: 'SEARCH_TARGET_GONE', message: `这条命中指向的专题已失效（研究库中已不存在：${label(hit.dossierId)}）；原选择未改动。` };
    }
    return { ok: true, target: { kind: 'dossier', dossierId: dossier.id, dossierTitle: dossier.title }, revisionDrift: dossier.revision !== hit.entityRevision };
  }

  if (!hit.goalId) return { ok: false, code: 'SEARCH_TARGET_INCOMPLETE', message: '这条目标命中缺少目标 ID，无法定位；命中记录保留。' };
  const goal = snapshot.goals.find((item) => item.id === hit.goalId);
  if (!goal) {
    return { ok: false, code: 'SEARCH_TARGET_GONE', message: `这条命中指向的研究目标已失效（研究库中已不存在：${label(hit.goalId)}）；原选择未改动。` };
  }
  if (goal.goalStatus === 'archived') {
    return { ok: false, code: 'SEARCH_TARGET_ARCHIVED', message: `这条命中指向的研究目标「${label(goal.title)}」已归档；请先在目标面板中恢复或取消归档，原选择未改动。` };
  }
  if (hit.dossierId && !goal.dossierIds.includes(hit.dossierId)) {
    return { ok: false, code: 'SEARCH_TARGET_RELATION_STALE', message: `这条命中的专题归属已过期（目标已不在该专题下）；请刷新检索后再试，原选择未改动。` };
  }

  const dossiers = goal.dossierIds
    .map((id) => snapshot.dossiers.find((item) => item.id === id))
    .filter((item): item is ResearchGoalSnapshot['dossiers'][number] => Boolean(item));
  if (dossiers.length === 0) {
    return {
      ok: false,
      code: 'SEARCH_TARGET_NO_DOSSIER',
      message: `研究目标「${label(goal.title)}」当前没有所属专题（或所属专题已失效），无法在目标面板中定位；请先把它归入一个专题。`,
    };
  }

  const sameDossier = current ? dossiers.find((item) => item.id === current.dossierId) : undefined;
  if (sameDossier) {
    return {
      ok: true,
      target: { kind: 'goal', dossierId: sameDossier.id, goalId: goal.id, dossierTitle: sameDossier.title, goalTitle: goal.title },
      revisionDrift: goal.revision !== hit.entityRevision,
    };
  }
  if (dossiers.length === 1) {
    const only = dossiers[0]!;
    return {
      ok: true,
      target: { kind: 'goal', dossierId: only.id, goalId: goal.id, dossierTitle: only.title, goalTitle: goal.title },
      revisionDrift: goal.revision !== hit.entityRevision,
    };
  }
  return {
    ok: false,
    code: 'SEARCH_TARGET_AMBIGUOUS',
    message: `研究目标「${label(goal.title)}」同时属于 ${dossiers.length} 个专题（${dossiers.map((item) => label(item.title)).join('、')}），不能替你挑一个；请先在目标面板中选择所属专题。`,
  };
}

export interface SearchNavigationHost {
  /** 研究表单/其他保存者是否允许此刻切换（脏稿、未决提交、恢复只读都为 false）。 */
  canNavigate(): boolean;
  /** 开始一次导航：返回单调递增的令牌。 */
  beginNavigation(): number;
  /** 令牌是否仍然是最新一次导航（慢响应回来时用于丢弃）。 */
  isCurrent(token: number): boolean;
  /** 读当前研究库真实记录。 */
  listTargets(): Promise<ResearchListResult>;
  /** 工作区文档里已持久化的选择。 */
  currentSelection(): ResearchGoalSelection | null;
  /** 研究面板已打开时的真实会话（门禁在它手里）；未打开为 null。 */
  liveSession(): ResearchGoalsSessionLike | null;
  /** 会话不存在时直接持久化选择；返回是否确认写入。 */
  persistSelection(selection: ResearchGoalSelection | null): boolean;
  /** 标记被定位的专题（只影响面板显示，不改变选择）。 */
  focusDossier(dossierId: string | null): void;
  /** 打开研究目标面板；返回是否确实打开了。 */
  openPanel(): Promise<boolean>;
  /** 面向用户的一句话结果。 */
  report(message: string): void;
}

/** 只依赖 ResearchGoalsSession 的这几个方法，避免把整个会话实现耦进来。 */
export interface ResearchGoalsSessionLike {
  requestSelectGoal(target: ResearchGoalSelection | null, force?: boolean): { allowed: boolean; pending?: ResearchGoalSelection | null };
}

export type SearchNavOutcome =
  | { status: 'not-applicable' }
  | { status: 'stale' }
  | { status: 'selected'; target: SearchNavTarget }
  | { status: 'unchanged'; target: SearchNavTarget }
  | { status: 'blocked'; code: string; message: string };

const sameSelection = (a: ResearchGoalSelection | null, dossierId: string, goalId: string | null): boolean =>
  Boolean(a && a.dossierId === dossierId && (goalId === null || a.goalId === goalId));

/**
 * 执行一次导航。调用方负责把它接到真实工作台（选择持久化、面板、消息）上。
 */
export async function navigateToSearchTarget(host: SearchNavigationHost, hit: SearchHit): Promise<SearchNavOutcome> {
  if (hit.kind !== 'goal' && hit.kind !== 'dossier') return { status: 'not-applicable' };

  if (!host.canNavigate()) {
    const message = '当前研究表单有未保存的输入或尚未确认的提交，已保留原稿与原选择；请先保存或明确放弃后再从检索结果定位。';
    host.report(message);
    return { status: 'blocked', code: 'RESEARCH_FORM_DIRTY', message };
  }

  const token = host.beginNavigation();
  let listed: ResearchListResult;
  try {
    listed = await withLocalReadDeadline(()=>host.listTargets());
  } catch (error) {
    if (!host.isCurrent(token)) return { status: 'stale' };
    const timeout=error instanceof LocalReadTimeout;
    const message = timeout?'研究目标读取超时，原选择未改动；请重试。':'研究目标暂时无法读取，原选择未改动；请稍后重试。';
    host.report(message);
    return { status: 'blocked', code: timeout?'RESEARCH_LIST_TIMEOUT':'RESEARCH_LIST_UNAVAILABLE', message };
  }
  if (!host.isCurrent(token)) return { status: 'stale' };
  if (listed.status !== 'ready') {
    const message = `研究目标暂时无法读取（${listed.message}），原选择未改动。`;
    host.report(message);
    return { status: 'blocked', code: 'RESEARCH_LIST_UNAVAILABLE', message };
  }

  // The read can finish after the reader has started editing another form.
  // Recheck the same host gate before changing persisted selection or focus.
  if (!host.canNavigate()) {
    const message='读取期间产生了未保存输入或尚未确认的提交，原稿与原选择保持；请先处理后重试定位。';
    host.report(message);
    return {status:'blocked',code:'RESEARCH_FORM_DIRTY',message};
  }

  const resolution = resolveSearchTarget(listed.snapshot, hit, host.currentSelection());
  if (!resolution.ok) {
    host.report(resolution.message);
    return { status: 'blocked', code: resolution.code, message: resolution.message };
  }
  const target = resolution.target;

  if (target.kind === 'goal') {
    const selection: ResearchGoalSelection = { dossierId: target.dossierId, goalId: target.goalId };
    const alreadySelected = sameSelection(host.currentSelection(), target.dossierId, target.goalId);
    const session = host.liveSession();
    if (session) {
      const switched = session.requestSelectGoal(selection);
      if (!switched.allowed) {
        const message = switched.pending
          ? '当前研究表单有未保存草稿，已保留原稿与原选择；请先保存，或在上方确认框中选择「放弃修改并切换」。'
          : '当前研究表单尚未确认提交，已保留原选择；请先确认原请求后再定位。';
        host.report(message);
        return { status: 'blocked', code: 'RESEARCH_FORM_DIRTY', message };
      }
      if (!sameSelection(host.currentSelection(), target.dossierId, target.goalId)) {
        const message = '研究目标已在面板中切换，但选择尚未确认写入工作区；请保留窗口后重试。';
        host.report(message);
        return { status: 'blocked', code: 'RESEARCH_SELECTION_UNSAVED', message };
      }
    } else if (!alreadySelected) {
      if (!host.persistSelection(selection)) {
        const message = '研究目标选择未能写入工作区（布局只读或正在冲突），原选择已保留。';
        host.report(message);
        return { status: 'blocked', code: 'RESEARCH_SELECTION_UNSAVED', message };
      }
    }
    host.focusDossier(null);
    const opened = await host.openPanel();
    if (!host.isCurrent(token)) return { status: 'stale' };
    if (!opened) {
      const message = '研究目标已选中，但目标面板未能打开；请先处理提示中的未保存内容后重试。';
      host.report(message);
      return { status: 'blocked', code: 'RESEARCH_PANEL_BLOCKED', message };
    }
    host.report(`已定位到专题「${target.dossierTitle}」下的研究目标「${target.goalTitle}」。`);
    return { status: alreadySelected ? 'unchanged' : 'selected', target };
  }

  // 专题命中：定位专题本身，不替用户挑目标；跨专题时先清掉旧目标，避免"沿用上一专题的目标"。
  const current = host.currentSelection();
  const staleGoal = Boolean(current && current.dossierId !== target.dossierId);
  if (staleGoal) {
    const session = host.liveSession();
    if (session) {
      const cleared = session.requestSelectGoal(null);
      if (!cleared.allowed) {
        const message = '当前研究表单有未保存草稿，已保留原稿与原选择；请先保存后再定位专题。';
        host.report(message);
        return { status: 'blocked', code: 'RESEARCH_FORM_DIRTY', message };
      }
    } else if (!host.persistSelection(null)) {
      const message = '清除旧目标选择时未能写入工作区，原选择已保留。';
      host.report(message);
      return { status: 'blocked', code: 'RESEARCH_SELECTION_UNSAVED', message };
    }
  }
  host.focusDossier(target.dossierId);
  const opened = await host.openPanel();
  if (!host.isCurrent(token)) return { status: 'stale' };
  if (!opened) {
    const message = '已定位专题，但目标面板未能打开；请先处理提示中的未保存内容后重试。';
    host.report(message);
    return { status: 'blocked', code: 'RESEARCH_PANEL_BLOCKED', message };
  }
  const message = staleGoal
    ? `已定位到专题「${target.dossierTitle}」；原来选中的目标属于其他专题，已取消选中。请选择本专题下的目标。`
    : `已定位到专题「${target.dossierTitle}」；专题命中不会自动选中其中的目标，请从左侧选择。`;
  host.report(message);
  return { status: 'selected', target };
}

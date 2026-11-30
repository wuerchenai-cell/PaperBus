import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ResearchGoalApi, ResearchGoalRecord } from '../../shared/research-goal-api';
import type { SearchApi, SearchHit, SearchIndexInfo, SearchReady, SearchResponse, SearchScope, SearchStatus } from '../../shared/search-api';
import { SEARCH_SCOPES } from '../../shared/search-api';
import { useModalFocus } from '../ui/useModalFocus';
import './search-panel.css';

export interface SearchPanelProps {
  api: SearchApi & Pick<ResearchGoalApi, 'listResearchGoals'>;
  onOpenHit: (hit: SearchHit, query:string) => void|boolean|string|Promise<void|boolean|string>;
  onClose: () => void;
}
const scopeLabel: Record<SearchScope, string> = { all: '全部字段', titles: '题名', metadata: '作者/年份/题录', notes: '笔记', parse: '已解析正文', targets: '目标/专题' };
const stateLabel: Record<SearchIndexInfo['state'], string> = { fresh: '索引最新', stale: '索引落后', missing: '索引待建立', corrupt: '索引损坏', rebuilding: '索引更新中', error: '索引错误', read_only: '恢复只读' };
const verificationLabel = (value: string) => value === 'user_saved' ? '用户保存笔记' : value.startsWith('parsed:') ? '本地解析修订' : value === 'user_recorded_unverified' ? '书目未核验' : value === 'user_recorded' ? '用户录入目标' : value.startsWith('unreviewed:') ? 'AI 候选·未核验' : value;

type SearchCriteria = { query: string; scope: SearchScope; goalId: string | null };
type ResultSet = { criteria: SearchCriteria; response: SearchReady; pagingInvalid: boolean };
const sameCriteria = (a: SearchCriteria, b: SearchCriteria) =>
  a.query === b.query && a.scope === b.scope && a.goalId === b.goalId;
const sameIndex = (a: SearchIndexInfo, b: SearchIndexInfo) =>
  a.state === b.state && a.indexedCommitId === b.indexedCommitId &&
  a.indexedRevision === b.indexedRevision && a.builtAt === b.builtAt;

export function SearchPanel({ api, onOpenHit, onClose }: SearchPanelProps) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('all');
  const [goalId, setGoalId] = useState('');
  const [goals, setGoals] = useState<ResearchGoalRecord[]>([]);
  const [status, setStatus] = useState<SearchStatus | null>(null);
  const [resultSet, setResultSet] = useState<ResultSet | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const sequence = useRef(0);
  const openingHit=useRef(false), mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const dialog = useRef<HTMLDivElement>(null), queryField = useRef<HTMLInputElement>(null);
  useModalFocus(dialog, true, onClose);
  useLayoutEffect(() => { queryField.current?.focus({ preventScroll: true }); }, []);
  const criteria = { query: query.trim(), scope, goalId: goalId || null };
  const result = resultSet?.response;
  const criteriaChanged = resultSet !== null && !sameCriteria(resultSet.criteria, criteria);
  async function openHit(hit:SearchHit){
    if(openingHit.current)return;
    openingHit.current=true;setError('');
    try{
      const outcome=await onOpenHit(hit,resultSet?.criteria.query??'');
      if(!mounted.current)return;
      if(typeof outcome==='string')setError(outcome);
      else if(outcome===false)setError('这条结果尚未打开，请核对当前保存状态后重试。');
      else if(outcome===true)onClose();
    }catch{
      if(!mounted.current)return;
      setError('这条结果尚未打开，检索结果保留。请核对资料后重试。');
    }finally{openingHit.current=false;}
  }

  useEffect(() => {
    let active = true;
    const initialSequence = sequence.current;
    void Promise.all([api.localSearchStatus(), api.listResearchGoals()]).then(([index, research]) => {
      if (!active) return;
      if (initialSequence === sequence.current) {
        if (index.status === 'ready') setStatus(index); else setError(index.message);
      }
      if (research.status === 'ready') { setGoals(research.snapshot.goals); }
    }).catch(() => { if (active && initialSequence === sequence.current) setError('检索状态读取失败；原资料和索引保持。'); });
    return () => { active = false; sequence.current += 1; };
  }, [api]);

  async function runSearch(append = false) {
    const previous = append ? resultSet : null;
    if (append && (!previous || previous.pagingInvalid || criteriaChanged || busy)) return;
    const submitted = previous?.criteria ?? criteria;
    if (!submitted.query) { setResultSet(null); setError('请输入检索词。'); return; }
    const offset = previous ? previous.response.offset + previous.response.limit : 0;
    const token = ++sequence.current;
    setBusy(true); setError(''); setMessage('');
    try {
      const response: SearchResponse = await api.searchLocal({ ...submitted, limit: previous?.response.limit ?? 20, offset, requestId: `search_${token}` });
      if (token !== sequence.current) return;
      if (response.status !== 'ready') { setError(response.message); if (response.index) setStatus({ status: 'ready', index: response.index, coverage: [], documents: 0 }); return; }
      setStatus({ status: 'ready', index: response.index, coverage: response.coverage, documents: response.index.state === 'fresh' ? response.total : status?.documents ?? 0 });
      if (previous) {
        const prior = previous.response;
        const ids = new Set(prior.hits.map(hit => hit.id));
        const indexChanged = !sameIndex(prior.index, response.index) || response.rebuilt;
        if (indexChanged || response.total !== prior.total || response.offset !== offset ||
            response.hits.some(hit => ids.has(hit.id))) {
          setResultSet({ ...previous, pagingInvalid: true });
          setMessage(indexChanged?'索引已变化，请重新检索以获取最新结果。当前仍显示上次的结果。':
            '新结果页与上次检索不一致。当前结果保持，请重新检索。');
          return;
        }
      }
      setResultSet({criteria: submitted, pagingInvalid: false,
        response: previous ? { ...response, hits: [...previous.response.hits, ...response.hits] } : response});
      const notices = Array.isArray(response.notices) ? response.notices.filter(notice => typeof notice === 'string' && notice.trim()) : [];
      setMessage(notices.length ? notices.join(' ') : response.rebuilt ? '索引已按当前提交更新后完成检索。' : response.index.state === 'stale' ? '索引更新失败；当前显示上一完整索引的陈旧结果。' : '');
    } catch {
      if (token === sequence.current) setError('检索请求未完成；原资料保留，索引状态尚未确认。请稍后重试。');
    } finally { if (token === sequence.current) setBusy(false); }
  }

  function cancel() {
    sequence.current += 1;
    setBusy(false);
    setMessage('已取消当前等待；旧响应不会覆盖当前结果。');
  }
  function clear() {
    sequence.current += 1;
    setQuery(''); setResultSet(null); setError(''); setMessage(''); setBusy(false);
  }
  async function rebuild() {
    const token = ++sequence.current;
    setBusy(true); setError(''); setMessage('正在重建本地检索索引…');
    try {
      const next = await api.rebuildLocalSearch();
      if (token !== sequence.current) return;
      if (next.status === 'ready') { setStatus({ status: 'ready', index: next.index, coverage: next.coverage, documents: next.documents }); setResultSet(previous=>previous?{...previous,pagingInvalid:true}:null); setMessage((next.index.message.trim() || '索引已重建。') + (resultSet?'已有结果可核对，继续查找请重新检索。':'原文、笔记与引用未改。')); }
      else { setMessage(''); setError(next.message); }
    } catch { if (token === sequence.current) { setMessage(''); setError('索引重建结果尚未确认；原资料保留。请重新打开检索核对状态。'); } }
    finally { if (token === sequence.current) setBusy(false); }
  }

  const index = status?.index ?? null;
  const coverageWarnings = (result?.coverage ?? status?.coverage ?? []).filter(item => item.parseStatus !== 'parsed' || item.coveredPages.length < item.pageCount);
  return <div ref={dialog} className="local-search-backdrop" role="dialog" aria-modal="true" aria-label="本地检索" tabIndex={-1} data-native-overlay="true">
    <section className="local-search-panel" aria-busy={busy}>
      <header><div><h2>本地检索</h2><p>题名、作者/题录、已保存笔记、已解析正文、目标与专题；只在本机工作区查找。</p></div><button type="button" aria-label="关闭本地检索" onClick={onClose}>×</button></header>
      <form onSubmit={event => { event.preventDefault(); void runSearch(); }}>
        <div className="local-search-query"><input ref={queryField} type="search" value={query} maxLength={200} aria-label="本地检索关键词" placeholder="中文短词、英文缩写、公式符号…" onChange={event => setQuery(event.target.value)} /><button type="submit" disabled={!query.trim()}>检索</button><button type="button" disabled={!busy} onClick={cancel}>取消</button><button type="button" onClick={clear}>清空</button></div>
        <div className="local-search-filters"><label>范围<select aria-label="检索范围" value={scope} onChange={event => setScope(event.target.value as SearchScope)}>{SEARCH_SCOPES.map(item => <option key={item} value={item}>{scopeLabel[item]}</option>)}</select></label><label>目标<select aria-label="目标筛选" value={goalId} onChange={event => setGoalId(event.target.value)}><option value="">全部目标</option>{goals.map(goal => <option key={goal.id} value={goal.id}>{goal.title}</option>)}</select></label></div>
      </form>
      <div className="local-search-index" data-testid="search-index-state">
        <span className={`local-search-state is-${index?.state ?? 'missing'}`}>{index ? stateLabel[index.state] : '索引状态读取中'}</span>
        {index && <small>提交 {index.indexedCommitId ? index.indexedCommitId.slice(0, 12) : '未建立'} · 修订 {index.indexedRevision ?? '—'}{index.builtAt ? ` · ${new Date(index.builtAt).toLocaleString()}` : ''}</small>}
        <button type="button" disabled={busy || index?.state === 'read_only'} onClick={() => void rebuild()}>重建索引</button>
      </div>
      <p className="local-search-note">按规范化后的连续字词匹配，支持中文短词。结果按字段和稳定顺序排列。τ 与 t 分开查找。</p>
      {message && <p className="local-search-message" role="status">{message}</p>}
      {error && <p className="local-search-error" role="alert">{error}</p>}
      {coverageWarnings.length > 0 && <details className="local-search-coverage" open={Boolean(result && !result.total)}><summary>未完整索引的论文（{coverageWarnings.length}）</summary><ul>{coverageWarnings.map(item => <li key={item.paperVersionId}><strong>{item.fileName}</strong>：{item.message}{item.coveredPages.length ? `（已覆盖 ${item.coveredPages.length}/${item.pageCount} 页）` : ''}</li>)}</ul></details>}
      {resultSet && result && <div className="local-search-results" aria-live="polite">
        <div className="local-search-summary">共 {result.total} 条命中 · 已显示 {result.hits.length} 条 · 范围：{scopeLabel[resultSet.criteria.scope]}{resultSet.criteria.goalId ? ' · 已按目标筛选' : ''}</div>
        {criteriaChanged&&<p>输入或筛选已变化，正在显示上次检索结果。请重新检索。</p>}
        {result.total === 0 && <p className="local-search-empty">零命中。{coverageWarnings.length ? '存在未解析/无文字层论文，零命中不代表全文无此词。' : '当前索引覆盖范围内未找到匹配。'}</p>}
        <ol className="local-search-hit-list">{result.hits.map((hit, index) => <li key={hit.id}><button type="button" data-testid={`search-hit-${index}`} data-hit-id={hit.id} data-kind={hit.kind} data-field={hit.field} data-paper-version-id={hit.paperVersionId ?? ''} data-note-id={hit.noteId ?? ''} data-page-index={hit.pageIndex === null ? '' : String(hit.pageIndex)} onClick={() => void openHit(hit)} aria-label={`打开检索命中 ${hit.fieldLabel} ${hit.title}`}>
          <span className="local-search-field">{hit.fieldLabel}</span><span className="local-search-hit-title">{hit.title}</span>
          <span className="local-search-snippet">{hit.snippet}</span>
          <span className="local-search-meta">{hit.kind === 'parse' ? `第 ${(hit.pageIndex ?? 0) + 1} 页` : hit.kind === 'note' ? '笔记正文/题名' : hit.kind === 'goal' || hit.kind === 'dossier' ? '目标/专题' : '论文题录'} · {verificationLabel(hit.verification)} · {hit.match === 'exact' ? '精确' : '子串'}{hit.assetSha256 ? ` · 来源 ${hit.assetSha256.slice(0, 12)}` : ''}</span>
        </button></li>)}</ol>
        {result.hasMore && <button type="button" className="local-search-more" disabled={busy||criteriaChanged||resultSet.pagingInvalid} onClick={() => void runSearch(true)}>加载更多（每页 {result.limit} 条）</button>}
      </div>}
    </section>
  </div>;
}

import{ExperimentFormDraftSchema,readExperimentFormDraft,emptyExperimentForm,type ExperimentFormDraft}from'../../shared/experiment-form-draft';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ExperimentApi, ExperimentTaskInput, ExperimentTaskView, ReturnPreview } from '../../shared/experiment-api';
import { ExperimentSession } from './ExperimentSession';
import{usePersistedToolLeave}from'../workbench/usePersistedToolLeave';
import type{ToolLeaveRegistry}from'../workbench/ToolLeaveRegistry';
import './experiments.css';

interface PaperOption {
  paperVersionId: string;
  sha256: string;
  fileName: string;
}

const STATE_LABEL: Record<string, string> = {
  draft: '草稿',
  exported: '已导出',
  return_previewed: '已预览返回',
  plan_accepted: '已接受计划',
  patch_accepted: '已接受补丁',
  applied: '已写入隔离副本',
  result_recorded: '已记录结果',
  closed: '已关闭',
};

const LEVEL_LABEL: Record<string, string> = {
  not_run: '未运行',
  external_claimed: '外部声明（无证据）',
  external_evidence_verified: '外部证据已核验',
  local_executed: '本机执行',
};

function splitLines(value: string): string[] {
  return value
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);
}

function parseBaselines(value: string) {
  return splitLines(value).map(line => {
    const [id, name, ...rest] = line.split('|');
    return { id: id?.trim(), name: name?.trim(), description: rest.join('|').trim() };
  });
}

function parseVariants(value: string) {
  return splitLines(value).map(line => {
    const [id, name, change, expectedEffect] = line.split('|');
    return { id: id?.trim(), name: name?.trim(), change: change?.trim() ?? '', expectedEffect: expectedEffect?.trim() ?? '' };
  });
}

function parseCriteria(value: string) {
  return splitLines(value).map(line => {
    const [id, metric, direction, threshold, note] = line.split('|');
    const dir = direction?.trim() === 'lower_better' ? 'lower_better' : direction?.trim() === 'exact' ? 'exact' : 'higher_better';
    const numeric = threshold === undefined || threshold.trim() === '' ? null : Number(threshold);
    return { id: id?.trim(), metric: metric?.trim(), direction: dir as 'higher_better' | 'lower_better' | 'exact', threshold: Number.isFinite(numeric as number) ? numeric : null, note: note?.trim() ?? '' };
  });
}

function parseEvidence(value: string) {
  return splitLines(value).map(line => {
    const [page, ...rest] = line.split('|');
    return { page: Number(page), quote: rest.join('|').trim() };
  });
}

export function ExperimentPanel({
  viewId,
  api,
  papers,
  initialSelected,
  onSelected,
  onOpenPaper,initialDraft,onDraft,onPersist,leaveRegistry,
}: {
  viewId: string;
  api: ExperimentApi | undefined;
  papers: readonly PaperOption[];
  initialSelected: string;
  onSelected?: (taskId: string) => void;
  onOpenPaper?: (paperVersionId: string) => void;
  initialDraft?:unknown;onDraft?:(value:ExperimentFormDraft)=>boolean;onPersist?:()=>Promise<void>;leaveRegistry?:ToolLeaveRegistry;
}) {
  const parsed=readExperimentFormDraft(initialDraft),initialValues=parsed.status==='ready'?parsed.draft.values:emptyExperimentForm();
  const sessionRef = useRef<ExperimentSession | null>(null);
  if (!sessionRef.current) sessionRef.current = new ExperimentSession(api, onSelected, initialSelected);
  const session = sessionRef.current;
  const snap = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const [loaded, setLoaded] = useState(false);
  const [title, setTitle] = useState(initialValues.title);
  const [question, setQuestion] = useState(initialValues.question);
  const [algorithmName, setAlgorithmName] = useState(initialValues.algorithmName);
  const [algorithmDescription, setAlgorithmDescription] = useState(initialValues.algorithmDescription);
  const [conditions, setConditions] = useState(initialValues.conditions);
  const [baselines, setBaselines] = useState(initialValues.baselines);
  const [variants, setVariants] = useState(initialValues.variants);
  const [criteria, setCriteria] = useState(initialValues.criteria);
  const [unknowns, setUnknowns] = useState(initialValues.unknowns);
  const [paths, setPaths] = useState(initialValues.paths);
  const [paperId, setPaperId] = useState(initialValues.paperId);
  const [evidence, setEvidence] = useState(initialValues.evidence);
  const [authorized, setAuthorized] = useState(false);
  const [rejectReason, setRejectReason] = useState(initialValues.rejectReason);

  useEffect(() => {
    if (loaded) return;
    setLoaded(true);
    void session.load();
  }, [loaded, session]);

  const [formPending,setFormPending]=useState<ExperimentTaskInput|null>(parsed.status==='ready'?parsed.draft.pending:null),[creating,setCreating]=useState(false),[draftMessage,setDraftMessage]=useState(''),[composing,setComposing]=useState(false),creatingRef=useRef(false),authorizedRef=useRef(false),lastPersisted=useRef('');authorizedRef.current=authorized;
  function persistDraft(pending=formPending){if(parsed.status==='unavailable')return false;const draft:ExperimentFormDraft={version:1,values:{title,question,algorithmName,algorithmDescription,conditions,baselines,variants,criteria,unknowns,paths,paperId,evidence,rejectReason},pending};if(!ExperimentFormDraftSchema.safeParse(draft).success){setDraftMessage('实验表单超出保存格式或范围，请保留当前输入。');return false;}const serialized=JSON.stringify(draft);if(serialized===lastPersisted.current)return true;const ok=onDraft?onDraft(draft):true;if(ok){lastPersisted.current=serialized;setDraftMessage('实验表单随本实例保存；以布局保存确认状态为准。授权需要每次重新核对。');}else setDraftMessage('实验表单尚未进入保存队列，请保留本视图并重试。');return ok;}
  const formSignature=JSON.stringify([title,question,algorithmName,algorithmDescription,conditions,baselines,variants,criteria,unknowns,paths,paperId,evidence,rejectReason,formPending]);
  useLayoutEffect(()=>{persistDraft();},[formSignature]);
  const leave=usePersistedToolLeave(leaveRegistry,viewId,{canPrepare:()=>session.getSnapshot().status!=='busy'&&!creatingRef.current&&!formPending&&parsed.status!=='unavailable',isQueued:()=>lastPersisted.current===JSON.stringify({version:1,values:{title,question,algorithmName,algorithmDescription,conditions,baselines,variants,criteria,unknowns,paths,paperId,evidence,rejectReason},pending:formPending}),signature:()=>formSignature,persist:()=>persistDraft(),flush:onPersist});
  const current = snap.tasks.find(task => task.taskId === snap.selectedId) ?? null;
  const preview = snap.preview;
  const busy = snap.status === 'busy'||creating;
  const paper = paperId?papers.find(item => item.paperVersionId === paperId):undefined;

  const buildInput = useCallback((): ExperimentTaskInput | string => {
    if(paperId&&!paper)return '此前绑定的论文版本暂不可核对，请重新选择或明确设为不绑定。';
    if(splitLines(paths).length&&!snap.repo)return '请重新选择并核对基准仓库；未把目标路径静默变成无仓库任务。';
    const baselineList = parseBaselines(baselines);
    const variantList = parseVariants(variants);
    const criterionList = parseCriteria(criteria);
    const evidenceList = paper ? parseEvidence(evidence) : [];
    if (!title.trim()) return '请填写实验标题。';
    if (!question.trim()) return '请写清要验证的研究问题。';
    if (!algorithmName.trim()) return '请填写算法/方法名。';
    if (!baselineList.length || baselineList.some(item => !item.id || !item.name)) return '基线至少一行，格式：id|名称|说明。';
    if (criterionList.some(item => !item.id || !item.metric)) return '判据格式：id|指标|higher_better|阈值|备注。';
    if (!authorized) return '请先勾选授权范围：只读选择基准 + 仅在隔离副本应用。';
    if (paper && evidenceList.some(item => !Number.isFinite(item.page) || !item.quote)) return '证据格式：页码|原文摘录。';
    return {
      requestId: `exp_req_${viewId.slice(0, 12)}_${Date.now().toString(36)}`,
      title: title.trim(),
      question: question.trim(),
      papers: paper ? [{ paperVersionId: paper.paperVersionId, assetSha256: paper.sha256 }] : [],
      evidence: paper ? evidenceList.map(item => ({ paperVersionId: paper.paperVersionId, assetSha256: paper.sha256, page: item.page, quote: item.quote })) : [],
      algorithm: { name: algorithmName.trim(), description: algorithmDescription.trim(), parameters: {} },
      conditions: conditions.trim(),
      inputs: [],
      baselines: baselineList,
      variants: variantList,
      criteria: criterionList,
      dependencies: [],
      environment: { os: '本机', runtime: '未声明', notes: '' },
      unknowns: splitLines(unknowns),
      repo: snap.repo && splitLines(paths).length ? { repoId: snap.repo.repoId, paths: splitLines(paths) } : null,
      authorization: { scope: 'isolated_copy_only', confirmed: true },
    };
  }, [algorithmDescription, algorithmName, authorized, baselines, conditions, criteria, evidence, paper,paperId, paths, question, snap.repo, title, unknowns, variants, viewId]);

  const create = async () => {
    if(creatingRef.current||busy||composing)return;
    const input=formPending??buildInput();if(typeof input==='string'){session.note(input,true);return;}
    if(!authorized){session.note('请重新核对并勾选授权范围；恢复文本不会恢复授权。',true);return;}
    creatingRef.current=true;setCreating(true);
    try{if(!persistDraft(input)){session.note('原创建请求尚未保存，未开始创建实验包。',true);return;}setFormPending(input);if(onPersist)await onPersist();if(!authorizedRef.current){session.note('授权已撤回；原请求保留但未继续创建。',true);return;}
      const result=await session.run(api=>api.createTask(structuredClone(input)),value=>{const task=(value as{task:ExperimentTaskView}).task;session.select(task.taskId);return '已创建实验包：'+task.summary.title;});if(result)setFormPending(null);
    }catch{session.note('创建回执尚未确认，原请求和本地表单保留；请以原请求重试。',true);}finally{creatingRef.current=false;setCreating(false);}
  };

  const importReturn = async () => {
    if (!current) return;
    const result = await session.run(api => api.importReturn({ taskId: current.taskId }), () => '已载入外部返回，见下方逐文件预览。');
    if (result && 'preview' in result && result.preview) session.setPreview(result.preview);
  };

  const rows = preview?.patch?.files ?? [];
  const runs = preview?.results?.runs ?? [];

  return (
    <div {...leave} className="exp-panel" data-testid="experiment-panel" data-view={viewId}>
      <header className="exp-head">
        <div>
          <h3>实验包与外部补丁审阅</h3>
          <p>计划、补丁、运行证据分开记录；补丁只在应用自己的隔离副本落地，从不改动你的原仓库。</p>
        </div>
        <span className="exp-state" data-testid="experiment-state" data-state={snap.status}>
          {current ? STATE_LABEL[current.state] : '未选择实验包'}
        </span>
      </header>

      {snap.message && (
        <p className="exp-message" role="status" data-testid="experiment-message" data-error={snap.status === 'error'}>
          {snap.message}
        </p>
      )}

      {draftMessage&&<p className="exp-message" role="status">{draftMessage}</p>}{formPending&&<p className="exp-message" role="status">原创建请求尚未确认：{formPending.requestId}。重试使用原请求；现在继续输入的内容不会替换它，也不会自动提交。</p>}
      {!api && <p className="exp-missing">实验包服务尚未接线：当前只能查看说明，不会读写任何文件。</p>}

      <section className="exp-section">
        <div className="exp-section-head">
          <h4>① 基准仓库（只读）</h4>
          <button data-testid="experiment-choose-repo" disabled={busy || !api} onClick={() => void session.chooseRepo()}>
            选择仓库
          </button>
        </div>
        {snap.repo ? (
          <div className="exp-repo" data-testid="experiment-repo">
            <code>{snap.repo.displayPath}</code>
            <span>提交 {snap.repo.commit.slice(0, 12)}</span>
            <span>{snap.repo.gitVersion}</span>
          </div>
        ) : (
          <p className="exp-hint">未选择仓库时可以交独立实验草案；需要可验证补丁时必须先绑定真实仓库与提交。</p>
        )}
        {current?.repo && (
          <ul className="exp-problems" data-testid="experiment-repo-state">
            <li>已绑定文件 {current.repo.fileCount} 个（提交 {current.repo.commit.slice(0, 12)}）</li>
            {current.repo.dirty.map(path => (
              <li key={path} className="exp-warn">
                工作区与提交不一致：{path}
              </li>
            ))}
            {current.repo.problems.map(problem => (
              <li key={problem.path + problem.code} className="exp-warn">
                拒绝 {problem.path}：{problem.code}
              </li>
            ))}
          </ul>
        )}
        <label className="exp-field">
          <span>补丁目标文件（每行一个仓库内相对路径）</span>
          <textarea data-testid="experiment-paths" value={paths} onChange={event => setPaths(event.target.value)} rows={3} placeholder={'src/model.py\nconfigs/run.yaml'} />
        </label>
      </section>

      <section className="exp-section">
        <div className="exp-section-head">
          <h4>② 实验包内容</h4>
          <button data-testid="experiment-create" disabled={busy || !api||composing} onClick={() => void create()}>
            {formPending ? '重试原创建请求' : '创建实验包'}
          </button>
        </div>
        <label className="exp-field">
          <span>标题</span>
          <input data-testid="experiment-title" value={title} onChange={event => setTitle(event.target.value)} />
        </label>
        <label className="exp-field">
          <span>研究问题</span>
          <textarea value={question} onChange={event => setQuestion(event.target.value)} rows={2} />
        </label>
        <div className="exp-grid">
          <label className="exp-field">
            <span>算法 / 方法</span>
            <input value={algorithmName} onChange={event => setAlgorithmName(event.target.value)} />
          </label>
          <label className="exp-field">
            <span>绑定论文</span>
            <select data-testid="experiment-paper" value={paperId} onChange={event => setPaperId(event.target.value)}>
              <option value="">不绑定</option>
              {papers.map(item => (
                <option key={item.paperVersionId} value={item.paperVersionId}>
                  {item.fileName}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="exp-field">
          <span>方法说明与已知条件</span>
          <textarea value={algorithmDescription} onChange={event => setAlgorithmDescription(event.target.value)} rows={2} />
          <textarea value={conditions} onChange={event => setConditions(event.target.value)} rows={2} placeholder="已知条件：数据规模、硬件、超参" />
        </label>
        <div className="exp-grid">
          <label className="exp-field">
            <span>基线（id|名称|说明）</span>
            <textarea data-testid="experiment-baselines" value={baselines} onChange={event => setBaselines(event.target.value)} rows={3} />
          </label>
          <label className="exp-field">
            <span>待验证变体（id|名称|改动|预期）</span>
            <textarea data-testid="experiment-variants" value={variants} onChange={event => setVariants(event.target.value)} rows={3} />
          </label>
        </div>
        <div className="exp-grid">
          <label className="exp-field">
            <span>判据（id|指标|方向|阈值|备注）</span>
            <textarea data-testid="experiment-criteria" value={criteria} onChange={event => setCriteria(event.target.value)} rows={3} />
          </label>
          <label className="exp-field">
            <span>未知项（每行一条）</span>
            <textarea value={unknowns} onChange={event => setUnknowns(event.target.value)} rows={3} />
          </label>
        </div>
        <label className="exp-field">
          <span>授权证据（页码|原文摘录，每行一条）</span>
          <textarea value={evidence} onChange={event => setEvidence(event.target.value)} rows={2} />
        </label>
        <label className="exp-check">
          <input type="checkbox" data-testid="experiment-authorize" checked={authorized} onChange={event => setAuthorized(event.target.checked)} />
          我授权 PaperBus 只读选择上述基准文件，并仅在应用拥有的隔离副本中应用受支持的文本修改。
        </label>
      </section>

      <section className="exp-section">
        <div className="exp-section-head">
          <h4>③ 交换与审阅</h4>
          <div className="exp-actions">
            <button data-testid="experiment-export" disabled={busy || !current} onClick={() => void session.run(api => api.exportTask({ taskId: current!.taskId }), value => `已导出实验包：${(value as { taskPath: string }).taskPath}`)}>
              导出实验包
            </button>
            <button data-testid="experiment-import" disabled={busy || !current} onClick={() => void importReturn()}>
              导入返回
            </button>
            <button data-testid="experiment-refresh" disabled={busy} onClick={() => void session.load()}>
              刷新
            </button>
          </div>
        </div>
        <label className="exp-field">
          <span>选择实验包</span>
          <select data-testid="experiment-task-select" value={snap.selectedId} onChange={event => session.select(event.target.value)}>
            <option value="">（未选择）</option>
            {snap.tasks.map(task => (
              <option key={task.taskId} value={task.taskId}>
                {task.summary.title} · {STATE_LABEL[task.state]}
              </option>
            ))}
          </select>
        </label>
        {current && current.papers.length > 0 && (
          <div className="exp-actions" data-testid="experiment-bound-papers">
            {current.papers.map(binding => {
              const bound = papers.find(item => item.paperVersionId === binding.paperVersionId);
              return <button key={binding.paperVersionId} type="button" data-testid={'experiment-open-paper-' + binding.paperVersionId} disabled={!onOpenPaper} onClick={() => onOpenPaper?.(binding.paperVersionId)}>打开绑定论文 · {bound?.fileName ?? binding.paperVersionId}</button>;
            })}
          </div>
        )}
        {current && (
          <p className="exp-meta" data-testid="experiment-current">
            算法 {current.summary.algorithm} · 基线 {current.summary.baselineCount} · 变体 {current.summary.variantCount} · 判据 {current.summary.criterionCount} · 包 SHA{' '}
            {current.packageSha256 ? current.packageSha256.slice(0, 12) : '未导出'}
          </p>
        )}
      </section>

      {preview && (
        <section className="exp-section" data-testid="experiment-preview">
          <div className="exp-section-head">
            <h4>④ 预览：{preview.kind === 'plan' ? '计划' : preview.kind === 'patch' ? '文本补丁' : '运行结果'}</h4>
            <span className="exp-level">返回 SHA {preview.returnSha256.slice(0, 12)}</span>
          </div>
          {preview.blocking.length > 0 && (
            <ul className="exp-blocking" data-testid="experiment-blocking">
              {preview.blocking.map(code => (
                <li key={code}>{code}</li>
              ))}
            </ul>
          )}
          {preview.warnings.length > 0 && (
            <ul className="exp-warnings" data-testid="experiment-warnings">
              {preview.warnings.map(code => (
                <li key={code}>{code}</li>
              ))}
            </ul>
          )}
          {preview.plan && (
            <div className="exp-plan">
              <p>{preview.plan.summary}</p>
              {preview.plan.steps.length > 0 && <ol>{preview.plan.steps.map(step => <li key={step}>{step}</li>)}</ol>}
              {preview.plan.risks.length > 0 && <p>风险：{preview.plan.risks.join('；')}</p>}
              {preview.plan.assumptions.length > 0 && <p>假设：{preview.plan.assumptions.join('；')}</p>}
            </div>
          )}
          {preview.patch && (
            <>
              <p className="exp-meta">
                基准提交 {preview.patch.baseCommit.slice(0, 12)} {preview.patch.commitMatches ? '（与绑定一致）' : '（与绑定不一致）'} · 可应用 {preview.patch.applicableFiles}/{preview.patch.files.length} · +
                {preview.patch.added}/-{preview.patch.removed}
              </p>
              <table className="exp-table" data-testid="experiment-patch-table">
                <thead>
                  <tr>
                    <th>文件</th>
                    <th>操作</th>
                    <th>+/-</th>
                    <th>基准 SHA</th>
                    <th>计算后 SHA</th>
                    <th>可应用</th>
                    <th>阻断原因</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(row => (
                    <tr key={row.path} data-applicable={row.applicable}>
                      <td>
                        <code>{row.path}</code>
                      </td>
                      <td>{row.operation === 'add' ? '新增' : '修改'}</td>
                      <td>
                        +{row.added}/-{row.removed}
                      </td>
                      <td>{row.baseSha256 ? row.baseSha256.slice(0, 8) : '—'}</td>
                      <td data-testid="patch-post-sha">{row.computedPostSha256 ? row.computedPostSha256.slice(0, 8) : '—'}</td>
                      <td>{row.applicable ? '是' : '否'}</td>
                      <td>{row.reasons.join('、') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {preview.results && (
            <table className="exp-table" data-testid="experiment-results-table">
              <thead>
                <tr>
                  <th>变体</th>
                  <th>声明状态</th>
                  <th>证据等级</th>
                  <th>指标</th>
                  <th>证据文件</th>
                </tr>
              </thead>
              <tbody>
                {runs.map(run => (
                  <tr key={run.id} data-level={run.evidenceLevel}>
                    <td>{run.variantId}</td>
                    <td>{run.status}</td>
                    <td>{LEVEL_LABEL[run.evidenceLevel]}</td>
                    <td>{run.metrics.map(metric => `${metric.criterionId}=${metric.value}`).join('，') || '—'}</td>
                    <td>{run.evidence.map(item => `${item.path}${item.verified ? '✓' : '✗'}`).join('；') || '无'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {preview.results && <p className="exp-meta" data-testid="experiment-result-guidance">结果按已接受的实现记录。若尚未接受实现补丁，请先导入补丁返回，检查后点击“接受补丁”，再重新导入这份结果。“接受计划”只记录方案，不会创建实现或运行结果。</p>}
          <div className="exp-actions">
            <button data-testid="experiment-accept" disabled={busy || (preview.kind === 'plan' ? preview.blocking.length > 0 : true)} onClick={() => void session.run(api => api.acceptPlan({ taskId: preview.taskId, previewToken: preview.previewToken, confirmed: true }), () => '计划已接受（不写入任何实体，只记录决定）。')}>
              接受计划
            </button>
            <button data-testid="experiment-accept-patch" disabled={busy || preview.kind !== 'patch' || preview.blocking.length > 0} onClick={() => void session.run(api => api.acceptPatch({ taskId: preview.taskId, previewToken: preview.previewToken, confirmed: true }), value => `已接受补丁，写入实现 ${(value as { implementationId: string }).implementationId}`)}>
              接受补丁
            </button>
            <button data-testid="experiment-apply" disabled={busy || preview.kind !== 'patch' || preview.blocking.length > 0} onClick={() => void session.run(api => api.applyPatch({ taskId: preview.taskId, previewToken: preview.previewToken, confirmed: true }), value => `已写入隔离副本：${(value as { applyId: string }).applyId}`)}>
              在隔离副本应用
            </button>
            <button data-testid="experiment-record" disabled={busy || preview.kind !== 'results'} onClick={() => void session.run(api => api.recordResults({ taskId: preview.taskId, previewToken: preview.previewToken, confirmed: true }), () => '已记录运行结果（含未运行、取消与更差变体）。')}>
              记录结果
            </button>
          </div>
          <div className="exp-reject">
            <input value={rejectReason} onChange={event => setRejectReason(event.target.value)} placeholder="拒绝理由（必填）" />
            <button
              data-testid="experiment-reject"
              disabled={busy}
              onClick={() =>
                void session.run(
                  api => api.rejectReturn({ taskId: preview.taskId, previewToken: preview.previewToken, reason: rejectReason }),
                  () => '已记录拒绝理由。',
                )
              }
            >
              拒绝这份返回
            </button>
          </div>
        </section>
      )}

      {current && current.results.length > 0 && (
        <section className="exp-section" data-testid="experiment-recorded-results">
          <div className="exp-section-head"><h4>⑤ 已记录结果</h4><span className="exp-level">{current.results.length} 次回收</span></div>
          {current.results.map(result => (
            <div key={result.resultId} data-testid={'experiment-result-' + result.resultId}>
              <p className="exp-meta">记录 {result.resultId} · {result.at} · 判据 {current.criteria.map(criterion => criterion.metric).join('、') || '—'}</p>
              <table className="exp-table">
                <thead><tr><th>变体</th><th>状态</th><th>证据等级</th><th>判据值</th><th>证据</th><th>外部说明/代价</th></tr></thead>
                <tbody>{result.runs.map(run => <tr key={run.variantId} data-level={run.evidenceLevel}>
                  <td>{current.variants.find(variant => variant.id === run.variantId)?.name ?? current.baselines.find(baseline => baseline.id === run.variantId)?.name ?? run.variantId}</td>
                  <td>{run.status}</td><td>{LEVEL_LABEL[run.evidenceLevel]}</td>
                  <td>{run.metrics.map(metric => { const criterion = current.criteria.find(item => item.id === metric.criterionId); return (criterion?.metric ?? metric.criterionId) + '=' + metric.value; }).join('，') || '—'}</td>
                  <td>{run.evidence.map(item => item.path + (item.verified ? '✓' : '✗')).join('；') || '无'}</td>
                  <td>{run.notes ? <details><summary>查看</summary><span>{run.notes}</span></details> : '—'}</td>
                </tr>)}</tbody>
              </table>
            </div>
          ))}
        </section>
      )}

      {current && current.applies.length > 0 && (
        <section className="exp-section">
          <h4>⑤ 隔离应用记录</h4>
          <table className="exp-table" data-testid="experiment-apply-table">
            <thead>
              <tr>
                <th>应用</th>
                <th>状态</th>
                <th>文件</th>
                <th>撤销</th>
              </tr>
            </thead>
            <tbody>
              {current.applies.map(apply => (
                <tr key={apply.applyId}>
                  <td>
                    <code>{apply.applyId.slice(0, 12)}</code>
                  </td>
                  <td>{apply.state === 'applied' ? '已应用' : apply.state === 'reverted' ? '已撤销' : '状态未知（需人工核对）'}</td>
                  <td>{apply.files.map(file => file.path).join('、')}</td>
                  <td>
                    <button data-testid="experiment-undo" disabled={busy || apply.state !== 'applied'} onClick={() => void session.run(api => api.undoApply({ taskId: current.taskId, applyId: apply.applyId }), () => '已恢复到基准原像。')}>
                      撤销
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {current && (
        <section className="exp-section">
          <h4>⑥ 最近记录</h4>
          <ul className="exp-history" data-testid="experiment-history">
            {current.history.map((item, index) => (
              <li key={`${item.at}-${index}`}>
                <time>{item.at.slice(11, 19)}</time> {item.event} · {item.detail}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

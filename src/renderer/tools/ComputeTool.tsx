import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  ComputeCompareResult,
  ComputeFailure,
  ComputeResultArtifact,
  ComputeRunSummary,
  ComputeTemplateInfo,
  ComputePrepareRequest,
} from '../../shared/compute-api';
import {ComputeFormDraftSchema,readComputeFormDraft,type ComputeFormDraft} from '../../shared/compute-form-draft';
import { ComputeLocalStateSchema, type ComputeLocalState } from '../../shared/workspace';
import type { ToolViewInstance, ViewCommand } from '../../shared/workspace';
import{usePersistedToolLeave}from'../workbench/usePersistedToolLeave';
import type{ToolLeaveRegistry}from'../workbench/ToolLeaveRegistry';
import './compute.css';

const STATUS_LABEL: Record<string, string> = {
  planned: '计划（未运行）',
  running: '运行中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

const isFailure = (value: { status: string }): value is ComputeFailure =>
  value.status === 'error' || value.status === 'read_only';

const metricNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const formatNumber = (value: unknown): string => {
  const n = metricNumber(value);
  if (n === null) return '未记录';
  if (n === 0) return '0';
  const abs = Math.abs(n);
  if (abs < 1e-4 || abs >= 1e6) return n.toExponential(4);
  return n.toPrecision(6);
};

const formFrom = (template: ComputeTemplateInfo, parameters: Record<string, number>): Record<string, string> =>
  Object.fromEntries(template.parameters.map((spec) => [spec.key, String(parameters[spec.key] ?? spec.default)]));

const parseForm = (template: ComputeTemplateInfo, form: Record<string, string>): Record<string, number> | null => {
  const out: Record<string, number> = {};
  for (const spec of template.parameters) {
    const raw = form[spec.key];
    if (raw === undefined || raw.trim() === '') return null;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < spec.min || value > spec.max) return null;
    out[spec.key] = value;
  }
  return out;
};

const requestKey = (viewId: string): string => {
  const base = viewId.replace(/[^A-Za-z0-9]/g, '').slice(-18) || 'view';
  return ('ui_' + base + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10)).slice(0, 120);
};

const presetLabel = (kind: 'baseline' | 'variant' | 'unstable', h: number | undefined): string =>
  kind === 'baseline' ? `基线 h=${formatNumber(h)}` : kind === 'variant' ? `更差变体 h=${formatNumber(h)}` : `不稳定反例 h=${formatNumber(h)}`;

export function ComputeTool({ view, onCommand,onPersist,leaveRegistry }: { view: ToolViewInstance; onCommand: (action: ViewCommand) => boolean;onPersist?:()=>Promise<void>;leaveRegistry?:ToolLeaveRegistry }) {
  const api = window.paperbusWorkspace;
  const parsed = useMemo(() => ComputeLocalStateSchema.safeParse(view.local_state), [view.local_state]);
  const local: ComputeLocalState | null = parsed.success ? parsed.data : null;
  const latest = useRef<ComputeLocalState | null>(local);
  latest.current = local;
  const restoredRef=useRef(readComputeFormDraft(local?.form_draft)),restored=restoredRef.current;

  const [templateId, setTemplateId] = useState(local?.template_id ?? 'euler-decay');
  const [templates, setTemplates] = useState<ComputeTemplateInfo[]>([]);
  const [runs, setRuns] = useState<ComputeRunSummary[]>([]);
  const [form, setForm] = useState<Record<string, string>>(restored.status==='ready'?restored.draft.parameters:{});
  const [variantLabel, setVariantLabel] = useState(restored.status==='ready'?restored.draft.variant_label:local?.variant_label ?? '基线');
  const [pending,setPending]=useState<ComputePrepareRequest|null>(restored.status==='ready'?restored.draft.pending:null),pendingRef=useRef(pending),runningRef=useRef(false),formRef=useRef({form,label:variantLabel,templateId});pendingRef.current=pending;formRef.current={form,label:variantLabel,templateId};
  const [busy, setBusy] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [viewing, setViewing] = useState<{ runId: string; result: ComputeResultArtifact } | null>(null);
  const [comparison, setComparison] = useState<ComputeCompareResult | null>(null);
  const [loadError, setLoadError] = useState('');
  const scroll = useRef<HTMLDivElement>(null);
  const refreshing = useRef(false),draftRejected=useRef(false),activeRequest=useRef(false);
  const leave=usePersistedToolLeave(leaveRegistry,view.view_id,{canPrepare:()=>!!latest.current&&restored.status!=='unavailable'&&!runningRef.current&&!activeRequest.current&&!pendingRef.current, isQueued:()=>!draftRejected.current,signature:()=>JSON.stringify([formRef.current,pendingRef.current]),persist:()=>persistForm(),flush:onPersist});

  const template = templates.find((item) => item.template_id === templateId) ?? null;
  const selected = local?.selected_run_ids ?? [];
  const invalidFields = template
    ? template.parameters.filter((spec) => {
        const raw = form[spec.key];
        if (raw === undefined || raw.trim() === '') return true;
        const value = Number(raw);
        return !Number.isFinite(value) || value < spec.min || value > spec.max;
      })
    : [];

  function patch(value: Partial<ComputeLocalState>): boolean {
    const current = latest.current;
    if (!current) return false;
    const next = { ...current, ...value };
    if (!onCommand({ type: 'UpdateViewState', view_id: view.view_id, local_state: next })) {
      draftRejected.current=true;setError('计算现场尚未保存，请保留窗口并重试。');
      return false;
    }
    latest.current = next;
    setError('');
    return true;
  }

  function persistForm(raw=formRef.current.form,label=formRef.current.label,request=pendingRef.current,templateValue=formRef.current.templateId,extra:Partial<ComputeLocalState>={}){
    if(restored.status==='unavailable')return false;
    const draft:ComputeFormDraft={version:1,template_id:templateValue,parameters:{...raw},variant_label:label,pending:request&&structuredClone(request)};
    if(!ComputeFormDraftSchema.safeParse(draft).success){draftRejected.current=true;setError('计算输入超出恢复格式范围，原输入保留，请先核对。');return false;}
    const accepted=patch({...extra,form_draft:draft});if(accepted){draftRejected.current=false;formRef.current={form:{...raw},label,templateId:templateValue};}return accepted;
  }
  function rememberPending(request:ComputePrepareRequest|null){const accepted=persistForm(undefined,undefined,request);if(!accepted)return false;pendingRef.current=request;setPending(request);return true;}

  async function refreshRuns(quiet = false): Promise<ComputeRunSummary[] | null> {
    if (refreshing.current) return null;
    refreshing.current = true;
    try {
      const list = await api.listComputeRuns();
      setRuns(list);
      return list;
    } catch {
      if (!quiet) setLoadError('运行记录读取失败；已保存的记录仍在本机。');
      return null;
    } finally {
      refreshing.current = false;
    }
  }

  useEffect(() => {
    let alive = true;
    void api
      .listComputeTemplates()
      .then((list) => {
        if (alive) setTemplates(list);
      })
      .catch(() => {
        if (alive) setLoadError('固定计算模板读取失败；未执行任何计算。');
      });
    void refreshRuns(true);
    const timer = setInterval(() => {
      void refreshRuns(true);
    }, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
    // 记录共享：列表只从主进程读取，不把其他视图的输入带进本视图。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.view_id]);

  useEffect(() => {
    const chosen = templates.find((item) => item.template_id === (templateId || latest.current?.template_id));
    if (!chosen) return;
    const source =
      latest.current && latest.current.template_id === chosen.template_id
        ? latest.current.parameters
        : chosen.defaults.baseline;
    const stored=readComputeFormDraft(latest.current?.form_draft);
    setForm(stored.status==='ready'&&stored.draft.template_id===chosen.template_id?stored.draft.parameters:formFrom(chosen, source));
    setVariantLabel(stored.status==='ready'&&stored.draft.template_id===chosen.template_id?stored.draft.variant_label:latest.current?.variant_label ?? '基线');
    // 只在视图/模板切换时初始化，避免每次键入都覆盖表单。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.view_id, templates, templateId]);

  useEffect(() => {
    const element = scroll.current;
    if (element && latest.current) {
      element.scrollLeft = latest.current.scroll_left;
      element.scrollTop = latest.current.scroll_top;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.view_id]);

  function changeParam(key: string, value: string) {
    const next = { ...form, [key]: value };
    setForm(next);
    if (!template) return;
    const numbers = parseForm(template, next);
    persistForm(next,variantLabel,pendingRef.current,templateId,numbers?{parameters:numbers}:{});
  }

  function changeTemplate(value: string) {
    if(pendingRef.current)return;
    setTemplateId(value);
    const chosen = templates.find((item) => item.template_id === value);
    if (!chosen) return;
    const parameters = { ...chosen.defaults.baseline };
    setForm(formFrom(chosen, parameters));
    setVariantLabel('基线');
    setViewing(null);
    setComparison(null);
    persistForm(formFrom(chosen,parameters),'基线',null,value,{ template_id: value, parameters, variant_label: '基线', selected_run_ids: [] });
  }

  function selectRun(runId: string) {
    const current = latest.current?.selected_run_ids ?? [];
    if (current.includes(runId)) return;
    patch({ selected_run_ids: [...current, runId].slice(-2) });
  }

  function toggleRun(runId: string) {
    const current = latest.current?.selected_run_ids ?? [];
    if (current.includes(runId)) {
      patch({ selected_run_ids: current.filter((id) => id !== runId) });
      return;
    }
    patch({ selected_run_ids: [...current, runId].slice(-2) });
  }

  function describe(status: string, run: ComputeRunSummary): string {
    if (status === 'succeeded') return `已完成真实运行：${run.variant_label || run.run_id}，共 ${run.step_count} 步。`;
    if (status === 'failed') return `运行失败：${run.error_code ?? '未知错误'}；保存的是失败前真实有限点。`;
    if (status === 'cancelled') return '运行已取消；保留取消前的真实进度点。';
    return '运行状态已更新。';
  }

  async function finishStart(runId: string) {
    if(activeRequest.current)return;
    activeRequest.current=true;
    setActiveRunId(runId);
    try {
      const started = await api.startComputeRun({ run_id: runId });
      await refreshRuns(true);
      if (isFailure(started)) {
        setError(started.message);
        return;
      }
      if (started.status === 'running') {
        setMessage('该运行已在其他视图进行中；记录共享，稍后刷新即可看到结果。');
        return;
      }
      if (started.result) setViewing({ runId: started.run.run_id, result: started.result });
      else setViewing(null);
      setMessage(describe(started.status, started.run));
      selectRun(started.run.run_id);
    } catch {
      setError('启动请求未确认，原运行记录保持。');
    } finally {
      activeRequest.current=false;
      setActiveRunId(null);
    }
  }

  async function explainPreparationFailure(result: ComputeFailure) {
    if (result.status === 'error' && result.definitive === true) {
      if (!rememberPending(null)) {
        setError('参数已被明确拒绝，但恢复记录尚未确认；请保留原请求重试。');
        return;
      }
      if (onPersist) await onPersist();
      setMessage('本次登记已被明确拒绝，未创建运行；可修改参数后重新运行。');
    }
    setError(result.message);
  }

  async function runWith(parameters: Record<string, number>, label: string) {
    if (!template || busy||runningRef.current||pendingRef.current) return;
    runningRef.current=true;
    setBusy(true);
    setError('');
    setMessage('正在登记运行…');
    setComparison(null);
    let original:ComputePrepareRequest|null=null;
    try {
      const request:ComputePrepareRequest={
        template_id: template.template_id,
        parameters,
        variant_label: label.trim() || '当前参数',
        request_key: requestKey(view.view_id),
      };
      original=structuredClone(request);
      if(!rememberPending(request)){setError('原登记请求尚未保存，未登记或运行计算。');return;}
      if(onPersist)await onPersist();
      const prepared = await api.prepareComputeRun(structuredClone(request));
      if (isFailure(prepared)) {
        await explainPreparationFailure(prepared);
        return;
      }
      if(!rememberPending(null)){setError('登记已有回执，但恢复现场尚未确认；请保留原请求重试，未启动计算。');return;}
      if(onPersist)await onPersist();
      setMessage(`已登记运行 ${prepared.run.run_id}，真实计算中…`);
      await finishStart(prepared.run.run_id);
    } catch {
      if(original&&!pendingRef.current)rememberPending(original);
      setError('计算登记或现场保存尚未确认，原请求与后输入保留；请重试原计算登记。');
    } finally {
      runningRef.current=false;
      setBusy(false);
    }
  }

  function runPreset(kind: 'baseline' | 'variant' | 'unstable') {
    if (!template||pendingRef.current) return;
    const parameters = { ...template.defaults[kind] };
    const label = presetLabel(kind, parameters.h);
    setForm(formFrom(template, parameters));
    setVariantLabel(label);
    if(!persistForm(formFrom(template,parameters),label,null,templateId,{ parameters, variant_label: label }))return;
    void runWith(parameters, label);
  }

  function runCurrent() {
    if (!template) return;
    const parameters = parseForm(template, form);
    if (!parameters) {
      setError('参数未通过本地范围检查；请修正后再运行。');
      return;
    }
    if(!persistForm(form,variantLabel,pendingRef.current,templateId,{ parameters,...(variantLabel.trim()?{variant_label:variantLabel}:{}) }))return;
    void runWith(parameters, variantLabel || '当前参数');
  }

  async function retryPreparation(){
    const request=pendingRef.current;if(!request||runningRef.current)return;runningRef.current=true;setBusy(true);setError('');
    try{if(!persistForm())return;if(onPersist)await onPersist();const result=await api.prepareComputeRun(structuredClone(request));if(isFailure(result)){await explainPreparationFailure(result);return;}
      if(!rememberPending(null))return;if(onPersist)await onPersist();await refreshRuns(true);selectRun(result.run.run_id);setMessage('已确认原计算登记，没有自动启动；如需运行，请核对后点击记录中的“启动计划”。');
    }catch{if(!pendingRef.current)rememberPending(request);setError('原计算登记回执仍未确认，原请求与当前输入保留。');}finally{runningRef.current=false;setBusy(false);}
  }

  async function cancelActive() {
    if (!activeRunId) return;
    setMessage('取消请求已发送…');
    try {
      const result = await api.cancelComputeRun({ run_id: activeRunId });
      if (result.status === 'error' || result.status === 'read_only') setError(result.message);
      else if (result.status === 'cancel_requested') setMessage('取消请求已登记；运行收尾后状态会如实保存。');
      else if (result.status === 'not_running') setMessage(`运行当前状态：${STATUS_LABEL[result.run.run_status] ?? result.run.run_status}。`);
      else setMessage('计划已取消，未执行计算。');
    } catch {
      setError('取消请求未确认；原记录保持，请刷新查看。');
    }
  }

  async function viewResult(runId: string) {
    try {
      const result = await api.readComputeResult({ run_id: runId });
      if (result.status === 'ready') {
        setViewing({ runId, result: result.result });
        setError('');
      } else setError(result.message);
    } catch {
      setError('结果读取失败；已保存记录保持只读。');
    }
  }

  async function compareSelected() {
    const ids = latest.current?.selected_run_ids ?? [];
    if (ids.length !== 2) return;
    try {
      const result = await api.compareComputeRuns({ run_ids: ids });
      setComparison(result);
    } catch {
      setError('比较请求未确认；运行记录保持。');
    }
  }

  if (!local||restored.status==='unavailable') {
    return (
      <section className="wb-compute" role="alert">
        此计算视图状态暂不受支持，原状态保留；不会自动执行任何计算。
        {restored.status==='unavailable'&&<textarea readOnly aria-label="原计算恢复内容" value={JSON.stringify(restored.raw,null,2)}/>}
      </section>
    );
  }

  const viewingRun = viewing ? runs.find((run) => run.run_id === viewing.runId) ?? null : null;
  const viewingTemplate = viewing
    ? templates.find((item) => item.template_id === viewing.result.template_id) ?? null
    : null;

  return (
    <section {...leave} className="wb-compute" data-testid={`compute-tool-${view.view_id}`} data-view-id={view.view_id} aria-label="受控计算">
      <div className="wb-compute-heading">
        <strong>受控计算</strong>
        <span>固定模板 · 真实数值 · 可取消</span>
      </div>
      <p className="wb-compute-scope">
        只运行应用内固定 Euler 模板；参数为受限数值，不接受表达式、脚本或任意文件路径。曲线来自本次真实计算。
      </p>
      {loadError && <p className="wb-compute-error" role="alert">{loadError}</p>}
      {busy && <div className="wb-compute-running" role="status"><i />真实计算进行中；窗口仍可操作。</div>}
      <div className="wb-compute-scroll nodrag nowheel nopan" ref={scroll} onScroll={(event) => patch({ scroll_left: event.currentTarget.scrollLeft, scroll_top: event.currentTarget.scrollTop })}>
        <div className="wb-compute-form">
          <label className="wb-compute-field wb-compute-wide">
            <span>模板</span>
            <select aria-label="计算模板" value={templateId} disabled={busy || !templates.length||Boolean(pending)} onChange={(event) => changeTemplate(event.target.value)}>
              {templates.map((item) => (
                <option key={item.template_id} value={item.template_id}>{item.title} · {item.template_version}</option>
              ))}
            </select>
          </label>
          {template && (
            <>
              <div className="wb-compute-theory">
                <p><strong>方程</strong> {template.equation}</p>
                <p><strong>解析解</strong> {template.exact_solution}</p>
                <p><strong>理论稳定条件</strong> {template.stability_condition}</p>
              </div>
              <div className="wb-compute-params">
                {template.parameters.map((spec) => (
                  <label className="wb-compute-field" key={spec.key}>
                    <span>{spec.label} <small>{spec.unit} · {spec.min}–{spec.max}</small></span>
                    <input
                      type="number"
                      inputMode="decimal"
                      aria-label={`参数 ${spec.key}`}
                      value={form[spec.key] ?? ''}
                      min={spec.min}
                      max={spec.max}
                      step={spec.step}
                      disabled={busy}
                      onChange={(event) => changeParam(spec.key, event.target.value)}
                    />
                  </label>
                ))}
                <label className="wb-compute-field">
                  <span>变体标签 <small>1–100 字符</small></span>
                  <input
                    type="text"
                    aria-label="变体标签"
                    maxLength={100}
                    value={variantLabel}
                    disabled={busy}
                    onChange={(event) => {
                      setVariantLabel(event.target.value);
                      persistForm(form,event.target.value,pendingRef.current,templateId,event.target.value.trim()?{variant_label:event.target.value}:{});
                    }}
                  />
                </label>
              </div>
              {invalidFields.length > 0 && (
                <p className="wb-compute-error" role="alert">{invalidFields.length} 个参数为空、非数值或超出范围；本地检查未通过。</p>
              )}
              <div className="wb-compute-actions">
                <button type="button" disabled={busy||Boolean(pending)} onClick={() => runPreset('baseline')}>运行基线</button>
                <button type="button" disabled={busy||Boolean(pending)} onClick={() => runPreset('variant')}>运行更差变体</button>
                <button type="button" disabled={busy||Boolean(pending)} onClick={() => runPreset('unstable')}>运行不稳定反例</button>
                <button type="button" className="wb-compute-primary" disabled={busy || invalidFields.length > 0||Boolean(pending)} onClick={runCurrent}>运行当前参数</button>
                <button type="button" disabled={!activeRunId} onClick={() => void cancelActive()}>取消计算</button>
              </div>
            </>
          )}
          {message && <p className="wb-compute-status" role="status">{message}</p>}
          {error && <p className="wb-compute-error" role="alert">{error}</p>}
          {pending&&<div className="wb-compute-status" role="status"><p>原计算登记尚未确认：{pending.request_key}。重试保留原参数；后输入不会替换原请求，也不会自动运行。</p><button type="button" disabled={busy} onClick={()=>void retryPreparation()}>重试原计算登记</button></div>}
          <p className="wb-compute-limits">
            上限：{template?.limits.max_steps ?? 50000} 步 · 最多 {template?.limits.max_points ?? 1000} 个结果点 · {template?.limits.max_time_ms ?? 4000} ms · worker 内存 {template?.limits.memory_mb ?? 128} MB。计划与真实运行分开保存。
          </p>
        </div>

        {viewing && (
          <div className="wb-compute-result" data-testid="compute-result">
            <div className="wb-compute-result-head">
              <strong>真实运行结果</strong>
              <span className={`wb-compute-chip is-${viewing.result.status}`}>{STATUS_LABEL[viewing.result.status] ?? viewing.result.status}</span>
              {viewing.result.partial && <span className="wb-compute-chip is-partial">部分结果</span>}
              {viewing.result.error_code && <span className="wb-compute-chip is-error">{viewing.result.error_code}</span>}
            </div>
            <Curve result={viewing.result} />
            <div className="wb-compute-observed">
              <span>理论：{viewing.result.theory.stable ? '稳定条件满足' : '稳定条件不满足'}</span>
              <span>观察最大 |y|：{formatNumber(viewing.result.observed.max_abs)}</span>
              <span>非有限值：{viewing.result.observed.non_finite_at_step === null ? '未出现' : `第 ${viewing.result.observed.non_finite_at_step} 步`}</span>
              <span>步数：{viewing.result.steps}</span>
              <span>耗时：{formatNumber(viewing.result.timing.duration_ms)} ms</span>
              <span>worker 内存：{formatNumber(viewing.result.resource.worker_memory_bytes)} B</span>
            </div>
            <p className="wb-compute-theory-note">{viewing.result.theory.note}</p>
            <table className="wb-compute-metrics">
              <tbody>
                {(viewingTemplate?.metrics ?? Object.keys(viewing.result.metrics).map((key) => ({ key, label: key, unit: '', direction: 'context' as const }))).map((spec) => (
                  <tr key={spec.key}>
                    <th>{spec.label}</th>
                    <td>{formatNumber(viewing.result.metrics[spec.key])}{viewing.result.metrics[spec.key] === null ? '' : ` ${spec.unit}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {viewingRun && (
              <p className="wb-compute-meta">
                {viewingRun.variant_label} · {viewingRun.template_id}@{viewingRun.template_version} · 结果 SHA256 {viewingRun.result_sha256 ?? '未记录'}
              </p>
            )}
          </div>
        )}

        <div className="wb-compute-compare">
          <div className="wb-compute-result-head">
            <strong>并排比较</strong>
            <button type="button" disabled={selected.length !== 2} onClick={() => void compareSelected()}>比较选中的 2 条运行</button>
          </div>
          <p className="wb-compute-scope">同模板、同单位、同条件并排展示；不自动选择冠军，也不隐藏更差变体。</p>
          {comparison && comparison.status === 'ready' && (
            <div data-testid="compute-comparison">
              <p>{comparison.note}</p>
              <table className="wb-compute-compare-table">
                <thead><tr><th>运行</th><th>状态</th><th>理论</th>{Object.keys(comparison.rows[0]?.metrics ?? {}).map((key) => <th key={key}>{key}</th>)}</tr></thead>
                <tbody>
                  {comparison.rows.map((row) => (
                    <tr key={row.run_id}>
                      <td>{row.variant_label || row.run_id}</td>
                      <td>{STATUS_LABEL[row.run_status] ?? row.run_status}{row.partial ? ' · 部分' : ''}</td>
                      <td>{row.theory_stable ? '稳定' : row.theory_stable === false ? '不稳定' : '未记录'}</td>
                      {Object.keys(comparison.rows[0]?.metrics ?? {}).map((key) => <td key={key}>{formatNumber(row.metrics[key])}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="wb-compute-meta">共同条件：{Object.entries(comparison.shared).map(([key, value]) => `${key}=${value}`).join(' · ')}；差异字段：{comparison.differing.join(', ') || '无'}</p>
            </div>
          )}
          {comparison && comparison.status === 'not_comparable' && (
            <div className="wb-compute-error" role="status" data-testid="compute-not-comparable">
              不可直接比较：{comparison.reasons.join(' ')} {comparison.note}
            </div>
          )}
          {comparison && (comparison.status === 'error' || comparison.status === 'read_only') && (
            <p className="wb-compute-error" role="alert">{comparison.message}</p>
          )}
        </div>

        <div className="wb-compute-runs">
          <div className="wb-compute-result-head">
            <strong>运行记录 <span>{runs.length}</span></strong>
            <button type="button" onClick={() => void refreshRuns(false)}>刷新记录</button>
          </div>
          {!runs.length ? (
            <p className="wb-compute-empty">还没有运行记录。计划、真实运行、失败与取消会分别保存。</p>
          ) : (
            <ul>
              {runs.map((run) => (
                <li key={run.run_id} data-run-id={run.run_id} className={run.read_only ? 'is-readonly' : undefined}>
                  <input
                    type="checkbox"
                    aria-label={`选择运行 ${run.run_id}`}
                    checked={selected.includes(run.run_id)}
                    onChange={() => toggleRun(run.run_id)}
                  />
                  <div className="wb-compute-run-main">
                    <strong>{run.variant_label || '未命名运行'}</strong>
                    <small>
                      {run.template_known ? `${run.template_id}@${run.template_version}` : '未知模板 · 只读'} · h={formatNumber(run.parameters.h)} · {run.step_count} 步
                      {run.read_only ? ' · 不自动执行' : ''}
                    </small>
                  </div>
                  <span className={`wb-compute-chip is-${run.run_status}`}>{STATUS_LABEL[run.run_status] ?? run.run_status}</span>
                  <span className={`wb-compute-chip ${run.theory_stable ? 'is-stable' : run.theory_stable === false ? 'is-unstable' : ''}`}>
                    {run.theory_stable === null ? '理论未记录' : run.theory_stable ? '理论稳定' : '理论不稳定'}
                  </span>
                  {run.partial && <span className="wb-compute-chip is-partial">部分</span>}
                  {run.error_code && <span className="wb-compute-chip is-error">{run.error_code}</span>}
                  <span className="wb-compute-run-metrics">末值 {formatNumber(run.metrics.final_value)} · 误差 {formatNumber(run.metrics.analytic_error_final)}</span>
                  <button type="button" disabled={!run.result_available || run.read_only} onClick={() => void viewResult(run.run_id)}>查看结果</button>
                  {run.run_status === 'planned' && run.template_known && (
                    <button type="button" disabled={busy} onClick={() => { setBusy(true); void finishStart(run.run_id).finally(() => setBusy(false)); }}>启动计划</button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

function Curve({ result }: { result: ComputeResultArtifact }) {
  const points = result.points.filter((point) => Number.isFinite(point.t) && Number.isFinite(point.y));
  if (points.length < 2) {
    return <p className="wb-compute-empty">结果没有足够的真实点绘制曲线；不会用预制点补足。</p>;
  }
  const width = 560;
  const height = 150;
  const pad = 26;
  const times = points.map((point) => point.t);
  const values = points.map((point) => point.y);
  const t0 = times[0];
  const t1 = times[times.length - 1];
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return <p className="wb-compute-empty">结果包含非有限值，无法绘制。</p>;
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const sx = (t: number) => pad + (t1 === t0 ? 0 : ((t - t0) / (t1 - t0)) * (width - pad * 2));
  const sy = (y: number) => height - pad - ((y - min) / (max - min)) * (height - pad * 2);
  const polyline = points.map((point) => `${sx(point.t).toFixed(2)},${sy(point.y).toFixed(2)}`).join(' ');
  const zero = min <= 0 && max >= 0 ? sy(0) : null;
  return (
    <div className="wb-compute-plot">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="真实计算曲线">
        <line x1={pad} y1={height - pad} x2={width - pad} y2={height - pad} className="axis" />
        <line x1={pad} y1={pad} x2={pad} y2={height - pad} className="axis" />
        {zero !== null && <line x1={pad} y1={zero} x2={width - pad} y2={zero} className="zero" />}
        <polyline points={polyline} className={result.partial ? 'curve partial' : 'curve'} />
        <text x={pad} y={13}>{formatNumber(max)}</text>
        <text x={pad} y={height - 6}>{formatNumber(min)}</text>
        <text x={width - pad} y={height - 6} textAnchor="end">t={formatNumber(t1)}</text>
      </svg>
      <p className="wb-compute-meta">
        {points.length} 个真实点 · t∈[{formatNumber(t0)}, {formatNumber(t1)}] · {result.partial ? '部分结果（运行未完成）' : '完整运行'}
      </p>
    </div>
  );
}

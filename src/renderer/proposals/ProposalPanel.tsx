/**
 * 外部 Agent 提案审阅面板。
 *
 * 只展示与决定：导出授权快照、导入预览、逐项差异与来源、明确接受或拒绝。
 * 任何写入都由主进程统一命令服务完成，本组件没有“直接保存正文”的路径。
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ProposalApi, ProposalCandidate } from '../../shared/proposal-api';
import { ALLOWED_OPS, MAX_BODY_CHARS, MAX_OPERATIONS, MAX_PACKAGE_BYTES } from '../../shared/proposal-api';
import { ProposalSession } from './ProposalSession';
import {ProposalViewDraftSchema,readProposalViewDraft,type ProposalViewDraft}from'../../shared/proposal-view-draft';
import{usePersistedToolLeave}from'../workbench/usePersistedToolLeave';
import type{ToolLeaveRegistry}from'../workbench/ToolLeaveRegistry';
import './proposals.css';

export interface ProposalPanelProps {
  api: ProposalApi;
  /** 当前选中的论文版本/笔记，作为可勾选的授权范围；为空时只允许新建 insight。 */
  scope?: { paperVersionIds: string[]; noteIds: string[];paperLabels?:Record<string,string>;noteLabels?:Record<string,string> };
  onOpenTarget?: (entityId: string) => void;
  onBusyChange?: (busy: boolean,owner?:string) => void;
  viewId?:string;
  initialDraft?:unknown;
  onDraft?:(draft:ProposalViewDraft)=>boolean;
  onPersist?:()=>Promise<void>;
  leaveRegistry?:ToolLeaveRegistry;
}

const OP_LABEL: Record<string, string> = {
  create_insight: '新建洞察候选',
  append_note: '向笔记追加候选段落',
};

function defaultTaskId(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `prop_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}_${crypto.randomUUID().replaceAll('-','').slice(0,12)}`;
}

export function ProposalPanel({ api, scope, onOpenTarget, onBusyChange,viewId,initialDraft,onDraft,onPersist,leaveRegistry }: ProposalPanelProps): React.ReactElement {
  const restored=useRef(readProposalViewDraft(initialDraft)).current;
  const operationOwner=useRef('proposal_'+crypto.randomUUID()).current;
  const sessionRef=useRef<ProposalSession|null>(null);
  if(!sessionRef.current)sessionRef.current=new ProposalSession(api,busy=>onBusyChange?.(busy,operationOwner),restored.status==='ready'?restored.draft.selected_candidate_id:null);
  const session=sessionRef.current;
  const [, setTick] = useState(0);
  const [taskId, setTaskId] = useState(()=>restored.status==='ready'?restored.draft.task_id:defaultTaskId());
  const [confirmed, setConfirmed] = useState('');
  const [rejections,setRejections]=useState<Record<string,string>>(()=>restored.status==='ready'?restored.draft.rejections:{});
  const [preparing,setPreparing]=useState(false),preparingRef=useRef(false),lastPersisted=useRef(''),confirmationRef=useRef(confirmed);confirmationRef.current=confirmed;
  const loaded = useRef(false);

  useEffect(() => {
    const stop = session.subscribe(() => setTick((value) => value + 1));
    if (!loaded.current) {
      loaded.current = true;
      void session.load();
    }
    return stop;
  }, [session]);

  const snapshot = session.getSnapshot();
  const candidate = session.selected();
  const busy = snapshot.busy||preparing;
  const readOnly = snapshot.status === 'read_only'||restored.status==='unavailable';
  const rejectReason=candidate?rejections[candidate.candidate_id]??'':'';
  const setRejectReason=(value:string)=>{if(!candidate)return;const occupied=Object.entries(rejections).filter(([,text])=>text!=='');if(!Object.hasOwn(rejections,candidate.candidate_id)&&occupied.length>=32){session.note('本视图已保留32份理由；请先明确清空不需要的理由，或另放一个审阅视图，旧输入没有被删除。');return;}setRejections(old=>{const next=Object.fromEntries(Object.entries(old).filter(([,text])=>text!==''));if(value)next[candidate.candidate_id]=value;else delete next[candidate.candidate_id];return next;});};
  const paperVersionIds = scope?.paperVersionIds ?? [];
  const noteIds = scope?.noteIds ?? [];
  const [selectedPapers, setSelectedPapers] = useState<string[]>([]);
  const [selectedNotes, setSelectedNotes] = useState<string[]>([]);
  const paperKey = paperVersionIds.join('|');
  const noteKey = noteIds.join('|');
  useEffect(() => { setSelectedPapers(old=>old.filter(id=>paperVersionIds.includes(id))); }, [paperKey]);
  useEffect(() => { setSelectedNotes(old=>old.filter(id=>noteIds.includes(id))); }, [noteKey]);
  function persistDraft(){if(restored.status==='unavailable')return false;const draft:ProposalViewDraft={version:1,task_id:taskId,selected_candidate_id:snapshot.selectedId,rejections};if(!ProposalViewDraftSchema.safeParse(draft).success){session.note('提案审阅输入超出恢复格式，请保留输入后核对。');return false;}const signature=JSON.stringify(draft);if(signature===lastPersisted.current)return true;const ok=onDraft?onDraft(draft):true;if(ok)lastPersisted.current=signature;else session.note('提案审阅输入尚未进入保存队列，请保留视图重试。');return ok;}
  const signature=JSON.stringify([taskId,snapshot.selectedId,rejections]);
  const leave=usePersistedToolLeave(leaveRegistry,viewId??operationOwner,{canPrepare:()=>!session.getSnapshot().busy&&!preparingRef.current&&restored.status!=='unavailable',isQueued:()=>lastPersisted.current===JSON.stringify({version:1,task_id:taskId,selected_candidate_id:session.getSnapshot().selectedId,rejections}),signature:()=>signature,persist:persistDraft,flush:onPersist});
  useLayoutEffect(()=>{persistDraft();},[signature]);
  async function action(work:()=>Promise<unknown>){if(preparingRef.current||snapshot.busy||readOnly)return;preparingRef.current=true;setPreparing(true);onBusyChange?.(true,operationOwner);try{if(!persistDraft())return;if(onPersist)await onPersist();await work();}catch{session.note('审阅现场保存未确认，请保留输入重试；没有继续执行此操作。');}finally{preparingRef.current=false;setPreparing(false);onBusyChange?.(false,operationOwner);}}
  const toggle = (value: string, selected: string[], setSelected: (next: string[]) => void) => {
    setSelected(selected.includes(value) ? selected.filter(item => item !== value) : [...selected, value]);
  };

  const exportTask = async () => {
    if (!selectedPapers.length) {
      setTick((value) => value + 1);
      return;
    }
    await action(()=>session.exportTask({ taskId, paperVersionIds: selectedPapers.filter(id=>paperVersionIds.includes(id)), noteIds: selectedNotes.filter(id=>noteIds.includes(id)) }));
  };

  const accept = async () => {
    if (!candidate) return;
    if (confirmed !== candidate.candidate_id) return;
    const target=candidate.candidate_id;await action(async()=>{if(confirmationRef.current!==target){session.note('写入确认已撤回，未采用提案。');return;}await session.accept(candidate.store_revision);});
    setConfirmed('');
  };

  const reject = async () => {
    if (!candidate) return;
    const target=candidate.candidate_id,reason=rejectReason;await action(async()=>{const ok=await session.reject(reason);if(ok)setRejections(old=>{if(old[target]!==reason)return old;const next={...old};delete next[target];return next;});});
  };

  return (
    <section {...leave} className="pb-proposal" data-testid="proposal-panel" data-view={viewId}>
      <header className="pb-proposal-head">
        <div>
          <h3>外部 Agent 提案</h3>
          <p className="pb-proposal-hint">
            导出任务交给外部 Agent，再导入它的建议。先查看来源与差异，确认采用后才会写入笔记。
          </p>
        </div>
        <span className="pb-proposal-badge" data-testid="proposal-status">
          {snapshot.status === 'loading' ? '读取中…' : readOnly ? '只读' : `${snapshot.candidates.filter((c) => c.status === 'pending').length} 个待审`}
        </span>
      </header>

      <div className="pb-proposal-export">
        <label className="pb-proposal-field">
          <span>任务号</span>
          <input
            className="pb-proposal-input"
            value={taskId}
            data-testid="input-task-id"
            maxLength={96}
            disabled={busy||readOnly}
            onChange={(event) => setTaskId(event.target.value.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96))}
          />
        </label>
        <div className="pb-proposal-scope" data-testid="proposal-scope">
          授权范围：{selectedPapers.length}/{paperVersionIds.length} 个论文版本 · {selectedNotes.length}/{noteIds.length} 个笔记
          {paperVersionIds.length === 0 && <em>（先在画布选择一个 PDF 原件）</em>}
          <div data-testid="proposal-scope-select" className="pb-proposal-scope-select">
            {paperVersionIds.map(id => <label key={id} title={scope?.paperLabels?.[id]??id}><input type="checkbox" disabled={busy||readOnly} data-testid={`scope-paper-${id}`} checked={selectedPapers.includes(id)} onChange={() => toggle(id, selectedPapers, setSelectedPapers)} /><span>论文 {scope?.paperLabels?.[id]??id}</span></label>)}
            {noteIds.map(id => <label key={id} title={scope?.noteLabels?.[id]??id}><input type="checkbox" disabled={busy||readOnly} data-testid={`scope-note-${id}`} checked={selectedNotes.includes(id)} onChange={() => toggle(id, selectedNotes, setSelectedNotes)} /><span>笔记 {scope?.noteLabels?.[id]??id}</span></label>)}
          </div>
        </div>
        <div className="pb-proposal-actions">
          <button
            className="pb-proposal-btn primary"
            disabled={busy || readOnly || selectedPapers.length === 0}
            data-testid="btn-export-task"
            onClick={() => void exportTask()}
          >
            导出授权任务快照
          </button>
          <button
            className="pb-proposal-btn"
            disabled={busy || readOnly}
            data-testid="btn-import-proposal"
            onClick={() => void action(()=>session.importProposal())}
          >
            导入提案 JSON…
          </button>
          <button type="button" className="pb-proposal-btn" disabled={busy} data-testid="btn-refresh-proposals" onClick={()=>void session.load()}>刷新提案状态</button>
        </div>
        <details className="pb-proposal-format"><summary>文件格式与限制</summary><p className="pb-proposal-limits">
          上限：{MAX_OPERATIONS} 个操作 / 单条 {MAX_BODY_CHARS} 字 / 包 {Math.round(MAX_PACKAGE_BYTES / 1024)} KiB；白名单{' '}
          {ALLOWED_OPS.join(' / ')}。外部结果必须是 ai_candidate · unreviewed，导入不会自动采用。
        </p></details>
      </div>

      <p className="pb-proposal-hint" role="status">审阅草稿随窗口保存；授权范围与采用确认需要每次勾选。</p>
      {restored.status==='unavailable'&&<div role="alert">此提案恢复格式暂不受支持，原内容只读保留。<textarea readOnly aria-label="原提案恢复内容" value={JSON.stringify(restored.raw,null,2)}/></div>}

      {snapshot.message && (
        <div className="pb-proposal-message" data-testid="proposal-message" role="status">
          {snapshot.message}
        </div>
      )}

      {snapshot.candidates.length > 0 && (
        <div className="pb-proposal-body">
          <ul className="pb-proposal-candidates" data-testid="proposal-candidates">
            {snapshot.candidates.map((item) => (
              <li key={item.candidate_id}>
                <button
                  type="button"
                  className={`pb-proposal-chip ${item.candidate_id === snapshot.selectedId ? 'active' : ''}`}
                  data-testid={`candidate-chip-${item.candidate_id}`}
                  disabled={busy}
                  onClick={() => {
                    session.select(item.candidate_id);
                    setConfirmed('');
                  }}
                >
                  <span className="pb-proposal-chip-title">{item.task_id}</span>
                  <span className={`pb-proposal-chip-state ${item.status}`}>
                    {item.status === 'pending' ? '待审' : item.status === 'accepted' ? '已采用' : '已拒绝'}
                  </span>
                </button>
              </li>
            ))}
          </ul>

          {candidate && <CandidateDetail candidate={candidate} onOpenTarget={onOpenTarget} />}

          {candidate?.status === 'pending' && (
            <div className="pb-proposal-decide">
              <label className="pb-proposal-confirm">
                <input
                  type="checkbox"
                  data-testid="accept-confirm-checkbox"
                  checked={confirmed === candidate.candidate_id}
                  disabled={snapshot.busy||readOnly}
                  onChange={(event) => setConfirmed(event.target.checked ? candidate.candidate_id : '')}
                />
                我已逐项核对差异、来源与影响实体，确认写入正文
              </label>
              <div className="pb-proposal-actions">
                <button
                  className="pb-proposal-btn primary"
                  disabled={busy || readOnly || confirmed !== candidate.candidate_id}
                  data-testid="btn-accept"
                  onClick={() => void accept()}
                >
                  明确接受并写入
                </button>
                <input
                  className="pb-proposal-input grow"
                  placeholder="拒绝理由（必填，便于回溯）"
                  maxLength={500}
                  data-testid="input-reject-reason"
                  value={rejectReason}
                  disabled={busy||readOnly}
                  onChange={(event) => setRejectReason(event.target.value)}
                />
                <button
                  className="pb-proposal-btn"
                  disabled={busy || readOnly}
                  data-testid="btn-reject"
                  onClick={() => void reject()}
                >
                  拒绝
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <footer className="pb-proposal-history" data-testid="proposal-history">
        <h4>已处理</h4>
        {snapshot.candidates.filter((item) => item.status !== 'pending').length === 0 && (
          <p className="pb-proposal-empty">还没有已采用或已拒绝的候选。</p>
        )}
        <ul>
          {snapshot.candidates
            .filter((item) => item.status !== 'pending')
            .slice(0, 8)
            .map((item) => (
              <li key={item.candidate_id} data-testid={`history-${item.candidate_id}`}>
                <button type="button" disabled={busy} className="pb-proposal-history-row" data-testid={`history-select-${item.candidate_id}`} onClick={() => {session.select(item.candidate_id);setConfirmed('');}}>
                  <span className={`pb-proposal-chip-state ${item.status}`}>{item.status === 'accepted' ? '已采用' : '已拒绝'}</span>
                  <span>{item.task_id}</span>
                  <span className="pb-proposal-history-detail">
                    {item.decision?.at ? new Date(item.decision.at).toLocaleString() : ''}
                    {item.decision?.reason ? ` · ${item.decision.reason}` : ''}
                  </span>
                </button>
              </li>
            ))}
        </ul>
      </footer>
    </section>
  );
}


function CandidateDetail({
  candidate,
  onOpenTarget,
}: {
  candidate: ProposalCandidate;
  onOpenTarget?: (entityId: string) => void;
}): React.ReactElement {
  return (
    <div className="pb-proposal-detail" data-testid="proposal-detail">
      <div className="pb-proposal-detail-head">
        <strong>候选 {candidate.candidate_id.slice(4, 12)}</strong>
        <span>基础版本 #{candidate.base_revision}</span>
      </div>
      <table className="pb-proposal-table" data-testid="proposal-items">
        <thead>
          <tr>
            <th>#</th>
            <th>操作</th>
            <th>目标</th>
            <th>动作</th>
            <th>字数（现有→新增→合计）</th>
            <th>来源证据</th>
          </tr>
        </thead>
        <tbody>
          {candidate.items.map((item) => (
            <tr key={item.index} data-testid={`proposal-item-${item.index}`}>
              <td>{item.index + 1}</td>
              <td>{OP_LABEL[item.op] ?? item.op}</td>
              <td>
                <button
                  type="button"
                  className="pb-proposal-link"
                  data-testid={`open-target-${item.target}`}
                  onClick={() => onOpenTarget?.(item.target)}
                >
                  {item.target}
                </button>
              </td>
              <td>{item.action === 'create' ? '新增' : '追加'}</td>
              <td>
                {item.body_chars} → +{item.added_chars} → {item.result_chars}
              </td>
              <td>
                {item.evidence.map((ref) => (
                  <span key={ref.id} className="pb-proposal-evidence" title={ref.quote}>
                    第 {ref.page_index + 1} 页
                  </span>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {candidate.warnings.length > 0 && (
        <ul className="pb-proposal-warnings" data-testid="proposal-warnings">
          {candidate.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

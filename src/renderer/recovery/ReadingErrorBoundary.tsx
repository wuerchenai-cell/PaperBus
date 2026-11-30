import {Component, Fragment, useEffect, useState, useSyncExternalStore, type ReactNode} from 'react';
import {ProblemJournal, rendererProblems} from './ProblemJournal';
import './reading-error.css';

type Props = {surface: string; children: ReactNode; journal?: ProblemJournal};
type State = {failed: boolean; problemId: string | null; attempt: number};

function ProblemSummary({journal}: {journal: ProblemJournal}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" onClick={() => setOpen(value => !value)}>
      {open ? '收起诊断摘要' : '查看本次诊断摘要'}
    </button>
    {open && <label className="pb-problem-summary">仅本次会话的错误编号、时间与组件类型
      <textarea aria-label="本次诊断摘要" readOnly rows={6}
        value={JSON.stringify({format: 'paperbus-ui-diagnostic-v1', entries: journal.snapshot()}, null, 2)}/>
      <small>未记录正文、网址、路径或原始错误消息；不会自动发送。可自行选择复制。</small>
    </label>}
  </>;
}

/** No automatic reload or canonical writes. A tool boundary remains below its
 * note/session host so neighboring views and that host's drafts stay mounted. */
export class ReadingErrorBoundary extends Component<Props, State> {
  state: State = {failed: false, problemId: null, attempt: 0};

  static getDerivedStateFromError(): Partial<State> { return {failed: true}; }

  componentDidCatch(error: unknown) {
    const problem = (this.props.journal ?? rendererProblems).record(this.props.surface, 'render', error);
    this.setState({problemId: problem.id});
  }

  render() {
    if (!this.state.failed) return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
    const global = this.props.surface === 'workbench';
    return <section className="pb-reading-error" role="alert" aria-label="阅读界面异常">
      <strong>{global ? '工作台暂时无法显示' : '此阅读视图暂时无法显示'}</strong>
      <p>已提交资料不会因这个界面错误被删除。未提交内容是否落盘尚未确认，请保留窗口并核对草稿恢复；不要重复导入或覆盖原文件。</p>
      <small>错误编号：{this.state.problemId ?? '正在登记'}</small>
      <div className="pb-reading-error-actions">
        <button type="button" onClick={() => this.setState(state => ({failed: false, problemId: null, attempt: state.attempt + 1}))}>
          {global ? '重新读取工作台' : '重试显示此视图'}
        </button>
        <ProblemSummary journal={this.props.journal ?? rendererProblems}/>
      </div>
      {(global || this.props.surface === 'web') && <small>重新读取后检查恢复中心。网站中尚未发送的输入不能据此保证恢复。</small>}
    </section>;
  }
}

function RenderAttempt({render}: {render: () => ReactNode}) { return <>{render()}</>; }

/** The callback must execute inside the boundary; passing renderTool(view) as
 * an already evaluated child would miss exceptions from renderTool itself. */
export function ProtectedToolContent({surface, render, journal}: {surface: string; render: () => ReactNode; journal?: ProblemJournal}) {
  return <ReadingErrorBoundary surface={surface} journal={journal}><RenderAttempt render={render}/></ReadingErrorBoundary>;
}

export function RendererProblemNotice({journal = rendererProblems,surface='workbench'}: {journal?: ProblemJournal;surface?:string}) {
  useSyncExternalStore(journal.subscribe, journal.getSnapshot, journal.getSnapshot);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [persistenceFailed,setPersistenceFailed]=useState(false),[retry,setRetry]=useState(0);
  useEffect(()=>{
    const record=window.paperbusWorkspace?.recordUiProblem;if(!record)return;
    let live=true,draining=false;const attempted=new Set<string>(),pending=new Map<string,ReturnType<ProblemJournal['record']>>();
    const drain=async()=>{
      if(draining)return;draining=true;
      try{while(live&&pending.size){
        const [id,entry]=pending.entries().next().value!;pending.delete(id);attempted.add(id);
        try{const result=await record(entry);if(live&&result.status!=='saved')setPersistenceFailed(true);}
        catch{if(live)setPersistenceFailed(true);}
      }}finally{draining=false;}
    };
    const flush=()=>{
      const entries=journal.snapshot(),ids=new Set(entries.map(entry=>entry.id));
      for(const id of attempted)if(!ids.has(id))attempted.delete(id);
      for(const id of pending.keys())if(!ids.has(id))pending.delete(id);
      for(const entry of entries)if(!attempted.has(entry.id))pending.set(entry.id,entry);
      void drain();
    };
    setPersistenceFailed(false);const unsubscribe=journal.subscribe(flush);flush();
    return()=>{live=false;pending.clear();unsubscribe();};
  },[journal,retry]);
  useEffect(() => {
    const failure = (event: ErrorEvent) => { journal.record(surface, 'async', event.error); };
    const rejection = (event: PromiseRejectionEvent) => { journal.record(surface, 'async', event.reason); };
    window.addEventListener('error', failure);
    window.addEventListener('unhandledrejection', rejection);
    return () => {
      window.removeEventListener('error', failure);
      window.removeEventListener('unhandledrejection', rejection);
    };
  }, [journal,surface]);
  const latest = journal.snapshot().filter(entry => entry.event === 'async').at(-1);
  if(persistenceFailed)return <aside className="pb-renderer-problem" role="status">
    <span>诊断记录尚未保存；本次摘要仍在当前窗口，可先自行复制。</span>
    <ProblemSummary journal={journal}/><button type="button" onClick={()=>setRetry(value=>value+1)}>重试保存诊断</button>
  </aside>;
  if (!latest || latest.id === dismissed) return null;
  return <aside className="pb-renderer-problem" role="status" aria-label="操作异常提示">
    <strong>操作出现异常，结果尚未确认</strong>
    <span>请保留当前输入，在原操作处核对保存或重试。{latest.id}</span>
    <ProblemSummary journal={journal}/>
    <button type="button" aria-label="收起异常提示" onClick={() => setDismissed(latest.id)}>×</button>
  </aside>;
}

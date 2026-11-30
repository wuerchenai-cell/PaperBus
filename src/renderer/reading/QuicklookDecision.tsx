import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {readingDecision,readingDecisionLabels,type ReadingDecisionChoice} from '../../shared/reading-decision';
import type {WorkbenchUiSession} from '../workbench/WorkbenchUiSession';

export interface QuicklookDecisionControls{
  source:{paperVersionId:string;assetSha256:string};
  ui:Pick<WorkbenchUiSession,'subscribe'|'get'>;
  onSave:(value:ReadingDecisionChoice)=>Promise<boolean>;
  onRetry:()=>Promise<boolean>;
}

export function QuicklookDecision({controls}:{controls:QuicklookDecisionControls}){
  const state=useSyncExternalStore(controls.ui.subscribe,controls.ui.get);
  const value=readingDecision(state.state.reading_decisions,controls.source)?.value??'';
  const readOnly=state.status==='read_only';
  const running=useRef(false),generation=useRef(0),attempt=useRef<{value:ReadingDecisionChoice}|null>(null);
  const sourceKey=controls.source.paperVersionId+':'+controls.source.assetSha256,currentSource=useRef(sourceKey);currentSource.current=sourceKey;
  const [busy,setBusy]=useState(false);
  const [problem,setProblem]=useState('');
  useEffect(()=>{generation.current++;running.current=false;attempt.current=null;setBusy(false);setProblem('');},[sourceKey]);
  async function run(save:()=>Promise<boolean>){
    if(running.current||readOnly)return;
    const token=++generation.current,source=sourceKey;
    running.current=true;setBusy(true);setProblem('');
    try{const saved=await save();if(token===generation.current&&source===currentSource.current&&!saved)setProblem('标记尚未确认保存。请重试，或从阅读路线检查当前项目状态。');}
    catch{if(token===generation.current&&source===currentSource.current)setProblem('标记尚未保存。请核对当前项目和保存状态。');}
    finally{if(token===generation.current&&source===currentSource.current){running.current=false;setBusy(false);}}
  }
  return <section aria-label="本篇阅读安排" className="pdf-quicklook-decision">
    <label>阅读安排 <select aria-label="本篇阅读安排" value={value} disabled={busy||readOnly} onChange={event=>{
      const choice=event.currentTarget.value as ReadingDecisionChoice|'';
      const selected=choice||null;attempt.current={value:selected};void run(()=>controls.onSave(selected));
    }}>
      <option value="">未标记</option>
      {Object.entries(readingDecisionLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
    </select></label>
    <small>可随时更改。暂不读的文献仍留在资料库。</small>
    {readOnly&&<small>当前阅读现场为只读。</small>}
    {state.pending&&<small role="status">阅读安排待确认保存。</small>}
    {problem&&<p role="alert">{problem}{(state.pending||attempt.current)&&<button type="button" disabled={busy||readOnly} onClick={()=>{const prior=attempt.current;void run(async()=>{if(state.pending&&!await controls.onRetry())return false;return prior?controls.onSave(prior.value):true;});}}>重试保存阅读安排</button>}</p>}
  </section>;
}

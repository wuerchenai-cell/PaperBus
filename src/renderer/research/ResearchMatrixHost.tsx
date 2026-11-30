import{useCallback,useEffect,useId,useRef,useState}from'react';import type{ToolViewInstance,ViewCommand}from'../../shared/workspace';import{ResearchContextSchema}from'../../shared/workspace';import type{WorkspaceApi,PaperAsset}from'../../shared/workspace-api';import type{ResearchGoalSnapshot,ResearchGoalSelection}from'../../shared/research-goal-api';import{ResearchComparisonPanel,type ResearchComparisonHandle}from'./ResearchComparisonPanel';
export function ResearchMatrixHost({view,api,papers,snapshot,selected,onCommand,onOpenEvidence,onHandle}:{view:ToolViewInstance;api:WorkspaceApi;papers:readonly PaperAsset[];snapshot:ResearchGoalSnapshot|null;selected:ResearchGoalSelection|null;onCommand:(c:ViewCommand)=>boolean;onOpenEvidence:(id:string)=>void;onHandle:(id:string,h:ResearchComparisonHandle|null,owner:string)=>void}){
 const panel=useRef<ResearchComparisonHandle|null>(null),[message,setMessage]=useState('');const local=view.local_state as Record<string,unknown>,parsed=ResearchContextSchema.safeParse(local.research_context),context=parsed.success?parsed.data:null;
 const registration=useId();
 const ref=useCallback((handle:ResearchComparisonHandle|null)=>{panel.current=handle;onHandle(view.view_id,handle,registration);},[onHandle,view.view_id,registration]);
 const goal=context?snapshot?.goals.find(g=>g.id===context.goalId&&g.dossierIds.includes(context.dossierId)):null;
 const contextKey=context?view.view_id+':'+context.dossierId+':'+context.goalId:null,[retainedContext,setRetainedContext]=useState<string|null>(null);
 useEffect(()=>{if(goal&&contextKey)setRetainedContext(contextKey);},[goal,contextKey]);
 function bind(){if(!selected)return;const ready=panel.current?.prepareToLeave();if(ready&&!ready.ok){setMessage(ready.reason);return;}if(!onCommand({type:'UpdateViewState',view_id:view.view_id,local_state:{...local,research_context:selected}})){setMessage('目标绑定尚未保存，原绑定保留。');return;}setMessage('');}
 return<section className="research-matrix-host" data-testid={'research-matrix-'+view.view_id}>
  <div className="research-matrix-binding"><strong>{goal?.title??(context?'原目标暂不可用':'先绑定研究目标')}</strong><button disabled={!selected} onClick={bind}>绑定当前研究目标</button><small>每个比较窗口独立保留目标；全局切换不会替换此窗口。</small></div>
  {message&&<p role="alert">{message}</p>}
  {context&&!goal&&<p role="status">原目标或专题暂不可用，绑定和现有本地输入保留。请核对目标；保存仍需通过原目标与版本校验。</p>}
  {context&&(goal||retainedContext===contextKey)?<ResearchComparisonPanel key={contextKey} ref={ref} api={api} evidenceApi={api} recoveryApi={typeof api.loadResearchRecovery==='function'&&typeof api.commitResearchRecovery==='function'?api:undefined} viewId={view.view_id} context={context} memberships={snapshot?.memberships??[]} papers={papers} onOpenEvidence={onOpenEvidence}/>:!context&&<p role="status">从顶部“研究目标”建立或选择目标，再点“绑定当前研究目标”。</p>}
 </section>;
}

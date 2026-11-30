import {useEffect, useRef, useState,useSyncExternalStore} from 'react';
import {LocalReadTimeout,withLocalReadDeadline} from '../async/local-read-deadline';
import type{ResourceLifecycleSession}from'./ResourceLifecycleSession';
import{ResourceLifecycleControls}from'./ResourceLifecycleControls';
const noSubscribe=()=>()=>{},noLifecycle=()=>null;
import type {ReferenceObservation, ReferenceResource, ReferenceSource, ResourceCatalogResult, ResourceReferenceApi, ResourceReferenceCategory, ResourceUsesResult} from '../../shared/resource-reference-api';
import './ResourceUsesPanel.css';

type ReadyCatalog = Extract<ResourceCatalogResult, {status:'ready'}>;
type ReadyUses = Extract<ResourceUsesResult, {status:'ready'}>;
const categories: {value:ResourceReferenceCategory;title:string}[] = [
 {value:'canonical',title:'规范资料'},
 {value:'view',title:'工作区视图'},
 {value:'draft',title:'编辑草稿'},
 {value:'recovery',title:'恢复记录'},
 {value:'external_task',title:'外部任务'},
];
const sources: Record<ReferenceSource,string> = {
 deletion_recovery:'回收与窗口恢复记录',workbench_ui:'工作界面与Agent输入',
 canonical:'规范资料',canvas:'工作区视图',note_drafts:'笔记草稿',research_drafts:'研究恢复草稿',parse_drafts:'解析与复核恢复稿',
 ai_reading:'外部阅读任务',ai_question:'外部提问任务',ai_map:'外部证据图任务',
 proposal_journal:'提案任务与冻结来源',experiment_journal:'实验任务与回收结果',
};
const types: Record<string,string> = {annotation:'个人批注',
 paper:'论文',paper_version:'论文版本',paperVersion:'论文版本',asset:'原文文件',
 note:'独立笔记',paper_map:'导图',paper_html:'HTML 成果',generated_html:'HTML 成果',
 paper_artifact:'论文成果',evidence:'摘录',dossier:'研究专题',research_topic:'研究专题',
 research_goal:'研究目标',goal:'研究目标',comparison_matrix:'比较矩阵',research_comparison:'比较矩阵',
 reader:'原文视图',note_editor:'笔记视图',map:'导图视图',
 pdf:'原文视图',web:'网页视图',compare:'对照视图',html:'交互式阅读',membership:'文献筛选',compute:'受控计算',chart:'图表取数',tensor_check:'张量核对',digitizer_record:'近似取数记录',
 ai_reading:'外部阅读任务',ai_question:'外部提问任务',ai_map:'外部证据图任务',parse_recovery:'解析与复核恢复稿',
 proposal:'外部提案窗口',experiment:'实验包窗口',proposal_journal:'提案冻结来源',experiment_journal:'实验冻结来源与回收结果',
};
const states: Record<string,string> = {
 active:'使用中',archived:'已归档',deleted:'已标记删除',pending:'待处理',
 ready:'可用',draft:'草稿',open:'已打开',closed:'已关闭',exported:'已导出',
 adopted:'已采用',completed:'已完成',cancelled:'已取消',recovered:'已恢复',
 '当前窗口':'当前窗口','当前工作台':'当前工作台','未提交':'未提交','待恢复':'待恢复','已登记冻结来源':'已登记冻结来源',
};
function resourceType(type: string) {return types[type]??'其他资料';}
function resourceState(state: string) {return states[state]??'状态待核对';}
function title(value: string, fallback: string) {return value.trim()||fallback;}
function label(resource: ReferenceResource) {
 return `${title(resource.title,'未命名资料')} · ${resourceType(resource.type)} · ${resourceState(resource.lifecycle)} · 修订 ${resource.revision}`;
}
function Coverage({observation, catalog = false}:{observation:ReferenceObservation;catalog?:boolean}) {
 const incomplete=observation.coverage.filter(item=>item.status==='incomplete');
 const observedDate=new Date(observation.observedAt);
 return <div className="pb-resource-uses-coverage" aria-label={catalog?'资料目录检查范围':'使用位置检查范围'}>
  <details open={!observation.complete}><summary>{observation.complete?'检查范围与时间':'检查不完整 · 查看原因'}</summary>
  <p className={observation.complete?'pb-resource-uses-caption':'pb-resource-uses-warning'}>
   {observation.complete?'本次检查范围完整。':catalog?'本次目录检查不完整，请先核对以下原因。':'本次检查不完整，不能据此判断是否存在其他当前引用。'}
  </p>
  <p className="pb-resource-uses-caption">{observation.scopeNote}</p>
  {!Number.isNaN(observedDate.getTime())&&<p className="pb-resource-uses-caption">检查时间：<time dateTime={observation.observedAt}>{observedDate.toLocaleString('zh-CN',{hour12:false})}</time> · 资料库修订 {observation.revision}</p>}
  <ul>{observation.coverage.map((item,index)=><li key={item.source+'-'+index}>
   <span>{sources[item.source]??'其他检查来源'}</span>
   <small>{item.status==='checked'?'已检查':item.status==='missing'?'未发现记录':'检查不完整'}</small>
   {item.reason&&<p>{item.reason}</p>}
   {item.status==='incomplete'&&!item.reason&&<p>此来源未完成检查，未提供具体原因。</p>}
  </li>)}</ul>
  {!observation.complete&&!incomplete.length&&<p className="pb-resource-uses-warning">本次观察尚未覆盖全部当前来源，请刷新后核对检查范围。</p>}
  </details>
 </div>;
}

export function ResourceUsesPanel({api,epoch=0,lifecycleSession,onApplied}:{api:ResourceReferenceApi;epoch?:number;lifecycleSession?:ResourceLifecycleSession;onApplied?:()=>void|Promise<void>}) {
 const lifecycle=useSyncExternalStore(lifecycleSession?.subscribe??noSubscribe,lifecycleSession?.getSnapshot??noLifecycle,lifecycleSession?.getSnapshot??noLifecycle);
 const[area,setArea]=useState<'current'|'trash'>('current');
 const lifecycleBusy=Boolean(lifecycleSession?.leaving||lifecycle&&['previewing','preparing','submitting','uncertain'].includes(lifecycle.phase));
 const [expanded,setExpanded]=useState(false);
 const [catalog,setCatalog]=useState<ReadyCatalog|null>(null);
 const [selected,setSelected]=useState('');
 const [inspection,setInspection]=useState<ReadyUses|null>(null);
 const [catalogBusy,setCatalogBusy]=useState(false);
 const [inspectBusy,setInspectBusy]=useState(false);
 const [error,setError]=useState('');
 const request=useRef(0),mounted=useRef(true),open=useRef(false),selection=useRef('');

 function clearObservation() {
  request.current++;
  selection.current='';
  setSelected('');setCatalog(null);setInspection(null);setError('');
  setCatalogBusy(false);setInspectBusy(false);
 }
 function current(ticket:number) {return mounted.current&&open.current&&request.current===ticket;}
 function toggle(next:boolean) {
  if(next===open.current)return;
  open.current=next;setExpanded(next);
  if(next)void readCatalog();else clearObservation();
 }
 async function readCatalog() {
  clearObservation();
  const ticket=request.current;
  setCatalogBusy(true);
  try {
   const result=await withLocalReadDeadline(()=>api.listReferenceResources());
   if(!current(ticket))return;
   if(result.status==='ready')setCatalog(result);
   else setError(result.message||'无法读取资料目录，请刷新重试。');
  } catch(error) {
   if(current(ticket))setError(error instanceof LocalReadTimeout?'资料目录读取超时，请刷新重试；本次没有回收或还原资料。':'无法读取资料目录，请刷新重试。');
  } finally {
   if(current(ticket))setCatalogBusy(false);
  }
 }
 async function inspect() {
  const resourceId=selection.current;
  if(!resourceId||!catalog||catalogBusy||inspectBusy||!open.current)return;
  const ticket=++request.current;
  setInspection(null);setError('');setInspectBusy(true);
  try {
   const result=await withLocalReadDeadline(()=>api.inspectResourceUses({resourceId}));
   if(!current(ticket)||selection.current!==resourceId)return;
   if(result.status==='error')setError(result.message||'无法检查使用位置，请重试。');
   else if(result.resource.id!==resourceId)setError('检查结果与所选资料不一致，请刷新资料目录后重试。');
   else setInspection(result);
  } catch(error) {
   if(current(ticket))setError(error instanceof LocalReadTimeout?'使用位置读取超时，检查尚未完成，请重试；不能据此判断资料没有引用。':'检查使用位置失败，请重试。');
  } finally {
   if(current(ticket))setInspectBusy(false);
  }
 }
 useEffect(()=>{
  mounted.current=true;
  lifecycleSession?.invalidate();
  clearObservation();
  if(open.current)void readCatalog();
  return ()=>{mounted.current=false;request.current++;};
 },[api,epoch]);

 const selectedResource=catalog?.resources.find(resource=>resource.id===selected);
 const resources=catalog?.resources.filter(resource=>!lifecycleSession||(area==='trash'?resource.lifecycle==='deleted':resource.lifecycle!=='deleted'))??[];
 const lifecycleResource=selectedResource??lifecycle?.preview?.resource??(lifecycle?.result?{id:lifecycle.result.resource.id,type:lifecycle.result.resource.entity_type,title:lifecycle.result.resource.title??'资料',revision:lifecycle.result.resource.revision,lifecycle:lifecycle.result.resource.lifecycle}:null);
 return <details className="pb-resource-uses" data-testid="resource-uses-panel" open={expanded} onToggle={event=>toggle(event.currentTarget.open)}>
  <summary onClick={event=>{event.preventDefault();toggle(!open.current);}}>资料使用位置</summary>
  {expanded&&<div className="pb-resource-uses-body">
   <p className="pb-resource-uses-caption">查看资料目前用于哪些成果、视图与工作记录。关闭视图只关闭展示，删除资料是单独的操作。</p>
   <p className="pb-resource-uses-scope">未扫描全部历史提交；本次检查不代表删除授权，不能据此删除原件或清理文件。</p>
   {lifecycleSession&&<div className="pb-resource-uses-controls" role="group" aria-label="资料区域">{(['current','trash']as const).map(value=><button key={value} type="button" aria-pressed={area===value} disabled={lifecycleBusy||catalogBusy} onClick={()=>{if(catalogBusy||!lifecycleSession.reset())return;setArea(value);selection.current='';setSelected('');setInspection(null);setInspectBusy(false);request.current++;}}>{value==='trash'?'回收区':'资料目录'}</button>)}</div>}
   <div className="pb-resource-uses-controls">
    <label>选择资料<select aria-label="选择资料" value={selected} disabled={catalogBusy||!resources.length||lifecycleBusy} onChange={event=>{
     if(lifecycleSession&&!lifecycleSession.reset())return;
     request.current++;selection.current=event.target.value;setSelected(event.target.value);
     setInspection(null);setInspectBusy(false);setError('');
    }}>
     <option value="">{catalogBusy?'正在读取资料目录…':'请选择资料'}</option>
     {resources.map(resource=><option key={resource.id} value={resource.id}>{label(resource)}</option>)}
    </select></label>
    <button type="button" className="pb-resource-uses-quiet" disabled={lifecycleBusy} onClick={()=>{if(lifecycleSession&&!lifecycleSession.reset())return;void readCatalog();}}>刷新资料目录</button>
   </div>
   {catalogBusy&&<p role="status" className="pb-resource-uses-caption">正在读取资料目录…</p>}
   {catalog&&!resources.length&&<p className="pb-resource-uses-caption">{catalog.complete?'本次目录中没有可选资料。':'目录检查不完整，暂未列出可选资料。'}</p>}
   {catalog&&!inspection&&<Coverage observation={catalog} catalog/>}
   {lifecycleSession&&lifecycleResource&&<ResourceLifecycleControls resource={lifecycleResource} session={lifecycleSession} onApplied={async()=>{const owner='resource-lifecycle-refresh-'+lifecycleSession.getSnapshot().result?.receipt.commit_id;if(!lifecycleSession.beginLeave(owner))throw Error('Resource refresh must wait for current operation');try{await onApplied?.();if(mounted.current&&open.current)await readCatalog();}finally{lifecycleSession.cancelLeave(owner);}}}/>}
   {selectedResource&&!inspection&&<p className="pb-resource-uses-selected">{label(selectedResource)}</p>}
   <button type="button" className="pb-resource-uses-primary" disabled={!selectedResource||catalogBusy||inspectBusy} onClick={()=>void inspect()}>查看使用位置</button>
   {inspectBusy&&<p role="status" className="pb-resource-uses-caption">正在检查使用位置…</p>}
   {!inspection&&!inspectBusy&&catalog&&catalog.resources.length>0&&<p className="pb-resource-uses-caption">请选择资料后查看；点击“查看使用位置”开始本次检查。</p>}
   {error&&<p className="pb-resource-uses-error" role="alert">{error}</p>}
   {inspection&&<section className="pb-resource-uses-result" aria-label="资料使用位置结果">
    <header><h3>{title(inspection.resource.title,'未命名资料')}</h3><p className="pb-resource-uses-caption">{resourceType(inspection.resource.type)} · {resourceState(inspection.resource.lifecycle)} · 修订 {inspection.resource.revision}</p></header>
    <Coverage observation={inspection}/>
    {!inspection.uses.length&&<p className={inspection.complete?'pb-resource-uses-caption':'pb-resource-uses-warning'}>{inspection.complete?'本次检查未发现当前引用。':'已检查来源中暂未列出使用位置；其他当前引用尚不能排除。'}</p>}
    {categories.map(category=>{
     const items=inspection.uses.filter(item=>item.category===category.value);
     if(!items.length)return null;
     return <section className="pb-resource-uses-group" key={category.value} aria-label={category.title}>
      <h4>{category.title}<small>{items.length} 处</small></h4>
      <ul>{items.map((item,index)=><li key={item.category+'-'+item.ownerId+'-'+item.field+'-'+index}>
       <strong>{title(item.ownerTitle,'未命名使用位置')}</strong>
       <p className="pb-resource-uses-caption">{resourceType(item.ownerType)} · {resourceState(item.ownerState)}</p>
       {item.frozen&&<span className="pb-resource-uses-frozen">冻结来源</span>}
      </li>)}</ul>
     </section>;
    })}
   </section>}
  </div>}
 </details>;
}

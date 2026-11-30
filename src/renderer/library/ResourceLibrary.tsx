import {readingDecisionLabels,type ReadingDecisionRecord,type ReadingDecisionValue} from '../../shared/reading-decision';
import{createPortal}from'react-dom';
import {useEffect,useMemo,useState,useSyncExternalStore,useRef,type KeyboardEvent,type ReactNode} from 'react';
import {ResourceTrash} from '../resources/ResourceTrash';
import type {ResourceReferenceApi,ReferenceResource} from '../../shared/resource-reference-api';
import type {ResourceLibraryApi,ResourceOpenRequest} from '../../shared/resource-library-api';
import type {ReadingCatalogItem} from '../../shared/reading-package-api';
import {ResourceLibrarySession,resourceLibraryTree,LIBRARY_RESOURCE_MIME,type LibraryTree,type LibraryBranch} from './ResourceLibrarySession';
import type {ResourceLifecycleSession} from '../resources/ResourceLifecycleSession';
import {ResourceLifecycleControls} from '../resources/ResourceLifecycleControls';
import {LibraryResourceIcon,libraryRoleNames,libraryItemLabel} from './ResourceLibraryPresentation';
import './resource-library.css';
import type {LibraryBibliography} from '../../shared/resource-library-api';
import {libraryBibliographyLabel} from './library-bibliography';
import {useModalFocus} from '../ui/useModalFocus';

function LibraryBibliographyLine({bibliography}:{bibliography:LibraryBibliography|undefined}){
 const label=libraryBibliographyLabel(bibliography);if(!label)return null;
 return <small className="resource-library-paper-bibliography" aria-label="论文题录概要" title={'用户记录，未自动核验 · '+libraryBibliographyLabel(bibliography,true)}>{label}</small>;
}
function LibraryBibliographyDetails({bibliography}:{bibliography:LibraryBibliography|undefined}){
 if(!bibliography)return null;
 return <div className="resource-library-bibliography-details" aria-label="所选资料题录"><p>{libraryBibliographyLabel(bibliography,true)||'尚未录入作者与年份'}</p>{bibliography.venue&&<p>{bibliography.venue}</p>}{bibliography.doi&&<p>DOI：{bibliography.doi}</p>}{bibliography.citation_key&&<p>引用键：{bibliography.citation_key}</p>}<small>题录来自本地用户记录，未自动核验。</small></div>;
}

export function ResourceLibrary({api,epoch=0,onOpen,onSelectPaper,onCompare,onCopy,lifecycleSession,onChanged,onPrepareDelete,onCleanupBusy,readingDecisions}:{api:ResourceLibraryApi;readingDecisions?:readonly ReadingDecisionRecord[];epoch?:number;onOpen:(r:ResourceOpenRequest)=>Promise<void>;onSelectPaper?:(id:string)=>void;onCompare?:(ids:[string,string])=>Promise<void>;onCopy?:(r:ResourceOpenRequest)=>Promise<void>;lifecycleSession?:ResourceLifecycleSession;onChanged?:()=>Promise<void>;onCleanupBusy?:(busy:boolean,owner:string)=>void;onPrepareDelete?:(resource:ReferenceResource)=>Promise<boolean>}){
 const [session]=useState(()=>new ResourceLibrarySession(api)),state=useSyncExternalStore(session.subscribe,session.get);
 const [collapsed,setCollapsed]=useState<Set<string>>(new Set()),[sections,setSections]=useState<Set<string>>(new Set());
 const [opening,setOpening]=useState<string|null>(null),[error,setError]=useState(''),[activeItem,setActiveItem]=useState<string|null>(null);
 const [manage,setManage]=useState<ReferenceResource|null>(null),[showTrash,setShowTrash]=useState(false),[info,setInfo]=useState(false);

 const manageIdentity=useRef(manage),lifecycleIdentity=useRef(lifecycleSession),alive=useRef(true);
 manageIdentity.current=manage;lifecycleIdentity.current=lifecycleSession;
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const preparationRequest=useRef<{owner:ReferenceResource;session:ResourceLifecycleSession}|null>(null);
 const[preparation,setPreparation]=useState<{owner:ReferenceResource;pending:boolean;message:string}|null>(null);
 const preparing=Boolean(preparation&&preparation.owner===manage&&preparation.pending),preparationMessage=preparation&&preparation.owner===manage?preparation.message:'';
 async function prepareManagedDelete(){
  if(!manage||!lifecycleSession||!onPrepareDelete)return;
  const target=manage,session=lifecycleSession,current=()=>alive.current&&manageIdentity.current===target&&lifecycleIdentity.current===session;
  if(preparationRequest.current){
   if(preparationRequest.current.owner!==target)setPreparation({owner:target,pending:false,message:'相关窗口准备未确认，先前的准备仍在进行；资料保持，请稍后重试。'});
   return;
  }
  const request={owner:target,session};preparationRequest.current=request;
  setPreparation({owner:target,pending:true,message:''});
  try{
   if(!session.prepareLeave())throw Error('Lifecycle request pending');
   const ready=await onPrepareDelete(target);if(!current())return;
   if(!ready||!session.reset())throw Error('Preparation not confirmed');
   await session.preview(target.id,'deleted');
  }catch{
   if(current())setPreparation({owner:target,pending:true,message:'相关窗口准备未确认，资料与草稿保留；请核对保存和使用位置后重试。'});
  }finally{
   if(preparationRequest.current===request)preparationRequest.current=null;
   if(current())setPreparation(previous=>previous?.owner===target?{...previous,pending:false}:previous);
  }
 }
 const manageDialog=useRef<HTMLDivElement>(null),libraryFocus=useRef<HTMLElement>(null);
 const closeManage=()=>{if(lifecycleSession?.reset())setManage(null);};
 useModalFocus(manageDialog,Boolean(manage&&lifecycleSession),closeManage,libraryFocus);
 const [menu,setMenu]=useState<string|null>(null),menuRef=useRef<HTMLDivElement>(null),menuOpener=useRef<HTMLElement|null>(null);
 const [selected,setSelected]=useState<string[]>([]),[groupBusy,setGroupBusy]=useState(false),[groupUncertain,setGroupUncertain]=useState(false);
 const groupRequest=useRef<Parameters<ResourceLibraryApi['createLibraryComparison']>[0]|null>(null);
 useEffect(()=>{void session.refresh();},[session,epoch]);
 useEffect(()=>{if(menu)menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus();},[menu]);
 useEffect(()=>{if(!menu)return;const close=(e:PointerEvent)=>{if(!(e.target as Element).closest?.('.resource-library-actions'))setMenu(null);};document.addEventListener('pointerdown',close);return()=>document.removeEventListener('pointerdown',close);},[menu]);
 const [decisionFilter,setDecisionFilter]=useState<'all'|ReadingDecisionValue>('all');
 const byPaper=useMemo(()=>{
  const decisions=new Map((readingDecisions??[]).map(item=>[item.paperVersionId+':'+item.assetSha256,item.value]));
  const result=new Map<string,ReadingDecisionValue>();
  for(const resource of state.snapshot?.resources??[]){
   if(resource.entity_type!=='paper_version'||!resource.asset_sha256)continue;
   const value=decisions.get(resource.entity_id+':'+resource.asset_sha256);
   if(value)result.set(resource.entity_id,value);
  }
  return result;
 },[state.snapshot,readingDecisions]);
 const allTrees=useMemo(()=>state.snapshot?resourceLibraryTree(state.snapshot):[],[state.snapshot]);
 const searchTrees=useMemo(()=>state.snapshot&&state.query?resourceLibraryTree(state.snapshot,state.query):allTrees,[state.snapshot,state.query,allTrees]);
 const trees=decisionFilter==='all'?searchTrees:searchTrees.flatMap(tree=>{
  const branches=tree.branches.filter(branch=>branch.paperVersionId&&byPaper.get(branch.paperVersionId)===decisionFilter);
  return branches.length?[{...tree,branches,count:branches.reduce((total,branch)=>total+branch.items.length,0)}]:[];
 });
 const selectedContext=useMemo(()=>{
  if(!activeItem)return;
  for(const tree of allTrees){
   if(!activeItem.startsWith(tree.key+':'))continue;
   for(const branch of tree.branches){
    const item=branch.items.find(item=>tree.key+':'+item.key===activeItem);
    if(item)return {tree,branch,item};
   }
  }
 },[allTrees,activeItem]);
 const selectedResource=selectedContext?session.resource(selectedContext.item):null;
 const paperBibliography=(id:string|undefined)=>{
  const resource=session.resourceById(id);
  return resource?.entity_type==='paper_version'?resource.bibliography:undefined;
 };
 const toggle=(key:string)=>setCollapsed(old=>{const next=new Set(old);if(next.has(key))next.delete(key);else next.add(key);return next;});
 const selectManage=(value:ReferenceResource,preview=false)=>{if(lifecycleSession&&!lifecycleSession.reset())return;setManage(value);if(preview&&lifecycleSession)void lifecycleSession.preview(value.id,'deleted');};
 function closeMenu(restore=false){setMenu(null);if(restore)menuOpener.current?.focus();}
 function openMenu(key:string,opener:HTMLElement){menuOpener.current=opener;setMenu(old=>old===key?null:key);}
 function menuKeys(e:KeyboardEvent<HTMLDivElement>){
  if(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return;
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeMenu(true);return;}
  if(e.key==='Tab'){closeMenu();return;}
  if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
  e.preventDefault();e.stopPropagation();const buttons=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])')),at=buttons.indexOf(document.activeElement as HTMLButtonElement);
  buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(at+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();
 }
 function actions(key:string,label:string,children:ReactNode){return <div className="resource-library-actions"><button type="button" className="resource-library-more-button" aria-label={label+'操作'} title="操作（也可右键或 Shift+F10）" aria-haspopup="menu" aria-expanded={menu===key} onClick={e=>openMenu(key,e.currentTarget)}><span aria-hidden="true">⋯</span></button>{menu===key&&<div ref={menuRef} className="resource-library-menu" role="menu" aria-label={label+'操作'} data-native-overlay="true" onKeyDown={menuKeys}>{children}</div>}</div>;}
 async function copyItem(item:ReadingCatalogItem,packageId?:string){if(opening||!onCopy)return;setOpening(item.key);setError('');try{await onCopy(session.request(item,packageId));await session.refresh();}catch{setError('副本尚未确认，请保留窗口并查看笔记副本回执；不要重复创建新请求。');}finally{setOpening(null);}}
 async function compare(){
  if(groupBusy||(!groupRequest.current&&selected.length!==2)||!state.snapshot)return;setGroupBusy(true);setError('');const ids=(groupRequest.current?.paperVersionIds??selected) as [string,string];
  if(!groupRequest.current)groupRequest.current={title:'比较 · '+ids.map(id=>state.snapshot!.resources.find(r=>r.entity_id===id)?.title??'论文').join(' / ').slice(0,280),paperVersionIds:ids,expectedRevision:state.snapshot.revision,requestId:'library_compare_'+crypto.randomUUID().replaceAll('-','')};
  try{const r=await api.createLibraryComparison(groupRequest.current);if(!('packageId'in r)){if(r.status==='conflict'||r.status==='read_only'){groupRequest.current=null;setGroupUncertain(false);}else setGroupUncertain(true);setError(r.message);return;}groupRequest.current=null;setGroupUncertain(false);await session.refresh();setSelected([]);setError('比较组已保留，两篇原件共享，尚未生成比较结论。');try{await onCompare?.(ids);}catch{setError('比较组已保留；对照视图未打开，请从组内分别打开原文。');}}catch{setGroupUncertain(true);setError('比较组登记回执尚未确认，请用原请求重试核对。');}finally{setGroupBusy(false);}
 }
 async function exportAttachment(resource:NonNullable<ReturnType<ResourceLibrarySession['resource']>>){if(opening)return;setOpening(resource.entity_id);setError('');try{const r=await api.exportLibraryAttachment({resourceId:resource.entity_id,expectedRevision:resource.revision});setError(r.status==='exported'?'已导出附件「'+r.filename+'」，原资料仍在库中。':r.status==='cancelled'?'已取消导出，原资料保持。':r.message);}catch{setError('附件导出尚未确认，原资料保留。');}finally{setOpening(null);}}
 async function open(item:ReadingCatalogItem,packageId?:string,intent:'open'|'new_view'='open'){if(opening)return;setOpening(item.key);setError('');try{await onOpen({...session.request(item,packageId),intent});}catch{setError('这份资料尚未打开，原成果保留。请刷新后重试。');}finally{setOpening(null);}}
 function itemRow(item:ReadingCatalogItem,tree:LibraryTree,branch:LibraryBranch){
  const r=session.resource(item),available=item.state==='available'&&Boolean(r),canOpen=available&&r?.entity_type!=='asset',key=tree.key+':'+item.key,label=libraryItemLabel(item,branch.items,branch.title);
  const choose=()=>{setActiveItem(key);setInfo(false);if(item.paper_version_ids.length===1)onSelectPaper?.(item.paper_version_ids[0]);};
  const recycle=()=>{if(r)selectManage({id:r.entity_id,type:r.entity_type,title:r.title,revision:r.revision,lifecycle:'active'},true);};
  return <li key={item.key} className="resource-library-resource"><div className="resource-library-row"><button type="button" className="resource-library-item" aria-pressed={activeItem===key} draggable={canOpen} onClick={choose} onDoubleClick={()=>{if(canOpen)void open(item,tree.packageId);}} onKeyDown={e=>{
   if(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return;
   if(e.key==='Enter'&&canOpen){e.preventDefault();void open(item,tree.packageId);}
   if(e.key==='Delete'&&available&&lifecycleSession){e.preventDefault();e.stopPropagation();choose();recycle();}
   if(e.key==='ContextMenu'||(e.key==='F10'&&e.shiftKey)){e.preventDefault();e.stopPropagation();choose();openMenu(key,e.currentTarget);}
  }} onContextMenu={e=>{e.preventDefault();e.stopPropagation();choose();openMenu(key,e.currentTarget);}} onDragStart={e=>{if(!canOpen)return;e.dataTransfer.setData(LIBRARY_RESOURCE_MIME,JSON.stringify(session.request(item,tree.packageId)));e.dataTransfer.effectAllowed='copy';}} title={item.title+' · '+(item.reason??(canOpen?'双击或 Enter 打开；拖入画布再开独立视图':'选择后查看操作'))}><LibraryResourceIcon role={item.role} note={r?.entity_type==='note'}/><span>{label}</span>{!available&&<span className="resource-library-state" aria-hidden="true">!</span>}</button>{actions(key,label,<>
   {canOpen&&<><button type="button" role="menuitem" disabled={opening!==null} onClick={()=>{closeMenu();void open(item,tree.packageId);}}>打开或定位</button><button type="button" role="menuitem" disabled={opening!==null} onClick={()=>{closeMenu();void open(item,tree.packageId,'new_view');}}>再开一个独立视图</button></>}
   {available&&r?.entity_type==='asset'&&<button type="button" role="menuitem" disabled={opening!==null} onClick={()=>{closeMenu();void exportAttachment(r);}}>导出附件</button>}
   {available&&(r?.entity_type==='note'||r?.entity_type==='paper_artifact')&&onCopy&&<button type="button" role="menuitem" disabled={opening!==null} onClick={()=>{closeMenu();void copyItem(item,tree.packageId);}}>复制已提交正文为独立笔记</button>}
   <button type="button" role="menuitem" onClick={()=>{closeMenu();choose();setInfo(true);}}>资料详情</button>
   {available&&lifecycleSession&&<button type="button" role="menuitem" onClick={()=>{closeMenu(true);choose();recycle();}}>移入回收站</button>}
   <small>独立视图共享正文；复制另建正文。回收前检查使用位置。</small>
  </>)}</div>{!available&&<small className="resource-library-missing">{item.reason??'来源暂不可用，原记录保留'}</small>}{!tree.packageId&&r?.external_unreviewed&&<small className="resource-library-unverified">外部成果 · 未核验</small>}</li>;
 }
 function branchItems(branch:LibraryBranch,tree:LibraryTree){
  const notes=branch.items.filter(i=>i.role==='attachment'&&session.resource(i)?.entity_type==='note'),attachments=branch.items.filter(i=>i.role==='attachment'&&!notes.includes(i)),main=branch.items.filter(i=>i.role!=='attachment');
  const extra=(items:ReadingCatalogItem[],kind:string,title:string)=>{if(!items.length)return null;const key=tree.key+':'+branch.key+':'+kind;return <details className="resource-library-appendix" open={Boolean(state.query)||sections.has(key)} onToggle={e=>{if(state.query)return;const expanded=e.currentTarget.open;setSections(old=>{if(old.has(key)===expanded)return old;const next=new Set(old);if(expanded)next.add(key);else next.delete(key);return next;});}}><summary>{title}（{items.length}）</summary><ul>{items.map(item=>itemRow(item,tree,branch))}</ul></details>;};
  return <><ul>{main.map(item=>itemRow(item,tree,branch))}</ul>{extra(notes,'notes','笔记')}{extra(attachments,'attachments','附件与来源')}</>;
 }
 return <section ref={libraryFocus} tabIndex={-1} className="resource-library" aria-label="资料库"><div className="resource-library-heading"><strong>资料库</strong><div>{lifecycleSession&&<button type="button" onClick={()=>{if(!lifecycleSession.reset())return;setShowTrash(v=>!v);setManage(null);closeMenu();}}>{showTrash?'返回资料库':'回收站'}</button>}<button type="button" onClick={()=>void session.refresh()} disabled={state.status==='loading'}>刷新</button></div></div>
  {showTrash&&lifecycleSession?<ResourceTrash onCleanupBusy={onCleanupBusy} api={api as unknown as ResourceReferenceApi} session={lifecycleSession} onChanged={async()=>{await session.refresh();await onChanged?.();}}/>:<>
   <label className="resource-library-search"><span>查找名称、作者、年份或 DOI</span><input type="search" value={state.query} onChange={e=>{session.search(e.target.value);closeMenu();}} placeholder="标题 / 作者 / 年份 / DOI / 引用键"/></label>
   {(byPaper.size>0||decisionFilter!=='all')&&<label className="resource-library-reading-filter">阅读安排<select aria-label="按阅读安排筛选" value={decisionFilter} onChange={event=>{setDecisionFilter(event.currentTarget.value as 'all'|ReadingDecisionValue);setActiveItem(null);setInfo(false);closeMenu();}}><option value="all">全部资料</option>{Object.entries(readingDecisionLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>}
   <p className="resource-library-hint">双击或 Enter 打开 · 拖入画布再开视图 · 右键查看操作</p>
   {selectedResource&&lifecycleSession&&<div className="resource-library-selected-actions"><button type="button" aria-label="移入回收站（所选资料）" title="先检查使用位置并预览影响，确认后才回收；原件与历史保留" onClick={()=>selectManage({id:selectedResource.entity_id,type:selectedResource.entity_type,title:selectedResource.title,revision:selectedResource.revision,lifecycle:'active'},true)}>移入回收站…</button><small>先预览影响，确认后回收；可还原。</small></div>}
   {selectedContext&&<div className="resource-library-selection" aria-label="所选资料归属"><small>{selectedContext.tree.title} › {selectedContext.branch.title}</small><strong>{libraryRoleNames[selectedContext.item.role]} · {selectedContext.item.title}</strong>{info&&<><p>{session.resource(selectedContext.item)?.external_unreviewed?'外部成果 · 未核验':'本地资料'} · 版本 {session.resource(selectedContext.item)?.revision??'未知'}</p><LibraryBibliographyDetails bibliography={paperBibliography(selectedContext.branch.paperVersionId)}/>{selectedContext.item.reason&&<p>{selectedContext.item.reason}</p>}<p>再开视图共享正文；移除资料需先核对使用位置。</p></>}</div>}
   <details className="resource-library-comparison"><summary>论文对照{selected.length>0?' · 已选 '+selected.length+'/2':''}</summary><p>勾选论文标题旁的方框，再建立比较组。原件保持共享。</p><button type="button" disabled={groupBusy||(!groupUncertain&&selected.length!==2)} onClick={()=>void compare()}>{groupUncertain?'用原请求核对比较组':'用所选两篇建立比较组'}</button></details>
   {state.message&&<p role="status">{state.message}</p>}{error&&<p role="alert">{error}</p>}
   {state.status==='loading'&&!state.snapshot&&<p role="status">正在读取本地资料…</p>}
   {state.status==='ready'&&trees.length===0&&<p>{decisionFilter!=='all'?'当前阅读安排下没有匹配的资料。可切换为全部资料。':state.query?'没有匹配的名称或已录入题录。可使用工具栏的本地检索查正文。':'还没有资料。导入原文或论文成果包后会出现在这里。'}</p>}
   {trees.map(tree=>{const expanded=!collapsed.has(tree.key)||Boolean(state.query),unreviewed=tree.packageId&&tree.branches.some(b=>b.items.some(i=>session.resource(i)?.external_unreviewed));return <div key={tree.key} className="resource-library-package" role="group" aria-label={tree.title}><div className="resource-library-package-heading"><button type="button" className="resource-library-package-title" title={tree.title} aria-expanded={expanded} onClick={()=>toggle(tree.key)}><span className="resource-library-chevron" aria-hidden="true">{expanded?'⌄':'›'}</span><span>{tree.title}</span><small>{tree.count}</small></button>{tree.packageId&&lifecycleSession&&actions('package:'+tree.key,tree.title+'包',<button type="button" role="menuitem" onClick={()=>{closeMenu(true);const p=state.snapshot!.packages.find(p=>p.id===tree.packageId)!;selectManage({id:p.id,type:'reading_package',title:p.title,revision:p.revision,lifecycle:p.lifecycle},true);}}>移除整个包…</button>)}</div>{unreviewed&&<small className="resource-library-package-status">外部成果 · 未核验</small>}{expanded&&tree.branches.map(branch=>{const branchKey=tree.key+':paper:'+branch.key,branchOpen=!collapsed.has(branchKey)||Boolean(state.query);return <div key={branch.key} className="resource-library-paper"><div className="resource-library-paper-heading"><button type="button" className="resource-library-paper-title" aria-expanded={branchOpen} title={branch.title} onClick={()=>toggle(branchKey)}><span aria-hidden="true">{branchOpen?'⌄':'›'}</span><span>{branch.title}</span></button>{branch.paperVersionId&&<input type="checkbox" title={'加入论文对照：'+branch.title} aria-label={'比较选择 '+branch.title} checked={selected.includes(branch.paperVersionId)} disabled={groupBusy||groupUncertain||(!selected.includes(branch.paperVersionId)&&selected.length>=2)} onChange={e=>{const id=branch.paperVersionId!;setSelected(old=>e.target.checked?[...old.filter(x=>x!==id),id]:old.filter(x=>x!==id));}}/>}</div>{branch.paperVersionId&&byPaper.has(branch.paperVersionId)&&<small className="resource-library-reading-tag">{readingDecisionLabels[byPaper.get(branch.paperVersionId)!]}</small>}{branchOpen&&<LibraryBibliographyLine bibliography={paperBibliography(branch.paperVersionId)}/>}{branchOpen&&branchItems(branch,tree)}</div>;})}</div>;})}
   {Boolean(state.snapshot?.unavailable.length)&&<details><summary>暂不可解释的记录（{state.snapshot!.unavailable.length}）</summary><p>原数据保留，请使用兼容的软件核对，不会当空目录重建。</p></details>}
  </>}
  {manage&&lifecycleSession&&createPortal(<div className="resource-library-modal-layer">
   <div ref={manageDialog} role="dialog" aria-modal="true" aria-label="删除与还原资料" tabIndex={-1} data-native-overlay="true" className="resource-library-manage">
    <strong>{manage.title}</strong>
    <button type="button" onClick={closeManage}>关闭管理</button>
    {onPrepareDelete&&manage.lifecycle!=='deleted'&&!lifecycleSession.canPrepareCurrent()&&<button type="button" disabled={preparing} onClick={()=>void prepareManagedDelete()}>保存并关闭相关窗口后重试</button>}
    {preparing&&<p role="status">正在准备这份资料的相关窗口；资料尚未回收。</p>}
    {preparationMessage&&<p role="alert">{preparationMessage}</p>}
    <ResourceLifecycleControls resource={manage} session={lifecycleSession} onApplied={async()=>{const target=manage,originSession=lifecycleSession;await session.refresh();await onChanged?.();if(alive.current&&manageIdentity.current===target&&lifecycleIdentity.current===originSession)setManage(null);}}/>
   </div>
  </div>,document.body)}
 </section>;
}

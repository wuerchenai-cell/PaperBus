import{useReadingAction}from'../reading/useReadingAction';
import{PaperDisplayContext}from'../reading/PaperDisplayContext';import{packageSourceLabel}from'./package-source-label';
import {useContext,useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {ReactFlow,ReactFlowProvider,Background,Controls,Position,MarkerType} from '@xyflow/react';
import type {PackagePaperMapRecord} from '../../shared/package-map-api';
import type {Viewport} from '../../shared/workspace';
import type {SourceLocation} from '../../shared/reading-package-api';
import {fitPackageMap,packageMapBounds,packageMapViewportSize} from './package-map-viewport';
import './ai-map-reader.css';
import{PackageMapReadingSchema,type PackageMapReading}from'../../shared/package-map-reading';import{packageMapProjection}from'./package-map-projection';
import {PackageMapRelations} from './PackageMapRelations';
export type OpenPackageMapSource=(source:SourceLocation)=>void|string|boolean|Promise<void|string|boolean>;
type Props={readingState?:unknown;onReadingState?:(state:PackageMapReading)=>boolean;toolbar?:ReactNode;showTitle?:boolean;map:PackagePaperMapRecord;viewport:Viewport;viewportInitialized?:boolean;onViewport:(value:Viewport)=>boolean;onOpenSource?:OpenPackageMapSource};
/** An exchanged graph is read-only, with each view's own durable viewport. */
export function PackageMapReader(props:Props){return <ReactFlowProvider key={JSON.stringify([props.map.id,props.map.revision,props.map.paper_version_id,props.map.asset_sha256,props.map.paper_bindings])}><PackageMapSurface {...props}/></ReactFlowProvider>;}
function saved(callback:()=>boolean){try{return callback();}catch{return false;}}
function PackageMapSurface({readingState,onReadingState,toolbar,showTitle=true,map,viewport,viewportInitialized=true,onViewport,onOpenSource}:Props){
 const displays=useContext(PaperDisplayContext);const citationLabel=(s:SourceLocation)=>packageSourceLabel(s,map,displays);
 const region=useRef<HTMLDivElement>(null),didInitialize=useRef(viewportInitialized),save=useRef(onViewport),gesture=useRef(false),lastViewport=useRef(viewport);
 save.current=onViewport;
 const parsed=PackageMapReadingSchema.safeParse(readingState),initial=parsed.success&&parsed.data.map_id===map.id?parsed.data:null;
 const preserveUnknown=readingState!=null&&!initial;
 const [navigation,setNavigation]=useState<PackageMapReading>(()=>initial??{version:1,map_id:map.id,selected_node_id:null,presentation:'relations',layout:'original'}),navigationRef=useRef(navigation);navigationRef.current=navigation;
 const [message,setMessage]=useState('');
 const sourceAction=useReadingAction(JSON.stringify([map.id,map.revision,map.paper_version_id,map.asset_sha256,map.paper_bindings]));
 const sourceMessage=sourceAction.busy?'正在打开原文来源…':sourceAction.message;
 const sourceHandler=onOpenSource;
 const openSource=sourceHandler?(source:SourceLocation)=>{const label=citationLabel(source);return sourceAction.run(()=>sourceHandler(source),{failure:'原文来源尚未打开：'+label+'。当前导图与原文位置保留，可以重试或从资料库核对。',success:result=>typeof result==='string'?result:'已请求打开来源：'+label+'。请在原文核对。'});}:undefined;
 const trailIdentity=map.id+':'+map.revision;
 const [trail,setTrail]=useState<{identity:string;ids:string[]}>({identity:trailIdentity,ids:[]});
 const nodeIds=useMemo(()=>new Set(map.graph.nodes.map(node=>node.id)),[map.graph]);
 const priorConcepts=trail.identity===trailIdentity?trail.ids.filter(id=>nodeIds.has(id)):[];
 const updateNavigation=(patch:Partial<PackageMapReading>)=>{const next=PackageMapReadingSchema.parse({...navigationRef.current,...patch});navigationRef.current=next;setNavigation(next);if(preserveUnknown)return;if(onReadingState&&!saved(()=>onReadingState(next)))setMessage('导图阅读位置尚未保存；当前选择保留，请重试工作区保存。');else setMessage('');};
 const selectedId=navigation.selected_node_id,presentation=navigation.presentation,layout=navigation.layout;
 const setSelectedId=(id:string|null)=>{
  const current=selectedNode?.id;
  if(id&&id!==current&&current)setTrail({identity:trailIdentity,ids:[...priorConcepts,current].slice(-64)});
  updateNavigation({selected_node_id:id});
 };
 const back=()=>{
  const previous=priorConcepts.at(-1);if(!previous)return;
  setTrail({identity:trailIdentity,ids:priorConcepts.slice(0,-1)});
  updateNavigation({selected_node_id:previous});
 };
 const setPresentation=(value:'relations'|'overview')=>updateNavigation({presentation:value});
 const projected=useMemo(()=>{try{return{graph:packageMapProjection(map.graph,layout),error:''};}catch{return{graph:map.graph,error:'关系排布暂不可用，保留原始排布。'};}},[map.graph,layout]);
 const displayGraph=projected.graph;
 const shownViewport=layout==='relations'?(navigation.relation_viewport??{x:0,y:0,zoom:1}):viewport;
 const owner=useMemo(()=>({}),[presentation,layout]);
 const visibleOwner=useRef<object|null>(owner);
 const [localViewport,setLocalViewport]=useState(shownViewport);
 useLayoutEffect(()=>{
  visibleOwner.current=owner;
  gesture.current=false;
  return()=>{visibleOwner.current=null;};
 },[owner]);
 const selectedNode=map.graph.nodes.find(node=>node.id===selectedId)??(presentation==='relations'?map.graph.nodes[0]:undefined);
 useLayoutEffect(()=>{lastViewport.current=shownViewport;if(!gesture.current)setLocalViewport(shownViewport);},[shownViewport.x,shownViewport.y,shownViewport.zoom,owner]);
 const geometry=useMemo(()=>{try{return{bounds:packageMapBounds(displayGraph),error:''};}catch{return{bounds:null,error:'导图无法显示：节点坐标或尺寸无效。原记录已保留，请重新导入或核对成果包。'};}},[displayGraph]);
 const persist=useCallback((value:Viewport)=>{
  if(visibleOwner.current!==owner)return;
  lastViewport.current=value;
  setLocalViewport(value);
  if(preserveUnknown)return;
  if(layout==='relations'){
   const next={...navigationRef.current,relation_viewport:value};
   navigationRef.current=next;
   setNavigation(next);
   setMessage(onReadingState&&!saved(()=>onReadingState(next))?'关系视野尚未保存，请重试工作区保存。':'');
   return;
  }
  setMessage(saved(()=>save.current(value))?'':'当前视野尚未保存；请稍后重试定位或移动。');
 },[owner,layout,onReadingState,preserveUnknown]);
 const locate=useCallback(()=>{if(visibleOwner.current!==owner)return false;const size=packageMapViewportSize(region.current);if(!size)return false;const fitted=fitPackageMap(displayGraph,size);if(!fitted)return false;didInitialize.current=true;persist(fitted);return true;},[displayGraph,owner,persist]);
 const focusSelected=()=>{const size=packageMapViewportSize(region.current);if(!size||!selectedNode)return;const fitted=fitPackageMap({...displayGraph,nodes:[displayGraph.nodes.find(n=>n.id===selectedNode.id)!]},size);if(fitted){didInitialize.current=true;persist(fitted);}};
 const resetScale=()=>{const size=packageMapViewportSize(region.current),bounds=(selectedNode?displayGraph.nodes.find(n=>n.id===selectedNode.id):null)??geometry.bounds;if(!size||!bounds)return;didInitialize.current=true;persist({x:size.width/2-(bounds.x+bounds.width/2),y:size.height/2-(bounds.y+bounds.height/2),zoom:1});};
 useEffect(()=>{
  if(layout==='original'&&viewportInitialized||layout==='relations'&&navigation.relation_viewport)didInitialize.current=true;
  if(presentation!=='overview'||didInitialize.current||!geometry.bounds)return;
  const target=region.current;if(!target)return;
  const initialize=()=>{if(!didInitialize.current)locate();};initialize();
  const observer=new ResizeObserver(initialize);observer.observe(target);return()=>observer.disconnect();
 },[presentation,layout,viewportInitialized,geometry.bounds,locate]);
 const nodes=useMemo(()=>displayGraph.nodes.map(n=>({id:n.id,type:'default',position:{x:n.x,y:n.y},sourcePosition:Position.Right,targetPosition:Position.Left,draggable:false,selected:n.id===selectedId,width:n.width,height:n.height,measured:{width:n.width,height:n.height},style:{width:n.width,height:n.height},data:{label:<article className="pb-ai-map-card pb-package-map-node"><strong title={n.label}>{n.label}</strong><span>{n.sources.length} 处来源 · 选择查看</span></article>}})),[displayGraph,selectedId]);
 const edges=useMemo(()=>map.graph.edges.map(e=>({id:e.id,source:e.source,target:e.target,label:e.kind==='supports'?'支持':e.kind==='contradicts'?'矛盾':'关联',markerEnd:e.kind==='supports'?{type:MarkerType.ArrowClosed}:undefined,animated:false,style:{stroke:e.kind==='contradicts'?'#b45e5e':e.kind==='supports'?'#57927c':'#7890b5'}})),[map.graph]);
 return <section className="pb-ai-map-reader pb-package-map-reader" aria-label="成果包概念图"><header>{toolbar}{showTitle&&<strong>{map.title}</strong>}<span>外部成果 · 未核验</span><div className="pb-map-presentation" role="group" aria-label="概念图阅读方式"><button type="button" aria-pressed={presentation==='relations'} onClick={()=>setPresentation('relations')}>关系阅读</button><button type="button" aria-pressed={presentation==='overview'} onClick={()=>setPresentation('overview')}>总览图</button></div><div className="pb-package-map-actions"><button type="button" aria-label="返回上一个概念" disabled={!priorConcepts.length} onClick={back} title="返回上一个概念，沿本窗口刚才的追读顺序">←</button>{presentation==='overview'&&<><button type="button" onClick={()=>{const next=layout==='original'?'relations':'original';updateNavigation({layout:next});didInitialize.current=next==='original'?viewportInitialized:false;}} aria-pressed={layout==='relations'}>关系排布</button><button type="button" disabled={!geometry.bounds} onClick={locate}>定位全部</button><button type="button" disabled={!geometry.bounds} onClick={resetScale} title="以原始字号居中阅读所选节点或整图中心">100%</button><button type="button" disabled={!selectedNode||!geometry.bounds} onClick={focusSelected}>聚焦所选</button></>}<select aria-label="节点导航" disabled={!geometry.bounds} value={selectedNode?.id??''} onChange={event=>setSelectedId(event.target.value||null)}><option value="">选择节点查看来源</option>{map.graph.nodes.map((node,index)=><option key={node.id} value={node.id}>{index+1}. {node.label}</option>)}</select></div><small>{map.graph.nodes.length} 个节点 · {map.graph.edges.length} 条关系 · 来源按原粒度保留</small></header>
 {geometry.error?<p role="alert" className="pb-package-map-empty">{geometry.error}</p>:!geometry.bounds?<p role="status" className="pb-package-map-empty">此导图没有节点。原记录已保留，可核对成果包后重新导入。</p>:presentation==='relations'&&selectedNode?<PackageMapRelations map={map} selectedId={selectedNode.id} onSelect={setSelectedId} onOpenSource={openSource} sourceBusy={sourceAction.busy}/>:<div ref={region} className="pb-ai-map-flow"><ReactFlow nodes={nodes} edges={edges} viewport={localViewport} onViewportChange={value=>{if(visibleOwner.current===owner)setLocalViewport(value);}} onNodeClick={(_,node)=>{if(visibleOwner.current===owner)setSelectedId(node.id);}} onMoveStart={event=>{if(event&&visibleOwner.current===owner){gesture.current=true;didInitialize.current=true;}}} onMoveEnd={(_,value)=>{if(visibleOwner.current!==owner)return;gesture.current=false;const old=lastViewport.current;if(value.x!==old.x||value.y!==old.y||value.zoom!==old.zoom)persist(value);}} nodesConnectable={false} nodesDraggable={false} edgesReconnectable={false} deleteKeyCode={null} minZoom={.001} maxZoom={3} preventScrolling ariaLabelConfig={{'controls.zoomIn.ariaLabel':'放大导图','controls.zoomOut.ariaLabel':'缩小导图'}}><Background/><Controls showInteractive={false} showFitView={false}/></ReactFlow></div>}
 {selectedNode&&geometry.bounds&&<section className="pb-package-map-details nodrag nowheel nopan" aria-label="所选节点详情"><div className="pb-package-map-details-title"><strong>{selectedNode.label}</strong>{presentation==='overview'&&<><button type="button" onClick={()=>setPresentation('relations')}>读相连关系</button><button type="button" aria-label="关闭节点详情" onClick={()=>setSelectedId(null)}>关闭</button></>}</div><div className="pb-package-map-sources">{selectedNode.sources.length?<ul>{selectedNode.sources.map((source,index)=><li key={index}>{onOpenSource?<button type="button" disabled={sourceAction.busy} onClick={()=>openSource?.(source)} aria-label={'打开来源：'+citationLabel(source)}>{citationLabel(source)} ↗</button>:<span>{citationLabel(source)}</span>}{source.excerpt&&<blockquote>{source.excerpt}</blockquote>}</li>)}</ul>:<p>此节点未提供单独来源；请对照整图来源核查。</p>}{!onOpenSource&&selectedNode.sources.length>0&&<p className="pb-package-map-source-hint">此处尚未接入来源跳转，请按上述页码、章节或行号对照原文。</p>}</div></section>}
 {sourceMessage&&<p role="status" className="pb-package-map-message">{sourceMessage}</p>}
 {preserveUnknown&&<p role="status" className="pb-package-map-message">当前阅读记录来自其他版本或无法识别，已保留原记录；本次选择和视野仅临时使用。</p>}{projected.error&&<p role="status" className="pb-package-map-message">{projected.error}</p>}{message&&<p role="status" className="pb-package-map-message">{message}</p>}</section>;
}

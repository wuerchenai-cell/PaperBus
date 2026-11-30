import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import type {PaperAsset} from '../../shared/workspace-api';
import {RegionPreview} from '../evidence/RegionPreview';
import {ReactFlow,ReactFlowProvider,Background,Controls,Position} from '@xyflow/react';
import type {AiPaperMapRecord} from '../../shared/ai-map-canonical';
import type {Viewport} from '../../shared/workspace';
import type {EvidenceSession} from '../evidence/EvidenceSession';
import type {EvidenceRecord} from '../../shared/evidence-api';
import {useReadingAction} from '../reading/useReadingAction';
import './ai-map-reader.css';
const kinds={related:'关联',supports:'支持',contradicts:'矛盾'};
type Props={map:AiPaperMapRecord;paper:PaperAsset|null;viewport:Viewport;evidence:EvidenceSession;onViewport:(v:Viewport)=>boolean;onOpen:(e:EvidenceRecord)=>void|boolean|Promise<void|boolean>};
export function AiMapReader(props:Props){return <AiMapSurface key={JSON.stringify([props.map.id,props.map.revision,props.map.asset_sha256])} {...props}/>}
function AiMapSurface({map,paper,viewport,evidence,onViewport,onOpen}:Props){
 const saved=useSyncExternalStore(evidence.subscribe,evidence.getSnapshot,evidence.getSnapshot);
 const byId=new Map(saved.items.filter(e=>e.lifecycle==='active'&&e.anchor.paper_version_id===map.paper_version_id&&e.anchor.asset_sha256===map.asset_sha256&&map.ai_from.provenance.evidence.some(ref=>ref.id===e.id&&ref.revision===e.revision)).map(e=>[e.id,e]));
 const action=useReadingAction(JSON.stringify([map.id,map.revision,map.asset_sha256]),evidence);
 const [localViewport,setLocalViewport]=useState(viewport),[viewportMessage,setViewportMessage]=useState('');
 const alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[]);
 useEffect(()=>{setLocalViewport(viewport)},[viewport.x,viewport.y,viewport.zoom]);
 function move(value:Viewport){if(!alive.current)return;setLocalViewport(value);try{if(onViewport(value)){setViewportMessage('');return}}catch{}setViewportMessage('视野仅在当前窗口临时保留，尚未确认保存；可继续读图，核对工作区保存状态后重试。')}
 function open(source:EvidenceRecord){return action.run(()=>onOpen(source),{failure:'原文来源尚未打开，当前图与位置保留；请核对来源和保存状态后重试。',success:'已请求打开来源，请在原文核对。'})}
 const [selectedRelation,setSelectedRelation]=useState<string|null>(null);
 const reasons=useRef<HTMLDetailsElement>(null),relationElements=useRef(new Map<string,HTMLElement>());
 useEffect(()=>{if(!selectedRelation)return;if(reasons.current)reasons.current.open=true;relationElements.current.get(selectedRelation)?.focus({preventScroll:false})},[selectedRelation]);
 const nodes=map.graph.nodes.map(n=>{const source=byId.get(n.evidence_id);return{id:n.id,position:{x:n.x,y:n.y},sourcePosition:Position.Right,targetPosition:Position.Left,width:n.width,height:n.height,style:{width:n.width,height:n.height},data:{label:<article className="pb-ai-map-card"><small>AI 候选 · 未核验</small><strong>{n.label}</strong>{source&&!source.anchor.quote?<div className="pb-ai-map-region nodrag nowheel nopan"><RegionPreview entry={source} paper={paper}/></div>:<blockquote className="nodrag nowheel nopan">{source?.anchor.quote??'来源暂不可核对，原图保留。'}</blockquote>}<button className="nodrag" disabled={!source||action.busy} onClick={()=>{if(source)void open(source)}}>查看原文 ↗</button></article>}}});
 const edges=map.graph.edges.map(e=>({id:e.id,source:e.source,target:e.target,label:'AI '+kinds[e.kind],labelStyle:{fontSize:11},labelBgStyle:{fill:'#fff7df'},data:{reason:e.reason},style:{strokeDasharray:'6 4'}}));
 const nodeById=new Map(map.graph.nodes.map(n=>[n.id,n]));
 return <section className="pb-ai-map-reader" aria-label="AI证据图只读视图"><header><strong>{map.title}</strong><span>外部 Agent · 未核验</span><small>点关系线查看两端概念为什么相连；原文按钮只打开对应来源，解释仍需核对。</small></header>
  <div className="pb-ai-map-flow"><ReactFlowProvider><ReactFlow nodes={nodes} edges={edges} viewport={localViewport} onViewportChange={move} onEdgeClick={(_,edge)=>{if(alive.current)setSelectedRelation(edge.id)}} nodesDraggable={false} nodesConnectable={false} edgesReconnectable={false} deleteKeyCode={null} minZoom={.15} maxZoom={3}><Background/><Controls showInteractive={false}/></ReactFlow></ReactFlowProvider></div>
  <details ref={reasons} className="pb-ai-map-reasons"><summary>为什么相连 · {map.graph.edges.length} 条待核验关系</summary>{map.graph.edges.map(edge=>{const from=nodeById.get(edge.source),to=nodeById.get(edge.target);if(!from||!to)return null;const fromSource=byId.get(from.evidence_id),toSource=byId.get(to.evidence_id);return <article key={edge.id} role="group" aria-label={'关系说明：'+from.label+'—'+to.label} tabIndex={-1} className={'pb-ai-map-reason'+(selectedRelation===edge.id?' is-active':'')} ref={element=>{if(element)relationElements.current.set(edge.id,element);else relationElements.current.delete(edge.id)}}>
    <div className="pb-map-relation-path"><strong>{from.label}</strong><span>{edge.kind==='related'?'关联':edge.kind==='contradicts'?'与之矛盾':'支持'}</span><strong>{to.label}</strong></div><small>AI {kinds[edge.kind]} · 未核验</small><p>{edge.reason}</p>
    <details><summary>核对两端原文</summary>{[{node:from,source:fromSource,side:'起点'},{node:to,source:toSource,side:'终点'}].map(item=><div className="pb-ai-map-reason-source" key={item.side}><button type="button" disabled={!item.source||action.busy} aria-label={'核对关系'+item.side+'来源：'+item.node.label} onClick={()=>{if(item.source)void open(item.source)}}>{item.node.label} · {item.source?'文件第 '+(item.source.anchor.page_index+1)+' 页':'来源暂不可核对'} ↗</button>{item.source?.anchor.quote&&<blockquote>{item.source.anchor.quote}</blockquote>}</div>)}</details>
   </article>})}</details>
  {(action.busy||action.message)&&<p role="status" className="pb-package-map-message">{action.busy?'正在打开原文来源…':action.message}</p>}{viewportMessage&&<p role="status" className="pb-package-map-message">{viewportMessage}</p>}
 </section>;
}

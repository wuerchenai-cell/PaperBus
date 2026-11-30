import{useReadingAction}from'./useReadingAction';
import{RegionPreview}from'../evidence/RegionPreview';
import{useEffect,useMemo,useRef,useState,useSyncExternalStore,type KeyboardEvent}from'react';
import{ReactFlow,ReactFlowProvider,Background,Controls,Handle,Position,NodeResizer,useReactFlow,type Node,type NodeProps,type NodeChange,type EdgeChange}from'@xyflow/react';
import type{ToolViewInstance}from'../../shared/workspace';
import type{PaperAsset}from'../../shared/workspace-api';
import type{EvidenceRecord}from'../../shared/evidence-api';
import type{EvidenceSession}from'../evidence/EvidenceSession';
import{GraphDragGesture,type GraphEditOptions}from'../artifacts/GraphEditHistory';
import{readEvidenceMap,appendEvidenceCard,linkEvidenceCards,removeEvidenceCards,moveEvidenceCard,resolveEvidenceCard,type EvidenceMap,type MapRelationKind}from'./evidence-map';
import'./reading-map.css';

const MIME='application/x-paperbus-evidence';
const kinds={related:'关联',supports:'支持',contradicts:'反驳'}as const;
type CardData={entry:EvidenceRecord|null;paper:PaperAsset|null;onOpen:()=>void;opening:boolean;onResizeStart:()=>void;onResize:(rect:{x:number;y:number;width:number;height:number})=>void;editingDisabled:boolean};
type SourceNode=Node<CardData,'source'>;
function SourceCard({id,data,selected}:NodeProps<SourceNode>){return<div className={'reading-map-card'+(!data.entry?' is-missing':'')} data-testid={'map-card-'+id}>
 <NodeResizer isVisible={selected&&!data.editingDisabled} minWidth={240} minHeight={140} onResizeStart={data.onResizeStart} onResizeEnd={(_,rect)=>data.onResize(rect)}/>
 <Handle type="target" position={Position.Left}/><div className="reading-map-card-title"><span>{data.entry?'来源证据':'来源暂不可用'}</span><small>{data.entry?'文件第 '+(data.entry.anchor.page_index+1)+' 页':'原卡片保留'}</small></div>
 <blockquote className="nodrag nowheel nopan reading-map-nodrag reading-map-nowheel reading-map-nopan">{data.entry&&!data.entry.anchor.quote&&<RegionPreview entry={data.entry} paper={data.paper}/>} {data.entry?.anchor.quote|| (data.entry?'区域摘录 · 请查看原图':'原来源记录缺失或版本不匹配，不能替换为其他材料。')}</blockquote>
 <div className="reading-map-card-footer"><span>{data.entry?.verification==='source_checked'?'来源已核对':data.entry?'来源待核验':'待找回来源'}</span><button className="nodrag reading-map-nodrag" disabled={!data.entry||data.opening} onClick={data.onOpen}>查看原文 ↗</button></div><Handle type="source" position={Position.Right}/>
 </div>;}
const nodeTypes={source:SourceCard};
interface Props{owner:ToolViewInstance;asset:PaperAsset|null;evidence:EvidenceSession;onUpdate:(map:EvidenceMap,options?:GraphEditOptions)=>boolean;onOpen:(entry:EvidenceRecord)=>void|boolean|Promise<void|boolean>;editingDisabled?:boolean}
export function ReadingEvidenceMap(props:Props){return<ReactFlowProvider><MapContent {...props}/></ReactFlowProvider>;}
function MapContent({owner,asset,evidence,onUpdate,onOpen,editingDisabled=false}:Props){
 const saved=useSyncExternalStore(evidence.subscribe,evidence.getSnapshot,evidence.getSnapshot),read=readEvidenceMap(owner,asset),map=read.document,mapRef=useRef(map);mapRef.current=map;
 const [relation,setRelation]=useState<MapRelationKind>('related'),[selected,setSelected]=useState<string[]>([]),[selectedEdges,setSelectedEdges]=useState<string[]>([]),[error,setError]=useState('');
 const [sourceCard,setSourceCard]=useState(''),[targetCard,setTargetCard]=useState('');
 const sourceAction=useReadingAction(JSON.stringify([owner.view_id,owner.resource_refs,asset?.paperVersionId,asset?.sha256]),evidence);
 function openSource(entry:EvidenceRecord){return sourceAction.run(()=>onOpen(entry),{failure:'原文来源尚未打开，当前图与位置保留；请核对来源和保存状态后重试。',success:'已请求打开来源，请在原文核对。'});}
 const flow=useReactFlow<SourceNode>();
 const gesture=useRef(new GraphDragGesture());
 const resizing=useRef<{id:string;group:string}|null>(null);
 useEffect(()=>{void evidence.start();},[evidence]);
 const records=useMemo(()=>asset?saved.items.filter(r=>resolveEvidenceCard({id:'probe',evidence_id:r.id,x:0,y:0,width:300,height:180},[r],asset)):[],[saved.items,asset]);
 const byId=useMemo(()=>new Map(records.map(r=>[r.id,r])),[records]);
 function persist(next:EvidenceMap,options?:GraphEditOptions,viewportOnly=false):boolean{if(read.status!=='ready'||editingDisabled&&!viewportOnly)return false;try{if(onUpdate(next,options)){mapRef.current=next;setError('');return true;}}catch{}setError('画布修改未确认，原记录保留，请检查布局保存状态。');return false;}
 if(!map||!asset)return<section className="reading-map-unavailable" role="status" data-testid={'reading-map-'+owner.view_id}><strong>论文证据画布暂不可用</strong><p>{read.status==='future'?'此画布由更新版本创建，原数据完整保留，当前只读。':read.status==='invalid'?'画布记录无法核对，原数据保留，不会自动创建空图覆盖。':'原件版本或摘要无法核对，请先找回对应论文。'}</p></section>;
 const nodes:SourceNode[]=map.nodes.map(card=>({id:card.id,type:'source',position:{x:card.x,y:card.y},width:card.width,height:card.height,measured:{width:card.width,height:card.height},style:{width:card.width,height:card.height},selected:selected.includes(card.id),dragHandle:'.reading-map-card-title',data:{entry:byId.get(card.evidence_id)??null,paper:asset,editingDisabled,opening:sourceAction.busy,onOpen:()=>{const entry=byId.get(card.evidence_id);if(entry)void openSource(entry);},onResizeStart:()=>{gesture.current.reset();resizing.current={id:card.id,group:'resize_'+crypto.randomUUID()};},onResize:rect=>{try{persist(moveEvidenceCard(mapRef.current!,card.id,rect),{historyGroup:resizing.current?.id===card.id?resizing.current.group:undefined});}catch{setError('卡片尺寸无法保存，原记录保留。');}finally{resizing.current=null;}}}}));
 const edges=map.edges.map(edge=>({id:edge.id,source:edge.source,target:edge.target,label:kinds[edge.kind]+' · 用户关系 · 待核验',selected:selectedEdges.includes(edge.id),style:{stroke:edge.kind==='contradicts'?'#b96167':edge.kind==='supports'?'#438775':'#727fac',strokeWidth:1.6},labelStyle:{fontSize:11,fill:'#516078'},labelBgStyle:{fill:'#f8faff',fillOpacity:.96},labelBgPadding:[7,4]as[number,number]}));
 function add(id:string,point?:{x:number;y:number}){const entry=records.find(r=>r.id===id);if(!entry)return;try{const bounds=document.querySelector('[data-testid="reading-map-'+owner.view_id+'"] .reading-map-flow')?.getBoundingClientRect();persist(appendEvidenceCard(mapRef.current!,entry,asset!,'card_'+crypto.randomUUID().replaceAll('-',''),point??flow.screenToFlowPosition({x:(bounds?.left??0)+80+(mapRef.current!.nodes.length%3)*45,y:(bounds?.top??0)+90+(mapRef.current!.nodes.length%4)*35})));}catch{setError('来源不属于本论文或位置无效，未创建卡片。');}}
 function changes(items:NodeChange<SourceNode>[]){let next=mapRef.current!,changed=false;for(const item of items){if(item.type==='select')setSelected(previous=>item.selected?[...new Set([...previous,item.id])]:previous.filter(id=>id!==item.id));else if(item.type==='position'&&item.position){next=moveEvidenceCard(next,item.id,item.position);changed=true;}}if(changed)persist(next,{historyGroup:resizing.current?.group??gesture.current.next(items)});}
 function edgeChanges(items:EdgeChange[]){for(const item of items)if(item.type==='select')setSelectedEdges(previous=>item.selected?[...new Set([...previous,item.id])]:previous.filter(id=>id!==item.id));}
 function removeEntries(nodeIds:readonly string[],edgeIds:readonly string[]){gesture.current.reset();resizing.current=null;const next=removeEvidenceCards(mapRef.current!,nodeIds);if(persist({...next,edges:next.edges.filter(e=>!edgeIds.includes(e.id))})){setSelected([]);setSelectedEdges([]);}}
 function remove(){removeEntries(selected,selectedEdges);}
 function localKey(event:KeyboardEvent<HTMLElement>){
  event.stopPropagation();if(!['Delete','Backspace'].includes(event.key)||event.ctrlKey||event.metaKey||event.altKey||event.nativeEvent.isComposing||event.keyCode===229)return;
  const target=event.target;if(target instanceof Element&&target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]'))return;
  event.preventDefault();if(!editingDisabled&&(selected.length||selectedEdges.length))remove();
 }
 function connect(source:string,target:string){try{persist(linkEvidenceCards(mapRef.current!,source,target,relation,'link_'+crypto.randomUUID().replaceAll('-','')));}catch{setError('请选择两张不同卡片建立关系，原图保留。');}}
 return<section className="reading-map-root nodrag nowheel nopan" data-testid={'reading-map-'+owner.view_id} onKeyDown={localKey}>
 <div className="reading-map-heading"><div><strong>论文证据画布</strong><small>{asset.fileName} · 仅当前原件版本</small></div><p>从真实摘录整理观点关系；关系由用户建立，仍待核验。</p></div>
 <div className="reading-map-toolbar"><label>连线类型<select aria-label="证据连线类型" value={relation} onChange={e=>setRelation(e.target.value as MapRelationKind)}>{Object.entries(kinds).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label><label>从<select aria-label="关系起点卡片" value={map.nodes.some(n=>n.id===sourceCard)?sourceCard:''} onChange={e=>setSourceCard(e.target.value)}><option value="">选卡片</option>{map.nodes.map((n,i)=><option key={n.id} value={n.id}>卡片 {i+1} · {byId.get(n.evidence_id)?'第 '+(byId.get(n.evidence_id)!.anchor.page_index+1)+' 页':'来源待找回'}</option>)}</select></label><label>到<select aria-label="关系终点卡片" value={map.nodes.some(n=>n.id===targetCard)?targetCard:''} onChange={e=>setTargetCard(e.target.value)}><option value="">选卡片</option>{map.nodes.map((n,i)=><option key={n.id} value={n.id}>卡片 {i+1} · {byId.get(n.evidence_id)?'第 '+(byId.get(n.evidence_id)!.anchor.page_index+1)+' 页':'来源待找回'}</option>)}</select></label><button disabled={editingDisabled||!sourceCard||!targetCard||sourceCard===targetCard||![sourceCard,targetCard].every(id=>map.nodes.some(n=>n.id===id))} onClick={()=>connect(sourceCard,targetCard)}>建立关系</button><button disabled={editingDisabled||!selected.length&&!selectedEdges.length} onClick={remove}>移出所选</button><span>仅移出画布，不删除来源</span><output>{map.nodes.length} 张卡片 · {map.edges.length} 条待核验关系</output></div>
 <div className="reading-map-palette" aria-label="本论文可用摘录">{records.length?records.map(r=><button key={r.id} disabled={editingDisabled} draggable={!editingDisabled} data-testid={'map-add-'+r.id} aria-label={'添加证据卡 '+r.id} onDragStart={e=>{e.dataTransfer.setData(MIME,r.id);e.dataTransfer.effectAllowed='copy';}} onClick={()=>add(r.id)}><span>＋ 第 {r.anchor.page_index+1} 页</span><small>{r.anchor.quote||'区域摘录'}</small></button>):<p>还没有本论文摘录。先回原文选字或框选，再点击「摘录」。</p>}</div>
 {error&&<p className="reading-map-error" role="alert">{error}</p>}
 {(sourceAction.busy||sourceAction.message)&&<p className={'reading-map-source-message'+(!sourceAction.busy&&sourceAction.message.includes('尚未')?' is-unconfirmed':' ')} role="status">{sourceAction.busy?'正在打开原文来源…':sourceAction.message}</p>}
 {saved.status==='loading'&&<p className="reading-map-error" role="status">正在读取来源摘录…</p>}{saved.status==='error'&&<p className="reading-map-error" role="alert">来源暂时无法读取，卡片保留。<button onClick={()=>void evidence.retry().catch(()=>undefined)}>重试读取摘录</button></p>}
 <div className="reading-map-flow" onDragOver={e=>{e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='copy';}} onDrop={e=>{e.preventDefault();e.stopPropagation();add(e.dataTransfer.getData(MIME),flow.screenToFlowPosition({x:e.clientX,y:e.clientY}));}}>
 <ReactFlow<SourceNode> nodes={nodes} edges={edges} nodeTypes={nodeTypes} nodesDraggable={!editingDisabled} nodesConnectable={!editingDisabled} noWheelClassName="reading-map-nowheel" noPanClassName="reading-map-nopan" noDragClassName="reading-map-nodrag" defaultViewport={map.viewport} minZoom={.15} maxZoom={3} onNodeDragStart={()=>{gesture.current.reset();resizing.current=null;}} onNodesChange={changes} onEdgesChange={edgeChanges} onDelete={({nodes,edges})=>removeEntries(nodes.map(n=>n.id),edges.map(e=>e.id))} deleteKeyCode={editingDisabled?null:['Backspace','Delete']} onConnect={c=>{if(c.source&&c.target)connect(c.source,c.target);}} onMoveEnd={(_,viewport)=>{if(JSON.stringify(viewport)!==JSON.stringify(mapRef.current!.viewport))persist({...mapRef.current!,viewport:{...mapRef.current!.viewport,...viewport}},undefined,true);}}>
  <Background id={'map-grid-'+owner.view_id} gap={22} size={1} color="#dce3f1"/><Controls showInteractive={false}/>{!nodes.length&&<div className="reading-map-empty">把上面的摘录拖进来，也可以点击添加。<small>可重复放置同一来源，两个论文视图分别保留自己的图。</small></div>}
 </ReactFlow></div></section>;
}

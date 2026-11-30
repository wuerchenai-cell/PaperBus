import type {SerializedDockview}from'dockview-react';
import{DockLayoutSchema,assertJson,type ToolViewInstance}from'../../shared/workspace';
export type DockTree=({kind:'slot';view_ids:string[];active_view_id:string}|{kind:'split';axis:'horizontal'|'vertical';ratio:number;first:DockTree;second:DockTree})&Record<string,unknown>;
/** Activate a resource's slot without replacing ratios, tab order or other panes. */
export function activateDockView(raw:unknown,views:readonly ToolViewInstance[],viewId:string):DockTree|null{
 const tree=reconcileDock(raw,views);if(!tree||!views.some(v=>v.view_id===viewId))return null;
 const activate=(node:DockTree):DockTree=>node.kind==='slot'?node.view_ids.includes(viewId)?{...node,active_view_id:viewId}:node:{...node,first:activate(node.first),second:activate(node.second)};return activate(tree);
}
type Axis='horizontal'|'vertical';type Size={width:number;height:number};
type GridNode=SerializedDockview['grid']['root'];
const ids=(tree:DockTree):string[]=>tree.kind==='slot'?[...tree.view_ids]:[...ids(tree.first),...ids(tree.second)];
function validate(tree:unknown,views:readonly ToolViewInstance[]):DockTree{
 assertJson(tree);const parsed=DockLayoutSchema.parse(tree)as DockTree,allowed=new Set(views.map(v=>v.view_id)),seen=new Set<string>();
 function walk(node:DockTree,depth:number){if(depth>16)throw Error('停靠层级超出支持范围');if(node.kind==='slot'){for(const id of node.view_ids){if(!allowed.has(id)||seen.has(id))throw Error('停靠引用了重复或不存在的视图');seen.add(id);}if(!node.view_ids.includes(node.active_view_id))throw Error('活动标签不在对应组内');}else{walk(node.first,depth+1);walk(node.second,depth+1);}}walk(parsed,0);return parsed;
}
function slot(views:readonly ToolViewInstance[]):DockTree{return{kind:'slot',view_ids:views.map(v=>v.view_id),active_view_id:views[0].view_id};}
export function makeDockTemplate(kind:'horizontal'|'vertical'|'writing',views:readonly ToolViewInstance[]):DockTree|null{
 if(!views.length)return null;if(views.length===1)return slot(views);
 if(kind==='writing'){const notes=views.filter(v=>v.tool_type==='note'),sources=views.filter(v=>v.tool_type!=='note');if(notes.length&&sources.length)return{kind:'split',axis:'horizontal',ratio:.55,first:slot(sources),second:slot(notes)};}
 return{kind:'split',axis:kind==='vertical'?'vertical':'horizontal',ratio:.5,first:slot(views.slice(0,1)),second:slot(views.slice(1))};
}
export function reconcileDock(old:unknown,views:readonly ToolViewInstance[]):DockTree|null{
 if(!views.length)return null;if(!old)return makeDockTemplate('horizontal',views);
 const raw=DockLayoutSchema.parse(old)as DockTree,live=new Set(views.map(v=>v.view_id)),seen=new Set<string>();
 function prune(node:DockTree):DockTree|null{if(node.kind==='slot'){const view_ids=node.view_ids.filter(id=>live.has(id)&&!seen.has(id));view_ids.forEach(id=>seen.add(id));return view_ids.length?{...node,view_ids,active_view_id:view_ids.includes(node.active_view_id)?node.active_view_id:view_ids[0]}:null;}const first=prune(node.first),second=prune(node.second);return !first?second:!second?first:{...node,first,second};}
 const next=prune(raw)??slot(views.slice(0,1));const missing=views.filter(v=>!ids(next).includes(v.view_id)).map(v=>v.view_id);
 function append(node:DockTree):DockTree{return node.kind==='slot'?{...node,view_ids:[...node.view_ids,...missing]}:{...node,first:append(node.first)};}
 return validate(missing.length?append(next):next,views);
}
/** Dockview holds transient geometry only. This adapter never serializes bodies. */
export function treeToDock(raw:DockTree,views:readonly ToolViewInstance[],title:(view:ToolViewInstance)=>string,size:Size):SerializedDockview{
 const tree=validate(raw,views),byId=new Map(views.map(v=>[v.view_id,v])),panels:SerializedDockview['panels']={},axis:Axis=tree.kind==='split'?tree.axis:'horizontal';let count=0;
 function leaf(node:DockTree&{kind:'slot'},dims:Size,parent:Axis):GridNode{const id='dock_group_'+(++count);for(const viewId of node.view_ids){panels[viewId]={id:viewId,contentComponent:'tool',title:title(byId.get(viewId)!),renderer:'always',minimumHeight:160,minimumWidth:280,params:{view_id:viewId}};}return{type:'leaf',size:parent==='horizontal'?dims.width:dims.height,data:{id,views:[...node.view_ids],activeView:node.active_view_id}};}
 function children(node:DockTree,dims:Size,parent:Axis):GridNode[]{
  if(node.kind==='slot')return[leaf(node,dims,parent)];const first={...dims},second={...dims};if(node.axis==='horizontal'){first.width*=node.ratio;second.width*=1-node.ratio;}else{first.height*=node.ratio;second.height*=1-node.ratio;}
  const inner=[...children(node.first,first,node.axis),...children(node.second,second,node.axis)];
  return node.axis===parent?inner:[{type:'branch',size:parent==='horizontal'?dims.width:dims.height,data:inner}];
 }
 return{grid:{root:{type:'branch',data:children(tree,size,axis)},width:size.width,height:size.height,orientation:axis==='horizontal'?'HORIZONTAL' as never:'VERTICAL' as never},panels};
}
function libraryJson(value:unknown,depth=0):unknown{
 if(depth>64)throw Error('库布局嵌套过深');if(value===null||typeof value!=='object')return value;
 if(Array.isArray(value))return value.map(item=>libraryJson(item,depth+1));
 if(Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null)throw Error('库布局不是普通数据');
 const out:Record<string,unknown>={};for(const key of Object.keys(value)){if(['__proto__','prototype','constructor'].includes(key))throw Error('库布局键无效');const d=Object.getOwnPropertyDescriptor(value,key)!;if(!('value'in d))throw Error('库布局不允许访问器');if(d.value!==undefined)out[key]=libraryJson(d.value,depth+1);}return out;
}
export function dockToTree(raw:SerializedDockview,old:unknown,views:readonly ToolViewInstance[]):DockTree|null{
 // Dockview's toJSON returns optional own properties with undefined. Omit only
 // those transient optional keys; canonical PaperBus data remains strict JSON.
 const serialized=libraryJson(raw)as SerializedDockview;
 assertJson(serialized);if(serialized.floatingGroups?.length||serialized.popoutGroups?.length||Object.values(serialized.edgeGroups??{}).some(Boolean))throw Error('仅支持主窗口内停靠');
 const metadata=new Map<string,DockTree>();if(old){const prior=DockLayoutSchema.parse(old)as DockTree;function visit(n:DockTree){metadata.set(n.kind+':'+ids(n).sort().join('|'),n);if(n.kind==='split'){visit(n.first);visit(n.second);}}visit(prior);}
 const seen=new Set<string>(),live=new Set(views.map(v=>v.view_id));
 function retain(node:DockTree):DockTree{const previous=metadata.get(node.kind+':'+ids(node).sort().join('|'));return previous?{...previous,...node}:node;}
 function visit(node:GridNode,axis:Axis,depth:number):DockTree|null{
  if(depth>16)throw Error('停靠层级过深');
  if(node.type==='leaf'){const data=node.data as {views:string[];activeView?:string};if(!Array.isArray(data.views)||!data.views.length)throw Error('空或无效标签组');for(const id of data.views){if(!live.has(id)||seen.has(id)||!serialized.panels[id])throw Error('停靠引用非法视图');seen.add(id);}return retain({kind:'slot',view_ids:[...data.views],active_view_id:data.activeView??data.views[0]});}
  if(node.type!=='branch'||!Array.isArray(node.data))throw Error('未知停靠格式');const nodes=node.data;if(!nodes.length)return null;
  const items=nodes.map(child=>({tree:visit(child,child.type==='branch'?(axis==='horizontal'?'vertical':'horizontal'):axis,depth+1),size:child.size??1}));if(items.some(x=>!x.tree||!Number.isFinite(x.size)||x.size<=0))throw Error('无效停靠尺寸');
  function combine(index:number):DockTree{if(index===items.length-1)return items[index].tree!;const total=items.slice(index).reduce((sum,x)=>sum+x.size,0),ratio=Math.round(items[index].size/total*1e6)/1e6;if(ratio<=0||ratio>=1)throw Error('停靠比例超出范围');return retain({kind:'split',axis,ratio,first:items[index].tree!,second:combine(index+1)});}return combine(0);
 }
 const tree=visit(serialized.grid.root,serialized.grid.orientation==='HORIZONTAL'?'horizontal':'vertical',0);
 if(Object.keys(serialized.panels).some(id=>!seen.has(id)))throw Error('存在未归属的停靠视图');
 if(!tree)return null;
 // Root-level extension fields survive rearrangements even when membership changes.
 const rootExtras=old&&typeof old==='object'?Object.fromEntries(Object.entries(old).filter(([key])=>!['kind','view_ids','active_view_id','axis','ratio','first','second'].includes(key))):{};
 return validate({...rootExtras,...tree}as DockTree,views);
}

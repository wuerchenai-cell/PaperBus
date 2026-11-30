import type {PackagePaperMapRecord} from '../../shared/package-map-api';
import type {Viewport} from '../../shared/workspace';
/** ReactFlow's viewport uses local CSS pixels, before any enclosing canvas zoom. */
export function packageMapViewportSize(element:Pick<HTMLElement,'clientWidth'|'clientHeight'|'offsetWidth'|'offsetHeight'|'getBoundingClientRect'>|null){
 if(!element)return null;
 const positive=(value:number)=>Number.isFinite(value)&&value>0;
 let width=positive(element.clientWidth)?element.clientWidth:element.offsetWidth,height=positive(element.clientHeight)?element.clientHeight:element.offsetHeight;
 // Layout-less hosts can supply a final measurement; visible browser elements
 // always take their untransformed client/offset size above.
 if(!positive(width)||!positive(height)){const rect=element.getBoundingClientRect();if(!positive(width))width=rect.width;if(!positive(height))height=rect.height;}
 return positive(width)&&positive(height)?{width,height}:null;
}
export function packageMapBounds(graph:PackagePaperMapRecord['graph']){
 if(!graph.nodes.length)return null;
 if(graph.nodes.some(n=>![n.x,n.y,n.width,n.height].every(Number.isFinite)||n.width<=0||n.height<=0))throw Error('节点坐标或尺寸无效');
 const x=Math.min(...graph.nodes.map(n=>n.x)),y=Math.min(...graph.nodes.map(n=>n.y));
 return{x,y,width:Math.max(...graph.nodes.map(n=>n.x+n.width))-x,height:Math.max(...graph.nodes.map(n=>n.y+n.height))-y};
}
export function fitPackageMap(graph:PackagePaperMapRecord['graph'],size:{width:number;height:number}):Viewport|null{
 const bounds=packageMapBounds(graph);if(!bounds||size.width<=0||size.height<=0)return null;
 const zoom=Math.max(.001,Math.min(1.5,Math.max(1,size.width-48)/bounds.width,Math.max(1,size.height-48)/bounds.height));
 return{x:size.width/2-(bounds.x+bounds.width/2)*zoom,y:size.height/2-(bounds.y+bounds.height/2)*zoom,zoom};
}

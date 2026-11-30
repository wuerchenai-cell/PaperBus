import type {ToolViewInstance} from '../../shared/workspace';
import type {NodeChange} from '@xyflow/react';
export type CanvasRect=ToolViewInstance['rect'];
export type AlignmentGuides={x?:number;y?:number};
/** A ResizeObserver measurement is not a user resize. The final resize packet
 * may already have resizing:false and still contains authoritative dimensions. */
export function rectChanges(views:readonly ToolViewInstance[],changes:readonly NodeChange[]):Map<string,CanvasRect>{
 const result=new Map<string,CanvasRect>(),byId=new Map(views.map(view=>[view.view_id,view]));
 for(const change of changes){if(!('id'in change))continue;const view=byId.get(change.id);if(!view)continue;const rect=result.get(change.id)??view.rect;
  if(change.type==='position'&&change.position)result.set(change.id,{...rect,...change.position});
  if(change.type==='dimensions'&&change.dimensions&&(typeof change.resizing==='boolean'||Boolean(change.setAttributes))){const {width,height}=change.dimensions;if(Number.isFinite(width)&&Number.isFinite(height)&&width>0&&height>0)result.set(change.id,{...rect,width,height});}
 }
 return result;
}
/** Match edges or centres. Eight screen pixels at every canvas zoom; callers
 * exclude the whole moving selection so its relative spacing is retained. */
export function snapCanvasRect(rect:CanvasRect,others:readonly CanvasRect[],zoom:number,bypass=false,thresholdPx=8):{rect:CanvasRect;guides:AlignmentGuides}{
 if(bypass||!Number.isFinite(zoom)||zoom<=0)return{rect:{...rect},guides:{}};
 const threshold=thresholdPx/zoom,guides:AlignmentGuides={};let dx=threshold+1,dy=threshold+1;
 for(const other of others){
  for(const own of [rect.x,rect.x+rect.width/2,rect.x+rect.width])for(const target of [other.x,other.x+other.width/2,other.x+other.width]){const delta=target-own;if(Math.abs(delta)<=threshold&&Math.abs(delta)<Math.abs(dx)){dx=delta;guides.x=target;}}
  for(const own of [rect.y,rect.y+rect.height/2,rect.y+rect.height])for(const target of [other.y,other.y+other.height/2,other.y+other.height]){const delta=target-own;if(Math.abs(delta)<=threshold&&Math.abs(delta)<Math.abs(dy)){dy=delta;guides.y=target;}}
 }
 return{rect:{...rect,x:rect.x+(guides.x===undefined?0:dx),y:rect.y+(guides.y===undefined?0:dy)},guides};
}
const overlaps=(a:CanvasRect,b:CanvasRect,gap:number)=>a.x<b.x+b.width+gap&&b.x<a.x+a.width+gap&&a.y<b.y+b.height+gap&&b.y<a.y+a.height+gap;
/** Only choose the new view's initial position. Existing views never move. */
export function placeWithoutOverlap(rect:CanvasRect,views:readonly Pick<ToolViewInstance,'rect'>[],gap=24):CanvasRect{
 if(!views.some(v=>overlaps(rect,v.rect,gap)))return{...rect};
 const candidates=views.flatMap(({rect:v})=>[{...rect,x:v.x+v.width+gap},{...rect,x:v.x-rect.width-gap},{...rect,y:v.y+v.height+gap},{...rect,y:v.y-rect.height-gap},{...rect,x:v.x+v.width+gap,y:v.y},{...rect,x:v.x,y:v.y+v.height+gap}]);
 const right=Math.max(rect.x,...views.map(v=>v.rect.x+v.rect.width+gap)),bottom=Math.max(rect.y,...views.map(v=>v.rect.y+v.rect.height+gap));candidates.push({...rect,x:right},{...rect,y:bottom});
 candidates.sort((a,b)=>(a.x-rect.x)**2+(a.y-rect.y)**2-((b.x-rect.x)**2+(b.y-rect.y)**2));
 return candidates.find(candidate=>Math.abs(candidate.x)<=1e7&&Math.abs(candidate.y)<=1e7&&!views.some(view=>overlaps(candidate,view.rect,gap)))??{...rect};
}

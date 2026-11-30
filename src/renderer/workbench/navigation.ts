import type {ToolViewInstance}from'../../shared/workspace';
type Point={x:number;y:number};type Size={width:number;height:number};type Rect=Point&Size;type Viewport=Point&{zoom:number};
const GAP=24,LIMIT=1e7;
function valid(point:Point){return Number.isFinite(point.x)&&Number.isFinite(point.y)&&Math.abs(point.x)<=LIMIT&&Math.abs(point.y)<=LIMIT;}
function overlaps(a:Rect,b:Rect){return a.x<b.x+b.width+GAP&&b.x<a.x+a.width+GAP&&a.y<b.y+b.height+GAP&&b.y<a.y+a.height+GAP;}
/** Click-only placement. Explicit drag placement never calls this function. */
export function findVacantPosition(size:Size,views:readonly ToolViewInstance[],viewport:Viewport,screen:Size):Point{
 if(!Number.isFinite(size.width)||!Number.isFinite(size.height)||size.width<=0||size.height<=0||!Number.isFinite(viewport.zoom)||viewport.zoom<=0)throw Error('Invalid canvas geometry');
 const anchor={x:Math.max(-LIMIT,Math.min(LIMIT,(GAP-viewport.x)/viewport.zoom)),y:Math.max(-LIMIT,Math.min(LIMIT,(GAP-viewport.y)/viewport.zoom))};
 const inside=(p:Point)=>p.x*viewport.zoom+viewport.x>=GAP&&p.y*viewport.zoom+viewport.y>=GAP&&(p.x+size.width)*viewport.zoom+viewport.x<=screen.width-GAP&&(p.y+size.height)*viewport.zoom+viewport.y<=screen.height-GAP;
 const distance=(p:Point)=>(p.x-anchor.x)**2+(p.y-anchor.y)**2;
 const edges=views.flatMap(v=>[{x:v.rect.x+v.rect.width+GAP,y:v.rect.y},{x:v.rect.x,y:v.rect.y+v.rect.height+GAP},{x:v.rect.x-size.width-GAP,y:v.rect.y},{x:v.rect.x,y:v.rect.y-size.height-GAP}]).filter(valid).sort((a,b)=>distance(a)-distance(b)).slice(0,64);
 const candidates=[anchor,...edges];for(let row=0;row<8;row++)for(let col=0;col<8;col++)candidates.push({x:anchor.x+col*(size.width+GAP),y:anchor.y+row*(size.height+GAP)});
 // At most 129 normal candidates, each checked against existing rectangles.
 // The four outside edges avoid an unbounded scan through a crowded viewport.
 let right=anchor.x,left=anchor.x,bottom=anchor.y,top=anchor.y;
 for(const v of views){right=Math.max(right,v.rect.x+v.rect.width+GAP);left=Math.min(left,v.rect.x-size.width-GAP);bottom=Math.max(bottom,v.rect.y+v.rect.height+GAP);top=Math.min(top,v.rect.y-size.height-GAP);}
 candidates.push({x:right,y:anchor.y},{x:left,y:anchor.y},{x:anchor.x,y:bottom},{x:anchor.x,y:top});
 candidates.sort((a,b)=>Number(inside(b))-Number(inside(a))||distance(a)-distance(b));
 for(const point of candidates)if(valid(point)&&!views.some(view=>overlaps({...point,width:size.width,height:size.height},view.rect)))return point;
 throw Error('当前坐标边界没有可用空位，请先移动或关闭部分视图。');
}
/** Keep the user's zoom. Reveal by translation only, preserving future fields. */
export function viewportToReveal<T extends Viewport>(rect:Rect,viewport:T,screen:Size):T{
 const zoom=viewport.zoom,left=rect.x*zoom+viewport.x,top=rect.y*zoom+viewport.y,right=left+rect.width*zoom,bottom=top+rect.height*zoom;
 if(left>=GAP&&top>=GAP&&right<=screen.width-GAP&&bottom<=screen.height-GAP)return{...viewport};
 const x=(rect.width*zoom>screen.width-GAP*2?GAP:(screen.width-rect.width*zoom)/2)-rect.x*zoom;
 const y=(rect.height*zoom>screen.height-GAP*2?GAP:(screen.height-rect.height*zoom)/2)-rect.y*zoom;
 return{...viewport,x:Math.max(-LIMIT,Math.min(LIMIT,x)),y:Math.max(-LIMIT,Math.min(LIMIT,y))};
}
export function searchViews(views:readonly ToolViewInstance[],query:string,title:(view:ToolViewInstance)=>string):ToolViewInstance[]{
 const needle=query.trim().toLocaleLowerCase();if(!needle)return[...views];
 const labels:Record<string,string>={pdf:'PDF 阅读',note:'独立笔记',web:'网页',compare:'文献比较',agent_results:'协作成果'};
 return views.filter(view=>[title(view),view.tool_type,labels[view.tool_type]??'',view.view_id,...view.resource_refs.map(ref=>ref.entity_id)].some(value=>value.toLocaleLowerCase().includes(needle)));
}

import type{ToolViewInstance}from'../../shared/workspace';
/** Selection/current context wins. Never guess from array order or stored z-order. */
export function readingTarget(views:readonly ToolViewInstance[],current?:string|null,selected:readonly string[]=[]):string|null{
 const eligible=views.filter(v=>v.tool_type!=='web'),ids=selected.filter(id=>eligible.some(v=>v.view_id===id));
 if(ids.length)return ids.length===1?ids[0]:null;
 if(current&&eligible.some(v=>v.view_id===current))return current;
 return eligible.length===1?eligible[0].view_id:null;
}

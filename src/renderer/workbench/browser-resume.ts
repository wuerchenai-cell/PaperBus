import type{ToolViewInstance}from'../../shared/workspace';
/** Collapsing is not closing. Keep the same resource, partition and native page. */
export function browserResumeTarget(views:ToolViewInstance[],last:string|null):string|null{
 const browsers=views.filter(v=>v.tool_type==='web');return browsers.find(v=>v.view_id===last)?.view_id??browsers.at(-1)?.view_id??null;
}

import{HtmlSourcePageMessageSchema,type HtmlSourcePageMessage}from'../../shared/html-source-navigation';
import{ToolViewInstanceSchema,HtmlLocalStateSchema,type ToolViewInstance}from'../../shared/workspace';
import type{HtmlMetadata,HtmlViewRequest}from'../../shared/html-artifact-api';
export function htmlResourceView(meta:HtmlMetadata,point:{x:number;y:number}):ToolViewInstance{
 return ToolViewInstanceSchema.parse({view_id:'view_'+crypto.randomUUID().replaceAll('-',''),tool_type:'html',tool_version:'1.0.0',state_version:1,resource_refs:[{entity_id:meta.paper_version_id,entity_type:'paper_version',binding:'fixed',revision:1,paper_version_id:meta.paper_version_id,asset_sha256:meta.asset_sha256},{entity_id:meta.id,entity_type:'paper_html',binding:'fixed',revision:meta.revision,paper_version_id:meta.paper_version_id,asset_sha256:meta.asset_sha256}],rect:{...point,width:680,height:560},z_order:1,local_state:{scroll_left:0,scroll_top:0,content_scale:1,html_title:meta.title}});
}
export function readHtmlView(view:ToolViewInstance):{status:'ready';request:HtmlViewRequest;local:ReturnType<typeof HtmlLocalStateSchema.parse>}|{status:'unavailable'}{
 try{if(view.tool_type!=='html'||view.state_version!==1||view.tool_version!=='1.0.0')return{status:'unavailable'};ToolViewInstanceSchema.parse(view);const papers=view.resource_refs.filter(r=>r.entity_type==='paper_version'),html=view.resource_refs.filter(r=>r.entity_type==='paper_html'),p=papers[0],h=html[0];if(papers.length!==1||html.length!==1||!p.asset_sha256||h.paper_version_id!==p.entity_id||h.asset_sha256!==p.asset_sha256||p.paper_version_id!==p.entity_id)return{status:'unavailable'};return{status:'ready',request:{viewId:view.view_id,htmlId:h.entity_id,paperVersionId:p.entity_id,assetSha256:p.asset_sha256},local:HtmlLocalStateSchema.parse(view.local_state)};}catch{return{status:'unavailable'};}
}
type HtmlMessage=HtmlSourcePageMessage|{kind:'paperbus-html-ready'|'paperbus-html-restored'|'paperbus-html-state'|'paperbus-html-restore-fallback';token:string;scrollLeft:number;scrollTop:number;requestId?:string}|{kind:'paperbus-html-blocked';token:string;reason:string};
export function acceptHtmlMessage(event:{source:unknown;data:unknown},frame:unknown,token:string):HtmlMessage|null{
 if(!frame||event.source!==frame||!event.data||typeof event.data!=='object')return null;const d=event.data as Record<string,unknown>;if(d.token!==token)return null;if(d.kind==='paperbus-html-source-page'){const parsed=HtmlSourcePageMessageSchema.safeParse(d);return parsed.success?parsed.data:null;}if(d.kind==='paperbus-html-blocked')return{kind:d.kind,token,reason:'external-navigation'};
 if(!['paperbus-html-ready','paperbus-html-restored','paperbus-html-state','paperbus-html-restore-fallback'].includes(String(d.kind)))return null;const finite=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1e9;if(!finite(d.scrollLeft)||!finite(d.scrollTop))return null;
 return{kind:d.kind as 'paperbus-html-ready',token,scrollLeft:d.scrollLeft as number,scrollTop:d.scrollTop as number,...(typeof d.requestId==='string'&&d.requestId.length<100?{requestId:d.requestId}:{})};
}
/** View capture precedes layout flush; no HTML body or script state is owned here. */
export class HtmlCaptureGroup{
 private readers=new Map<string,()=>Promise<boolean>>();get size(){return this.readers.size;}
 register(viewId:string,capture:()=>Promise<boolean>){this.readers.set(viewId,capture);return()=>{if(this.readers.get(viewId)===capture)this.readers.delete(viewId);};}
 async capture(){const values=await Promise.allSettled([...this.readers.values()].map(read=>read()));return values.every(r=>r.status==='fulfilled'&&r.value);}
 async captureView(id:string){const reader=this.readers.get(id);return reader?reader().catch(()=>false):true;}
}

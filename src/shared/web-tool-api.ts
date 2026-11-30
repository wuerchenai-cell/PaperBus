import {z} from 'zod';
import {assertJson,IdSchema,WebLocalStateSchema} from './workspace';
export function safeWebUrl(raw:string):string{
 if(typeof raw!=='string'||raw.length>8192||/[\x00-\x20\x7f]/.test(raw)||raw.includes('\\'))throw Error('网址包含无效字符');
 const parsed=new URL(raw);if(parsed.username||parsed.password||!(['http:','https:'].includes(parsed.protocol)||raw==='about:blank'))throw Error('仅支持无内嵌凭据的 HTTP/HTTPS 或 about:blank');
 return parsed.href;
}
const url=z.string().refine(v=>{try{safeWebUrl(v);return true;}catch{return false;}},'不支持的网址');
const identity={view_id:IdSchema,token:IdSchema};
const finite=z.number().finite();
const RequestSchema=z.discriminatedUnion('action',[
 z.object({action:z.literal('open'),view_id:IdSchema}).strict(),
 z.object({action:z.literal('navigate'),...identity,url}).strict(),
 z.object({action:z.literal('bounds'),...identity,rect:z.object({x:finite.min(-1e6).max(1e6),y:finite.min(-1e6).max(1e6),width:finite.nonnegative().max(1e5),height:finite.nonnegative().max(1e5)}).strict()}).strict(),
 z.object({action:z.literal('zoom'),...identity,factor:finite.min(.25).max(5)}).strict(),
 z.object({action:z.literal('restore'),...identity,left:finite.nonnegative().max(1e9),top:finite.nonnegative().max(1e9)}).strict(),
 z.object({action:z.literal('visibility'),...identity,visible:z.boolean()}).strict(),
 ...(['snapshot','park','close','back','forward','reload','stop','focus']as const).map(action=>z.object({action:z.literal(action),...identity}).strict()),
]);
export type WebToolRequest=z.infer<typeof RequestSchema>;
export function parseWebRequest(raw:unknown):WebToolRequest{assertJson(raw);return RequestSchema.parse(raw);}
export function parseWebLocalState(raw:unknown){assertJson(raw);const parsed=WebLocalStateSchema.parse(raw);safeWebUrl(parsed.url);if(parsed.content_scale<.25||parsed.content_scale>5||parsed.scroll_left>1e9||parsed.scroll_top>1e9)throw Error('网页现场超出范围');return parsed;}
export interface WebReadingState {address_focus_epoch?:number;has_focus?:boolean;can_go_back?:boolean;can_go_forward?:boolean;url:string;title:string;loading:boolean;error:string|null;scroll_left:number;scroll_top:number;content_scale:number;visible:boolean}
export interface WebToolState extends WebReadingState {view_id:string;token:string}
export interface WebToolApi {webTool(request:WebToolRequest):Promise<WebToolState>;onWebToolState(listener:(state:WebToolState)=>void):()=>void}

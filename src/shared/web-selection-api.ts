import {z} from 'zod';
import {IdSchema} from './workspace';
import {safeWebUrl} from './web-tool-api';
export const WebSelectionSchema=z.object({id:IdSchema,viewId:IdSchema,text:z.string().min(1).max(60000).refine(s=>Boolean(s.trim())),url:z.string().max(8192).refine(s=>{try{return safeWebUrl(s)!=='about:blank';}catch{return false;}}),title:z.string().max(500),capturedAt:z.string().datetime()}).strict();
export type WebSelection=z.infer<typeof WebSelectionSchema>;
export interface WebSelectionApi{onWebSelection(listener:(selection:WebSelection)=>void):()=>void}
const common={model:z.string().trim().min(1).max(100),paperRefs:z.array(IdSchema).length(1),capturedAt:z.string().datetime()};
export const AnswerOriginSchema=z.discriminatedUnion('origin',[
 z.object({origin:z.literal('manual_paste'),...common}).strict(),
 z.object({origin:z.literal('web_selection'),...common,selectionId:IdSchema,url:WebSelectionSchema.shape.url,title:z.string().max(500)}).strict(),
]);

import {z} from 'zod';
const id=z.string().min(1).max(100),numbers=z.record(z.string().min(1).max(40),z.number().finite()).refine(v=>Object.keys(v).length<=20);
export const ComputeFormDraftSchema=z.object({version:z.literal(1),template_id:id,parameters:z.record(z.string().min(1).max(40),z.string().max(128)).refine(v=>Object.keys(v).length<=20),variant_label:z.string().max(100),pending:z.object({template_id:id,parameters:numbers,variant_label:z.string().min(1).max(100),request_key:z.string().regex(/^[A-Za-z0-9_-]{8,128}$/)}).strict().nullable()}).strict();
export type ComputeFormDraft=z.infer<typeof ComputeFormDraftSchema>;
export function readComputeFormDraft(raw:unknown):{status:'empty'}|{status:'ready';draft:ComputeFormDraft}|{status:'unavailable';raw:unknown}{if(raw===undefined||raw===null)return{status:'empty'};const r=ComputeFormDraftSchema.safeParse(raw);return r.success?{status:'ready',draft:r.data}:{status:'unavailable',raw};}

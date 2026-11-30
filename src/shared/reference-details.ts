import{z}from'zod';
export const ReferenceTypeSchema=z.enum(['document','article-journal','paper-conference','book','chapter','thesis','report','webpage','dataset']);
const text=(max:number)=>z.string().trim().max(max).refine(s=>!/[\u0000-\u001f\u007f]/.test(s),'Control characters are not allowed').nullable();
function date(s:string|null){if(s===null)return true;if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T00:00:00.000Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;}
function url(s:string|null){if(s===null)return true;try{const u=new URL(s);return /^https?:\/\//i.test(s)&&['http:','https:'].includes(u.protocol)&&Boolean(u.hostname)&&!u.username&&!u.password&&!/\s/.test(s);}catch{return false;}}
/** Explicit user-entered CSL inputs, never inferred from filename or DOI. */
export const CitationKeySchema=z.string().regex(/^[A-Za-z0-9_:.+/-]{1,100}$/).nullable().optional();
export const ReferenceDetailsSchema=z.object({version:z.literal(1),type:ReferenceTypeSchema,volume:text(100),issue:text(100),pages:text(200),publisher:text(300),publisher_place:text(300),url:text(2000).refine(url,'Use a valid HTTP(S) URL without embedded credentials'),accessed_date:text(10).refine(date,'Use a real YYYY-MM-DD calendar date'),citation_key:CitationKeySchema}).strict();
export type ReferenceDetails=z.infer<typeof ReferenceDetailsSchema>;

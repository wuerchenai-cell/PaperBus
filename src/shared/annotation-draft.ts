import {z} from 'zod';
import {SourceAnchorSchema} from './evidence-api';
import {IdSchema} from './workspace';
import {SaveAnnotationSchema} from './annotation-api';
/** Recovery input only; canonical annotation content remains in the vault. */
export const AnnotationDraftSchema=z.object({annotationId:IdSchema.optional(),baseRevision:z.number().int().nonnegative(),anchor:SourceAnchorSchema,kind:z.enum(['highlight','underline','comment']),color:z.enum(['yellow','green','blue','pink']),bodyText:z.string().max(20000),tagText:z.string().max(1200),pendingRequest:SaveAnnotationSchema.nullable()}).strict().refine(v=>Boolean(v.annotationId)===(v.baseRevision>0)).refine(v=>{
 const r=v.pendingRequest;if(!r)return true;
 return r.annotationId===v.annotationId&&r.expectedRevision===v.baseRevision&&JSON.stringify(r.anchor)===JSON.stringify(v.anchor)&&r.fields.kind===v.kind&&r.fields.color===v.color&&r.fields.bodyText===v.bodyText&&JSON.stringify(r.fields.tags)===JSON.stringify(v.tagText.split(/[，,\n]/).map(s=>s.trim()).filter(Boolean));
},'Pending annotation request does not match the retained draft');
export type AnnotationDraft=z.infer<typeof AnnotationDraftSchema>;

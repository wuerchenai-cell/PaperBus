import {z} from 'zod';
import {IdSchema} from './workspace';
import {SourceAnchorSchema} from './evidence-api';
import type {EntityHeader,EvidenceAnchor} from './domain';
import type {NoteRecord} from './workspace-api';
import type {PdfAnnotationOrigin} from './pdf-annotation-import-api';

export const AnnotationFieldsSchema=z.object({
 kind:z.enum(['highlight','underline','comment']),
 color:z.enum(['yellow','green','blue','pink']),
 bodyText:z.string().max(20000),
 tags:z.array(z.string().trim().min(1).max(50)).max(20),
}).strict().refine(v=>new Set(v.tags).size===v.tags.length,'Duplicate annotation tag')
 .refine(v=>v.kind!=='comment'||Boolean(v.bodyText.trim()),'A comment needs its own words');
export const SaveAnnotationSchema=z.object({
 annotationId:IdSchema.optional(),expectedRevision:z.number().int().nonnegative(),requestId:IdSchema,
 anchor:SourceAnchorSchema,fields:AnnotationFieldsSchema,
}).strict().refine(v=>Boolean(v.annotationId)===(v.expectedRevision>0),'Annotation creation and revision disagree');
export type SaveAnnotationRequest=z.infer<typeof SaveAnnotationSchema>;
export interface AnnotationRecord extends EntityHeader{
 entity_type:'annotation';source_kind:'local_annotation';verification:'unreviewed';
 anchor:EvidenceAnchor;kind:'highlight'|'underline'|'comment';color:'yellow'|'green'|'blue'|'pink';body_text:string;tags:string[];
 pdf_origin?:PdfAnnotationOrigin;
}
export type AnnotationFailure={status:'error'|'read_only';code:string;message:string};
export type AnnotationList={status:'ready';storeRevision:number;items:AnnotationRecord[]}|AnnotationFailure;
export type AnnotationSave={status:'saved'|'already_applied';record:AnnotationRecord;appliedRevision:number;requestId:string}|{status:'conflict';current:AnnotationRecord|null;message:string}|AnnotationFailure;
export interface AnnotationApi{
 listAnnotations():Promise<AnnotationList>;
 saveAnnotation(request:SaveAnnotationRequest):Promise<AnnotationSave>;
 copyAnnotationNote(request:AnnotationNoteRequest):Promise<AnnotationNoteResult>;
}
export const AnnotationNoteRequestSchema=z.object({annotationId:IdSchema,expectedRevision:z.number().int().positive()}).strict();
export type AnnotationNoteRequest=z.infer<typeof AnnotationNoteRequestSchema>;
export type AnnotationNoteResult={status:'saved'|'already_saved';note:NoteRecord;evidenceId:string;source:AnnotationNoteRequest}|{status:'conflict'|'read_only'|'error';code:string;message:string};

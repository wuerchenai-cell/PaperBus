import {z} from 'zod';
import {IdSchema} from './workspace';
import type {EvidenceAnchor} from './domain';
import type {AnnotationRecord} from './annotation-api';

const sha=z.string().regex(/^[a-f0-9]{64}$/);
const color=z.enum(['yellow','green','blue','pink']);
const kind=z.enum(['highlight','underline','comment']);
export const PdfAnnotationSourceSchema=z.object({paperVersionId:IdSchema,assetSha256:sha,pageCount:z.number().int().positive().max(100000)}).strict();
export type PdfAnnotationSource=z.infer<typeof PdfAnnotationSourceSchema>;
export const PdfAnnotationOriginSchema=z.object({
 version:z.literal(1),kind:z.literal('pdf_annotation'),source_pdf_sha256:sha,
 page_index:z.number().int().nonnegative(),annotation_id:z.string().min(1).max(512),annotation_sha256:sha,
 subtype:z.enum(['Highlight','Underline','Text','FreeText']),
 author:z.string().max(1000).nullable(),modified_raw:z.string().max(1000).nullable(),
 color_rgb:z.tuple([z.number().int().min(0).max(255),z.number().int().min(0).max(255),z.number().int().min(0).max(255)]).nullable(),
 original_body_sha256:sha,original_kind:kind,original_color:color,
}).strict();
export type PdfAnnotationOrigin=z.infer<typeof PdfAnnotationOriginSchema>;
export interface PdfAnnotationImportItem{
 entryId:string;anchor:EvidenceAnchor;kind:z.infer<typeof kind>;color:z.infer<typeof color>;
 bodyText:string;origin:PdfAnnotationOrigin;
}
export type PdfAnnotationSkipReason='unsupported'|'hidden'|'invalid_location'|'empty_comment'|'size_limit';
export interface PdfAnnotationSkipped{pageIndex:number;annotationId:string;subtype:string;reason:PdfAnnotationSkipReason}
export interface PdfAnnotationParseResult{
 source:PdfAnnotationSource;entries:PdfAnnotationImportItem[];skipped:PdfAnnotationSkipped[];
 truncated:boolean;unscannedPages:number;
}

export const PdfAnnotationPreviewRequestSchema=z.object({paperVersionId:IdSchema,assetSha256:sha,requestId:IdSchema}).strict();
export const PdfAnnotationCancelSchema=z.object({requestId:IdSchema}).strict();
export const AdoptPdfAnnotationsSchema=z.object({source:PdfAnnotationSourceSchema,previewId:z.string().regex(/^pdfap_[a-f0-9]{48}$/),entryIds:z.array(IdSchema).min(1).max(100).refine(v=>new Set(v).size===v.length),confirmed:z.literal(true)}).strict();
export type PdfAnnotationPreviewRequest=z.infer<typeof PdfAnnotationPreviewRequestSchema>;
export type AdoptPdfAnnotationsRequest=z.infer<typeof AdoptPdfAnnotationsSchema>;
export type PdfAnnotationImportFailure={status:'error'|'read_only';code:string;message:string};
export type PdfAnnotationPreviewResult=({status:'preview';previewId:string;expiresAt:number;entries:Array<PdfAnnotationImportItem&{recordId:string;existing:'available'|'active'|'recycled'|'conflict'}>}&Omit<PdfAnnotationParseResult,'entries'>)|{status:'cancelled'}|PdfAnnotationImportFailure;
export type PdfAnnotationAdoptResult={status:'imported'|'already_imported';source:PdfAnnotationSource;records:AnnotationRecord[];newCount:number;existingCount:number}|PdfAnnotationImportFailure;
export interface PdfAnnotationImportApi{
 previewPdfAnnotations(request:PdfAnnotationPreviewRequest):Promise<PdfAnnotationPreviewResult>;
 cancelPdfAnnotations(request:{requestId:string}):Promise<{status:'cancelled'|'idle'}>;
 adoptPdfAnnotations(request:AdoptPdfAnnotationsRequest):Promise<PdfAnnotationAdoptResult>;
}

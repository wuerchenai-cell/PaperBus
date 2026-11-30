import {PackageImportOriginSchema} from './package-import-api';
import{GeneratedFromSchema}from'./generated-html-api';
import{z}from'zod';import{IdSchema,RevisionSchema}from'./workspace';import{ArtifactSourceSchema}from'./paper-artifact-api';
export const HTML_MAX_BYTES=2*1024*1024;
export const PaperHtmlRecordSchema=z.object({schema_version:z.literal('1.0'),package_import:PackageImportOriginSchema.optional(),entity_type:z.literal('paper_html'),id:IdSchema,revision:RevisionSchema,created_at:z.string().datetime({offset:true}),updated_at:z.string().datetime({offset:true}),lifecycle:z.enum(['active','archived','deleted']),title:z.string().min(1).max(300),paper_version_id:IdSchema,asset_sha256:z.string().regex(/^[a-f0-9]{64}$/),original_filename:z.string().min(1).max(300),content_sha256:z.string().regex(/^[a-f0-9]{64}$/),content_bytes:z.number().int().min(1).max(HTML_MAX_BYTES),content_utf8:z.string().min(1).max(HTML_MAX_BYTES),generated_from:GeneratedFromSchema.optional(),generation_requests:z.array(z.object({request_id:IdSchema,request_sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict()).min(1).max(1000).optional(),creation_request_id:IdSchema,registration_fingerprint:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export const HtmlMetadataSchema=PaperHtmlRecordSchema.omit({content_utf8:true});export type PaperHtmlRecord=z.infer<typeof PaperHtmlRecordSchema>;export type HtmlMetadata=z.infer<typeof HtmlMetadataSchema>;
export const ImportPaperHtmlSchema=ArtifactSourceSchema.extend({expectedRevision:RevisionSchema,requestId:IdSchema}).strict();
export const ReadPaperHtmlSchema=ArtifactSourceSchema.extend({htmlId:IdSchema}).strict();
export const HtmlViewSchema=ReadPaperHtmlSchema.extend({viewId:IdSchema,sessionId:IdSchema.optional()}).strict();
export type ImportPaperHtmlRequest=z.infer<typeof ImportPaperHtmlSchema>;export type ReadPaperHtmlRequest=z.infer<typeof ReadPaperHtmlSchema>;export type HtmlViewRequest=z.infer<typeof HtmlViewSchema>;
export type HtmlFailure={status:'error'|'conflict';code:string;message:string};
export type HtmlImportResult={status:'imported'|'existing';artifact:HtmlMetadata;revision:number}|{status:'cancelled'}|HtmlFailure;
export type HtmlList={status:'ready'|'read_only';revision:number;artifacts:HtmlMetadata[];unavailable:{id:string;reason:string}[]}|HtmlFailure;
export type HtmlFrameResult={status:'ready';url:string;token:string;artifact:HtmlMetadata}|HtmlFailure;
export interface PaperHtmlApi{listPaperHtml(source:z.infer<typeof ArtifactSourceSchema>):Promise<HtmlList>;importPaperHtml(request:ImportPaperHtmlRequest):Promise<HtmlImportResult>;openHtmlFrame(request:HtmlViewRequest):Promise<HtmlFrameResult>;closeHtmlFrame(request:{viewId:string;token:string}):Promise<{status:'closed'}|HtmlFailure>}

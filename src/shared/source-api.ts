import{z}from'zod';import{IdSchema}from'./workspace';
export const SourceProvenanceSchema=z.object({version:z.literal(1),format:z.enum(['png','jpeg','txt','md','docx']),source_asset_id:IdSchema,source_sha256:z.string().regex(/^[a-f0-9]{64}$/),original_filename:z.string().min(1).max(255),adapter:z.enum(['paperbus-image-pdf@1','paperbus-text-pdf@1','paperbus-markdown-pdf@1','paperbus-docx-pdf@1']),reading_sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict().refine(p=>p.adapter===({png:'paperbus-image-pdf@1',jpeg:'paperbus-image-pdf@1',txt:'paperbus-text-pdf@1',md:'paperbus-markdown-pdf@1',docx:'paperbus-docx-pdf@1'}[p.format]),'Source adapter does not match its format');
export type SourceProvenance=z.infer<typeof SourceProvenanceSchema>;
export type PaperSourceInfo={status:'ready';format:'png'|'jpeg'|'txt'|'md'|'docx';assetId:string;sha256:string;fileName:string;byteSize:number;adapter:string}|{status:'unavailable';message:string};
export const OriginalSourceRequestSchema=z.object({paperVersionId:IdSchema,expectedSha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export type OriginalSourceRequest=z.infer<typeof OriginalSourceRequestSchema>;
export type OriginalSourceExportResult={status:'saved';file_path:string;bytes:number;sha256:string}|{status:'cancelled'}|{status:'error';code:string;message:string};
export const OriginalSourceExportResultSchema=z.discriminatedUnion('status',[
 z.object({status:z.literal('saved'),file_path:z.string().min(1),bytes:z.number().int().positive().safe(),sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
 z.object({status:z.literal('cancelled')}).strict(),
 z.object({status:z.literal('error'),code:z.string(),message:z.string()}).strict(),
]);
export interface OriginalSourceApi{exportOriginalSource(request:OriginalSourceRequest):Promise<OriginalSourceExportResult>}

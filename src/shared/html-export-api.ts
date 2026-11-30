import{z}from'zod';import{IdSchema,RevisionSchema}from'./workspace';import{ArtifactSourceSchema}from'./paper-artifact-api';
export const ExportHtmlSchema=ArtifactSourceSchema.extend({htmlId:IdSchema,expectedHtmlRevision:RevisionSchema}).strict();export type ExportHtmlRequest=z.infer<typeof ExportHtmlSchema>;
export type ExportHtmlResult={status:'saved';file_path:string;bytes:number;sha256:string;html_id:string;html_revision:number;paper_version_id:string;asset_sha256:string}|{status:'cancelled'}|{status:'error';code:string;message:string};
export interface HtmlExportApi{exportPaperHtml(request:ExportHtmlRequest):Promise<ExportHtmlResult>}
export const ExportHtmlResultSchema=z.discriminatedUnion('status',[
 z.object({status:z.literal('saved'),file_path:z.string().min(1),bytes:z.number().int().positive().safe(),sha256:z.string().regex(/^[a-f0-9]{64}$/),html_id:IdSchema,html_revision:RevisionSchema,paper_version_id:IdSchema,asset_sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
 z.object({status:z.literal('cancelled')}).strict(),
 z.object({status:z.literal('error'),code:z.string(),message:z.string()}).strict(),
]);

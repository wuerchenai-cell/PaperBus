import{z}from'zod';import{IdSchema,RevisionSchema}from'./workspace';import type{ExportLoss}from'../domain/export/note-markdown';
export const ComparisonExportSchema=z.object({viewId:IdSchema,expectedCanvasRevision:RevisionSchema}).strict();
export type ComparisonExportRequest=z.infer<typeof ComparisonExportSchema>;
export type ComparisonExportResult={status:'saved';file_path:string;bytes:number;sha256:string;canvas_revision:number;store_revision:number;paper_version_ids:string[];losses:ExportLoss[]}|{status:'cancelled'}|{status:'error';code:string;message:string};
export interface ComparisonExportApi{exportComparison(request:ComparisonExportRequest):Promise<ComparisonExportResult>}
export const ComparisonExportResultSchema=z.discriminatedUnion('status',[
 z.object({status:z.literal('saved'),file_path:z.string().min(1),bytes:z.number().int().positive().safe(),sha256:z.string().regex(/^[a-f0-9]{64}$/),canvas_revision:RevisionSchema,store_revision:RevisionSchema,paper_version_ids:z.array(IdSchema),losses:z.array(z.object({code:z.string(),path:z.string(),message:z.string()}).strict())}).strict(),
 z.object({status:z.literal('cancelled')}).strict(),
 z.object({status:z.literal('error'),code:z.string(),message:z.string()}).strict(),
]);

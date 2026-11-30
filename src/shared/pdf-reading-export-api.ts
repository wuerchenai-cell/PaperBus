import {z} from 'zod';
import {IdSchema} from './workspace';
export const PdfReadingExportRequestSchema=z.object({paperVersionId:IdSchema,assetSha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export type PdfReadingExportRequest=z.infer<typeof PdfReadingExportRequestSchema>;
export type PdfReadingExportResult=
 |{status:'saved';file_path:string;bytes:number;sha256:string;paper_version_id:string;asset_sha256:string;excerpts:number;personal_annotations?:number;annotations:number;reading_copy:boolean}
 |{status:'cancelled'}|{status:'error';code:string;message:string};
export interface PdfReadingExportApi{exportReadingPdf(request:PdfReadingExportRequest):Promise<PdfReadingExportResult>}
export const PdfReadingExportResultSchema=z.discriminatedUnion('status',[
 z.object({status:z.literal('saved'),file_path:z.string().min(1),bytes:z.number().int().positive().safe(),sha256:z.string().regex(/^[a-f0-9]{64}$/),paper_version_id:IdSchema,asset_sha256:z.string().regex(/^[a-f0-9]{64}$/),excerpts:z.number().int().nonnegative().safe(),personal_annotations:z.number().int().nonnegative().safe().optional(),annotations:z.number().int().nonnegative().safe(),reading_copy:z.boolean()}).strict(),
 z.object({status:z.literal('cancelled')}).strict(),
 z.object({status:z.literal('error'),code:z.string(),message:z.string()}).strict(),
]);

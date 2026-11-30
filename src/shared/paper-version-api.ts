import {z} from 'zod';
import {IdSchema} from './workspace';
import type {PaperAsset} from './workspace-api';
/** Only source identity crosses IPC; the main process chooses the local path. */
export const ImportPaperVersionSchema=z.object({paperVersionId:IdSchema,expectedSha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export type ImportPaperVersionRequest=z.infer<typeof ImportPaperVersionSchema>;
export type ImportPaperVersionResult={status:'imported'|'duplicate';paper:PaperAsset}|{status:'cancelled'}|{status:'error';message:string};
export interface PaperVersionApi {importPaperVersion(request:ImportPaperVersionRequest):Promise<ImportPaperVersionResult>}

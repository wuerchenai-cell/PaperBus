import {AiMapExportOptionsSchema} from './ai-map-exchange';
import type {AiMapTask,AiMapCandidate} from './ai-map-exchange';
import type {AiPaperMapRecord,AdoptAiMapSchema} from './ai-map-canonical';
import type {z} from 'zod';
import type {ArtifactSourceSchema} from './paper-artifact-api';

/** Native chooser owns paths; this contract accepts source identity only. */
export const ExportAiMapTaskSchema=AiMapExportOptionsSchema.omit({createdAt:true}).strict();
export type ExportAiMapTaskRequest=z.infer<typeof ExportAiMapTaskSchema>;
export type AdoptAiMapRequest=z.infer<typeof AdoptAiMapSchema>;
export type AiMapUiFailure={status:'error'|'conflict';code:string;message:string};
export type AiMapUiExportResult={status:'exported';directory:string;request:AiMapTask;taskSha256:string;sourceCommitSha256:string}|{status:'cancelled'}|AiMapUiFailure;
export type AiMapUiPreviewResult={status:'preview';candidate:AiMapCandidate;currentCommitId:string;currentRevision:number;sourceCommitSha256:string;previewToken:string;resultSha256:string;taskSha256:string}|{status:'cancelled'}|AiMapUiFailure;
export type AiMapUiAdoptResult={status:'adopted'|'already_adopted';map:AiPaperMapRecord;storeRevision:number}|AiMapUiFailure;
export interface AiMapUiApi {
 exportAiMapTask(request:ExportAiMapTaskRequest):Promise<AiMapUiExportResult>;
 previewAiMapResult(source:z.infer<typeof ArtifactSourceSchema>):Promise<AiMapUiPreviewResult>;
 adoptAiMap(request:AdoptAiMapRequest):Promise<AiMapUiAdoptResult>;
}

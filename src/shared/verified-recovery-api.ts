import {z} from 'zod';
import type {PackageFailure,PackageSummary,RestorePackageResult} from './research-package-api';
export const VerifiedRecoveryExportSchema=z.object({expectedCommitId:z.string().regex(/^c_[a-f0-9]{32}$/),confirmed:z.literal(true)}).strict();
export const VerifiedRecoveryRestoreSchema=z.object({export_id:z.string().regex(/^[a-f0-9]{32}$/)}).strict();
export type VerifiedRecoveryExportResult={status:'exported';export_id:string;file_path:string;bytes:number;sha256:string;summary:PackageSummary;excluded_state:string[]}|{status:'cancelled'}|PackageFailure;
export interface VerifiedRecoveryApi{
 exportPartialRecovery?():Promise<string|null>;
 exportVerifiedRecovery(request:z.infer<typeof VerifiedRecoveryExportSchema>):Promise<VerifiedRecoveryExportResult>;
 restoreVerifiedRecovery(request:z.infer<typeof VerifiedRecoveryRestoreSchema>):Promise<RestorePackageResult>;
}

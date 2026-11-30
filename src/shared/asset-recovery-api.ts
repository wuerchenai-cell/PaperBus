import {z} from 'zod';
const hash=z.string().regex(/^[a-f0-9]{64}$/);
export const RestoreMissingAssetSchema=z.object({
  commitId:z.string().regex(/^c_[a-f0-9]{32}$/),headSha256:hash,assetSha256:hash,
  kind:z.enum(['pdf','bin']),
}).strict();
export type RestoreMissingAssetRequest=z.infer<typeof RestoreMissingAssetSchema>;
export interface AssetRecoveryGap{
  assetSha256:string;
  kind:'pdf'|'bin';
  bytes:number;
  fileName:string;
  status:'missing'|'mismatch'|'unreadable';
}
export type AssetRecoveryInspection=
 |{status:'ready';commitId:string;headSha256:string;gaps:AssetRecoveryGap[];totalGaps:number}
 |{status:'unavailable';code:string;message:string};
export type RestoreMissingAssetResult=
 |{status:'restored'|'already_present';assetSha256:string;commitId:string}
 |{status:'cancelled'}
 |{status:'error';code:string;message:string};
export interface AssetRecoveryApi{
  inspectAssetRecovery():Promise<AssetRecoveryInspection>;
  restoreMissingAsset(request:RestoreMissingAssetRequest):Promise<RestoreMissingAssetResult>;
}

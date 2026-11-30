import{OfficeExportService}from'./OfficeExportService';
/** 真实宿主绑定：把既有 WorkspaceService 的资产读取接到 office-export，消除占位错误。 */
export interface WorkspaceAssetReader{readAsset(id:string):Promise<Uint8Array>}
export async function openOfficeExportService(vaultRoot:string,workspace:WorkspaceAssetReader):Promise<OfficeExportService>{
 return OfficeExportService.open(vaultRoot,async(id:string)=>{try{return Buffer.from(await workspace.readAsset(id));}catch{return undefined;}});
}
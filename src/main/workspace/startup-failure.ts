export function startupFailureDetails(error:unknown,canRestoreHere=false):string{
 const candidate=(error as any)?.code,code=typeof candidate==='string'&&/^[A-Z0-9_]{1,80}$/.test(candidate)?candidate:'STARTUP_FAILED';
 const recovery=canRestoreHere?'如果有研究包，可在此恢复到新项目后核对。':'如果有研究包，可从其他可打开的项目恢复到新项目后核对。';
 return `PaperBus 未能完整打开项目（${code}）。\n\n原项目文件仍保留。${recovery}\n\n联系维护者时可提供错误码及发生时的操作。`;
}

export {openWorkspaceWithAssetRecovery,createStartupAssetDialogs} from './startup-asset-recovery';

import type {ResearchPackageApi,RestorePackageResult} from '../../shared/research-package-api';
import type {HistoricalRecoveryCandidate} from '../exchange/VerifiedRecoveryPackage';
import {startupFailureDetails} from './startup-failure';

type RecoveryDialogs={
  chooseAction(detail:string):Promise<'restore'|'history'|'partial'|'exit'>;
  chooseOpen(projectPath:string):Promise<boolean>;
  report(message:string):Promise<void>;
};
type LocalHistoryRecovery={
  inspect():Promise<HistoricalRecoveryCandidate|null>;
  confirm(candidate:HistoricalRecoveryCandidate):Promise<boolean>;
  restore(candidate:HistoricalRecoveryCandidate):Promise<RestorePackageResult>;
};

export function partialRecoveryFailure(error:unknown):string{
  const code=(error as NodeJS.ErrnoException).code??(error as Error).message;
  const reasons:Record<string,string>={
    RECOVERY_NO_AUTHENTICATED_INDEX:'找不到能核对来源的提交目录。请使用已有研究包备份。',
    EEXIST:'所选文件已存在，未覆盖。请换一个文件名。',
    EXPORT_INSIDE_VAULT:'请选择受损项目以外的位置。',
    RECOVERY_STATE_CHANGED:'项目在检查后发生变化，请重新选择。',
    RECOVERY_NOTHING_LEFT:'所选记录在预览后均无法读取。',
    PACKAGE_LIMIT_EXCEEDED:'超出单次处理容量，请减少选择或使用已有研究包。',
    ENOSPC:'目标磁盘空间不足，请另选位置。'
  };
  return (reasons[code]??'未能确认导出，请检查目标位置并重试。')+' 原项目保留。';
}

/** Can run before the workbench and all its project services exist. */
export async function offerStartupPackageRecovery(
  error:unknown,
  dialogs:RecoveryDialogs,
  packages:Pick<ResearchPackageApi,'restoreResearchPackage'|'openRestoredProject'>,
  history?:LocalHistoryRecovery,
  partial?:()=>Promise<string|null>,
):Promise<'restored'|'exited'> {
  let detail=startupFailureDetails(error,true);
  for(;;){
    const choice=await dialogs.chooseAction(detail);
    if(choice==='exit')return 'exited';
    if(choice==='partial'){
      if(!partial){detail='当前环境无法逐项导出。可以从研究包或本地历史恢复。';continue;}
      try{const outcome=await partial();if(outcome)detail=outcome;}
      catch(error){
        detail=partialRecoveryFailure(error);
      }
      continue;
    }
    let result:RestorePackageResult;
    if(choice==='history'){
      if(!history)return 'exited';
      let candidate:HistoricalRecoveryCandidate|null;
      try{candidate=await history.inspect();}
      catch{detail='本地历史暂无法读取，原项目保留。可重试或从已有研究包恢复。';continue;}
      if(!candidate){detail='未找到可完整验证的旧提交。可以选择“逐项找回项目资料”逐项导出，或从研究包恢复到新项目。';continue;}
      if(!await history.confirm(candidate))continue;
      result=await history.restore(candidate);
    }else{
      result=await packages.restoreResearchPackage();
    }
    if(result.status==='cancelled')continue;
    if(result.status==='error'){
      detail=result.message+(result.partial_project_path?'\n\n已保留未完成的新目录：'+result.partial_project_path:'');
      continue;
    }
    if(await dialogs.chooseOpen(result.project_path)){
      const opened=await packages.openRestoredProject({restore_id:result.restore_id});
      if(opened.status!=='requested')await dialogs.report(
        '新项目已恢复到 '+result.project_path+'。'+(opened.status==='error'?opened.message:'本次打开已取消。'),
      );
    }
    return 'restored';
  }
}

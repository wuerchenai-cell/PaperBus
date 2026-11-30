import {changeReadingDecision,type ReadingDecisionChoice} from '../../shared/reading-decision';
import type {WorkbenchUiSession} from '../workbench/WorkbenchUiSession';

export async function saveReadingDecision(options:{
  ui:WorkbenchUiSession;
  source:{paperVersionId:string;assetSha256:string};
  value:ReadingDecisionChoice;
  current:()=>boolean;
}):Promise<boolean>{
  const {ui,source,value,current}=options;
  if(!current())return false;
  await ui.start();
  if(!current()||ui.get().status==='read_only')return false;
  if(ui.get().pending&&!await ui.flush())return false;
  if(!current()||ui.get().status!=='ready')return false;
  const records=changeReadingDecision(ui.get().state.reading_decisions,source,value);
  if(!records)return true;
  if(!ui.update({reading_decisions:records}))return false;
  return await ui.flush()&&current();
}

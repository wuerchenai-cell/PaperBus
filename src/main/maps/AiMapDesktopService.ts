import {ExportAiMapTaskSchema,type AiMapUiExportResult,type AiMapUiPreviewResult,type AiMapUiAdoptResult,type AiMapUiFailure} from '../../shared/ai-map-ui-api';
import {ArtifactSourceSchema} from '../../shared/paper-artifact-api';
import {AdoptAiMapSchema} from '../../shared/ai-map-canonical';
import {AiMapFileService} from './AiMapFileService';
import {AiMapAdoptionService} from './AiMapAdoptionService';
type Services={files:Pick<AiMapFileService,'exportTask'|'previewResult'>;adopter:Pick<AiMapAdoptionService,'adopt'>};
type Choosers={chooseParent:()=>Promise<string|null>;chooseResult:()=>Promise<string|null>;acquire:()=>boolean;release:()=>void};
const openServices=async(root:string):Promise<Services>=>{const files=await AiMapFileService.open(root);return{files,adopter:await AiMapAdoptionService.open(root,files)};};
function failure(error:unknown):AiMapUiFailure {
 const code=typeof(error as {code?:unknown})?.code==='string'?(error as {code:string}).code:'AI_MAP_OPERATION_UNCONFIRMED';
 return{status:code==='STALE_REVISION'?'conflict':'error',code,message:code==='STALE_REVISION'?'资料已更新，原候选保留。请重新选择结果预览，再明确保存。':code==='AI_MAP_INVALID_REQUEST'?'请求格式不完整，请检查选择的摘录和任务内容。':'证据图操作尚未完成，原资料和结果文件保留。请保留当前任务重试；如需排查，错误标识：'+code};
}
/** Owns no renderer-selected paths. Lazy loading isolates a bad/future map journal from ordinary reading. */
export class AiMapDesktopService {
 private opened:Promise<Services>|null=null;
 constructor(private readonly root:string,private readonly chooser:Choosers,private readonly open:(root:string)=>Promise<Services>=openServices){}
 private services(){if(!this.opened)this.opened=this.open(this.root).catch(e=>{this.opened=null;throw e;});return this.opened;}
 async exportTask(raw:unknown):Promise<AiMapUiExportResult>{let acquired=false;
  const parsed=ExportAiMapTaskSchema.safeParse(raw);if(!parsed.success)return failure({code:'AI_MAP_INVALID_REQUEST'});
  try{const request=parsed.data;if(!(acquired=this.chooser.acquire()))return{status:'cancelled'};const parent=await this.chooser.chooseParent();if(!parent)return{status:'cancelled'};return await(await this.services()).files.exportTask(request,parent);}
  catch(e){return failure(e);}finally{if(acquired)this.chooser.release();}
 }
 async previewResult(raw:unknown):Promise<AiMapUiPreviewResult>{let acquired=false;
  const parsed=ArtifactSourceSchema.safeParse(raw);if(!parsed.success)return failure({code:'AI_MAP_INVALID_REQUEST'});
  try{const source=parsed.data;if(!(acquired=this.chooser.acquire()))return{status:'cancelled'};const file=await this.chooser.chooseResult();if(!file)return{status:'cancelled'};return{status:'preview',...await(await this.services()).files.previewResult(source,file)};}
  catch(e){return failure(e);}finally{if(acquired)this.chooser.release();}
 }
 async adopt(raw:unknown):Promise<AiMapUiAdoptResult>{const parsed=AdoptAiMapSchema.safeParse(raw);if(!parsed.success)return failure({code:'AI_MAP_INVALID_REQUEST'});try{return await(await this.services()).adopter.adopt(parsed.data);}catch(e){return failure(e);}}
}

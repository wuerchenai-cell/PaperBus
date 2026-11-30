import path from 'node:path';
import {z} from 'zod';
import {createHash} from 'node:crypto';
import {VaultStore} from '../store/VaultStore';
import {atomic,encode} from '../store/storage-io';
import {readBoundedFile} from '../store/bounded-file';
import {IdSchema,assertJson} from '../../shared/workspace';
import {
 WORKBENCH_UI_FILE,WORKBENCH_UI_MAX_BYTES,WorkbenchUiSchema,
 WorkbenchUiEnvelopeSchema,parseWorkbenchUiEnvelope,freshWorkbenchUi,
 type WorkbenchUiLoad,type WorkbenchUiSave,
} from '../../shared/workbench-ui-api';

const Request=z.object({expectedRevision:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),idempotencyKey:IdSchema,state:WorkbenchUiSchema}).strict();
const fingerprint=(raw:unknown)=>createHash('sha256').update(JSON.stringify(raw)).digest('hex');
const sizeError=()=>Object.assign(Error('WORKBENCH_UI_SIZE_LIMIT'),{code:'WORKBENCH_UI_SIZE_LIMIT'});
function checkedEncoding(value:unknown):string{
 const serialized=encode(value);
 if(Buffer.byteLength(serialized)>WORKBENCH_UI_MAX_BYTES)throw sizeError();
 return serialized;
}

/** Existing writer/CAS authority. A successful UI receipt must never publish
 * bytes that the production reader refuses on the next startup. */
export class WorkbenchUiStore{
 private constructor(private readonly vault:VaultStore){}
 static async open(root:string){return new WorkbenchUiStore(await VaultStore.open(root));}

 private async read(){
  try{return parseWorkbenchUiEnvelope(await readBoundedFile(path.join(this.vault.root,WORKBENCH_UI_FILE),WORKBENCH_UI_MAX_BYTES));}
  catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return null;throw error;}
 }

 async load():Promise<WorkbenchUiLoad>{
  try{
   const envelope=await this.read();
   return{status:'ready',revision:envelope?.revision??0,state:envelope?.state??freshWorkbenchUi(),persisted:!!envelope};
  }catch(error){
   const overLimit=(error as NodeJS.ErrnoException).code==='FILE_READ_LIMIT'||(error as Error).message==='WORKBENCH_UI_SIZE_LIMIT';
   return{status:'read_only',...(overLimit?{code:'WORKBENCH_UI_SIZE_LIMIT'}:{}),message:overLimit?'界面恢复文件超过4 MiB安全容量，原文件保留，未清空或裁剪；请保留副本并核对来源。':'工作界面恢复文件损坏或来自更新版本，原文件保留，不能自动覆盖。'};
  }
 }

 async save(raw:unknown):Promise<WorkbenchUiSave>{
  try{
   assertJson(raw);checkedEncoding(raw);
   const request=Request.parse(raw),fp=fingerprint(request);
   return await this.vault.withWriter(async()=>{
    const loaded=await this.load();if(loaded.status!=='ready')return loaded;
    const envelope=await this.read(),past=envelope?.applied.find(row=>row.key===request.idempotencyKey);
    if(past){
     if(past.fingerprint!==fp||JSON.stringify(envelope!.state)!==JSON.stringify(request.state))return{status:'conflict',message:'此请求已使用或其后现场已变化，本地输入保留，请核对已保存现场。',current:loaded};
     return{status:'saved',revision:envelope!.revision,state:envelope!.state,replayed:true};
    }
    if(loaded.revision!==request.expectedRevision)return{status:'conflict',message:'另一窗口已保存不同现场，未覆盖；本地问题和原请求保留。',current:loaded};
    const canonical=await this.vault.readSnapshot();
    if(canonical.recovered)return{status:'read_only',message:'项目处于恢复审查状态，现有输入保留，界面现场未写入。'};
    const next=WorkbenchUiEnvelopeSchema.parse({version:1,revision:loaded.revision+1,state:request.state,applied:[...(envelope?.applied??[]),{key:request.idempotencyKey,fingerprint:fp,revision:loaded.revision+1}].slice(-64)});
    // Budget includes the receipt ledger before opening any temporary file.
    // Never discard task history or bookmarks to make a write succeed.
    const serialized=checkedEncoding(next);
    await atomic(this.vault.root,WORKBENCH_UI_FILE,serialized);
    return{status:'saved',revision:next.revision,state:next.state,replayed:false};
   });
  }catch(error){
   if((error as NodeJS.ErrnoException).code==='WORKBENCH_UI_SIZE_LIMIT')return{status:'error',code:'WORKBENCH_UI_SIZE_LIMIT',message:'界面输入超过4 MiB安全容量，旧恢复文件未覆盖，当前输入保留；请先导出或复制需要的输入，再明确选择保留内容。不会自动删历史或书签。'};
   return{status:'error',message:'界面输入保存回执未确认，本地输入与原请求保留；请重试保存，勿强制退出。'};
  }
 }
}

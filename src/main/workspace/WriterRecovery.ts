import {TextDecoder} from 'node:util';import {z} from 'zod';
import type {WriterRecoveryState,WriterRecoveryResult} from '../../shared/writer-recovery-api';
import {WriterRecoveryRequestSchema} from '../../shared/writer-recovery-api';
import type {VaultStore} from '../store/VaultStore';import {checkedPath} from '../store/storage-io';
import {readBoundedFile} from '../store/bounded-file';import {requirePlainParent} from '../exchange/ResearchPackageStore';
const Owner=z.object({token:z.string().min(1).max(128),pid:z.number().int().positive().max(0x7fffffff)}).strict();
const failure=(error:unknown):{status:'error';code:string;message:string}=>{const code=(error as any)?.code;return{status:'error',code:typeof code==='string'&&/^[A-Z0-9_]{1,80}$/.test(code)?code:'WRITER_RECOVERY_UNAVAILABLE',message:'暂时无法确认安全恢复，当前文件与输入保留。请重新检查；不要手动删除写入记录。'};};
export async function readWriterRecovery(vault:VaultStore):Promise<WriterRecoveryState>{
 try{await requirePlainParent(vault.root);let bytes:Buffer;try{bytes=await readBoundedFile(await checkedPath(vault.root,'.writer.lock'),4096);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return{status:'available'};throw e;}
  const owner=Owner.parse(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
  // This process can briefly own its own writer during normal autosave. That
  // is never an invitation to recover or cancel the operation.
  if(owner.pid===process.pid)return{status:'available'};
  let ownerStopped=false;try{process.kill(owner.pid,0);}catch(e){if((e as NodeJS.ErrnoException).code==='ESRCH')ownerStopped=true;else throw e;}
  return{status:'locked',ownerPid:owner.pid,ownerStopped,expectedToken:owner.token};
 }catch(e){return failure(e);}
}
export async function recoverWriter(vault:VaultStore,raw:unknown):Promise<WriterRecoveryResult>{
 const p=WriterRecoveryRequestSchema.safeParse(raw);if(!p.success)return{status:'error',code:'WRITER_RECOVERY_INVALID',message:'恢复请求未明确确认或格式已变化，未操作原文件。'};
 const state=await readWriterRecovery(vault);if(state.status==='error')return state;
 if(state.status!=='locked'||state.expectedToken!==p.data.expectedToken)return{status:'error',code:'LOCK_OWNER_CHANGED',message:'写入状态已变化，请重新检查；未解除其他运行实例的保护。'};
 if(!state.ownerStopped)return{status:'error',code:'WRITER_STILL_ACTIVE',message:'另一个运行实例仍在使用项目，请等待它正常关闭；当前输入保留。'};
 try{await vault.recoverWriterLock({expected_token:p.data.expectedToken,owner_confirmed_stopped:true});return{status:'recovered'};}catch(e){return failure(e);}
}

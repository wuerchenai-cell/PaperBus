import {checkedExportTarget} from '../export/export-target';
import {publishVerifiedExport} from '../export/export-file-io';
import{z}from'zod';import path from'node:path';
import{VaultStore}from'../store/VaultStore';import{digest,encode,StoreError}from'../store/storage-io';
import{assertJson}from'../../shared/workspace';import{ParseRecoveryIdentitySchema,type ParseRecoveryApi}from'../../shared/parse-recovery-api';import{assertParseRecoveryLinks}from'./ParseRecoveryStore';
// A rescue copy can carry raw input beyond the autosave's 20MiB limit. It has
// no pending command and cannot be imported as an executable proposal.
const Request=z.object({identity:ParseRecoveryIdentitySchema,fields:z.object({offlineJson:z.string().max(64*1024*1024),actionNote:z.string().max(2000)}).strict()}).strict();
type Result=Awaited<ReturnType<ParseRecoveryApi['exportParseRecoveryInput']>>;
export class ParseRecoveryExportService{
 private busy=false;
 constructor(private readonly root:string,private readonly choose:()=>Promise<string|null>){}
 async export(raw:unknown):Promise<Result>{if(this.busy)return{status:'error',code:'PARSE_EXPORT_BUSY',message:'另一个解析输入副本仍在导出，请稍后重试。'};this.busy=true;
  try{assertJson(raw);const request=Request.parse(raw),snapshot=await VaultStore.inspectExisting(this.root);assertParseRecoveryLinks({...request,editVersion:0,pending:null},snapshot);
   const bytes=Buffer.from(encode({format:'paperbus_parse_input_copy',version:1,status:'unsubmitted_input_copy',createdAt:new Date().toISOString(),...request}),'utf8');if(bytes.length>128*1024*1024)throw new StoreError('PARSE_EXPORT_LIMIT');
   const selected=await this.choose();if(selected===null)return{status:'cancelled'};if(!path.isAbsolute(selected)||selected.includes('\0'))throw new StoreError('INVALID_PARSE_EXPORT_PATH');let file:string;try{file=await checkedExportTarget(this.root,path.resolve(selected));}catch(error){if((error as Error).message==='EXPORT_INSIDE_VAULT')throw new StoreError('PARSE_EXPORT_INSIDE_VAULT');throw error;}await publishVerifiedExport(file,bytes,'parse-input');
   return{status:'exported',filePath:file,bytes:bytes.length,sha256:digest(bytes)};
  }catch(e){return{status:'error',code:(e as{code?:string})?.code??'PARSE_INPUT_EXPORT_FAILED',message:'解析输入副本未确认导出。原输入与原文件保持；请选择新文件名或检查目录后重试。'};}
  finally{this.busy=false;}
 }
}

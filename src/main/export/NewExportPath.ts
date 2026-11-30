import type {SaveDialogOptions,SaveDialogReturnValue} from 'electron';
import {lstat} from 'node:fs/promises';
import path from 'node:path';

async function exists(file:string):Promise<boolean> {
 try{await lstat(file);return true;}
 catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return false;throw error;}
}

async function unusedSibling(file:string):Promise<string> {
 const parsed=path.parse(file);
 for(let number=2;number<=1000;number++){
  const candidate=path.join(parsed.dir,parsed.name+' ('+number+')'+parsed.ext);
  if(!await exists(candidate))return candidate;
 }
 throw Object.assign(Error('请选择另一个文件名'),{code:'EXPORT_NAME_UNAVAILABLE'});
}

/** Native filename selection only. Publication still checks paths, current
 * sources and exclusive creation, including a competing write after selection. */
export async function chooseNewExportPath(options:SaveDialogOptions,
 choose:(options:SaveDialogOptions)=>Promise<SaveDialogReturnValue>,
 stillCurrent:()=>boolean=()=>true):Promise<SaveDialogReturnValue> {
 let current={...options,buttonLabel:'保存新文件'};
 for(let attempt=0;attempt<32;attempt++){
  if(!stillCurrent())return{canceled:true,filePath:''};
  const result=await choose(current);
  if(!stillCurrent()||result.canceled||!result.filePath)return{canceled:true,filePath:''};
  if(!path.isAbsolute(result.filePath)||result.filePath.includes('\0'))throw Object.assign(Error('保存位置无效'),{code:'INVALID_EXPORT_PATH'});
  const extension=path.extname(options.defaultPath??'');
  const file=!path.extname(result.filePath)&&extension?result.filePath+extension:result.filePath;
  if(!await exists(file))return{...result,filePath:file};
  current={...options,defaultPath:await unusedSibling(file),title:'已有同名文件，请另存新名称',buttonLabel:'保存新文件'};
 }
 throw Object.assign(Error('请重新选择新的文件名'),{code:'EXPORT_NAME_UNAVAILABLE'});
}

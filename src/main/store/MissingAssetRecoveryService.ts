import {createHash,randomUUID} from 'node:crypto';
import {createWriteStream} from 'node:fs';
import {lstat,link,open,unlink} from 'node:fs/promises';
import path from 'node:path';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {RestoreMissingAssetSchema,type AssetRecoveryGap,type AssetRecoveryInspection,type RestoreMissingAssetResult} from '../../shared/asset-recovery-api';
import {AssetStore,type AssetDescriptor} from './AssetStore';
import {checkedPath,reportCleanupFailure,StoreError} from './storage-io';

type RecoveryAsset=AssetDescriptor&{fileName:string};
export interface AssetRecoverySource{
  root:string;
  readIndex:()=>Promise<{commitId:string;headSha256:string;assets:RecoveryAsset[]}>;
  withWriter:<T>(work:()=>Promise<T>)=>Promise<T>;
}
const kindOf=(asset:AssetDescriptor)=>asset.stored_path.endsWith('.pdf')?'pdf' as const:'bin' as const;
const codeOf=(error:unknown)=>{
  const code=(error as NodeJS.ErrnoException)?.code;
  return typeof code==='string'&&/^[A-Z0-9_]{1,80}$/.test(code)?code:'ASSET_RECOVERY_FAILED';
};

export class MissingAssetRecoveryService{
  private busy=false;
  private readonly store:AssetStore;
  constructor(private readonly source:AssetRecoverySource){this.store=new AssetStore(source.root);}

  private async status(asset:RecoveryAsset):Promise<AssetRecoveryGap['status']|'valid'>{
    try{await this.store.verify(asset);return 'valid';}
    catch(error){
      const code=codeOf(error);
      if(code==='ENOENT')return 'missing';
      if(code==='ASSET_MISMATCH')return 'mismatch';
      return 'unreadable';
    }
  }

  async inspect():Promise<AssetRecoveryInspection>{
    try{
      const index=await this.source.readIndex();
      const gaps:AssetRecoveryGap[]=[];let totalGaps=0;
      for(let offset=0;offset<index.assets.length;offset+=4){
        const assets=index.assets.slice(offset,offset+4);
        const states=await Promise.all(assets.map(asset=>this.status(asset)));
        for(const [i,status]of states.entries()){
          if(status==='valid')continue;
          totalGaps++;
          if(gaps.length>=40)continue;
          const asset=assets[i];
          gaps.push({assetSha256:asset.sha256,kind:kindOf(asset),bytes:asset.byte_size,fileName:asset.fileName,status});
        }
      }
      return {status:'ready',commitId:index.commitId,headSha256:index.headSha256,gaps,totalGaps};
    }catch(error){return {status:'unavailable',code:codeOf(error),message:'当前提交或资料记录无法认证。请保留项目目录，并从已有研究包恢复。'};}
  }

  async restore(raw:unknown,choose:(asset:{fileName:string;kind:'pdf'|'bin'})=>Promise<string|null>,current:()=>boolean=()=>true):Promise<RestoreMissingAssetResult>{
    if(this.busy)return {status:'error',code:'ASSET_RECOVERY_BUSY',message:'已有找回操作正在处理。'};
    this.busy=true;
    let temporary='';
    let temporaryDirectory:{path:string;ino:bigint;dev:bigint}|null=null;
    try{
      const parsed=RestoreMissingAssetSchema.safeParse(raw);
      if(!parsed.success)throw new StoreError('ASSET_RECOVERY_INVALID_REQUEST');
      const request=parsed.data;
      const resolve=async()=>{
        if(!current())throw new StoreError('ASSET_RECOVERY_CHANGED');
        const index=await this.source.readIndex();
        if(index.commitId!==request.commitId||index.headSha256!==request.headSha256||!current())throw new StoreError('ASSET_RECOVERY_CHANGED');
        const asset=index.assets.find(item=>item.sha256===request.assetSha256&&kindOf(item)===request.kind);
        if(!asset)throw new StoreError('ASSET_RECOVERY_NOT_REGISTERED');
        return asset;
      };
      const matched=await resolve();
      const receipt={assetSha256:matched.sha256,commitId:request.commitId};
      const initial=await this.status(matched);
      if(!current())throw new StoreError('ASSET_RECOVERY_CHANGED');
      if(initial==='valid')return {status:'already_present',...receipt};
      if(initial!=='missing')throw new StoreError('ASSET_RECOVERY_TARGET_OCCUPIED');
      const file=await choose({fileName:matched.fileName,kind:request.kind});
      if(file===null)return {status:'cancelled'};
      if(!current())throw new StoreError('ASSET_RECOVERY_CHANGED');
      return await this.source.withWriter<RestoreMissingAssetResult>(async()=>{
        const asset=await resolve();
        const before=await this.status(asset);
        if(!current())throw new StoreError('ASSET_RECOVERY_CHANGED');
        if(before==='valid')return {status:'already_present',...receipt};
        if(before!=='missing')throw new StoreError('ASSET_RECOVERY_TARGET_OCCUPIED');
        const destination=await checkedPath(this.source.root,asset.stored_path);
        const parent=await lstat(path.dirname(destination),{bigint:true});
        if(!parent.isDirectory()||parent.isSymbolicLink())throw new StoreError('ASSET_RECOVERY_UNSAFE_PATH');
        temporary=await checkedPath(this.source.root,'assets/.paperbus-relink-'+randomUUID()+'.tmp');
        temporaryDirectory={path:path.dirname(destination),ino:parent.ino,dev:parent.dev};
        await copyVerifiedSource(file,temporary,asset,current);
        await resolve();
        const now=await lstat(path.dirname(destination),{bigint:true});
        if(!now.isDirectory()||now.isSymbolicLink()||parent.ino!==now.ino||parent.dev!==now.dev||!current())throw new StoreError('ASSET_RECOVERY_CHANGED');
        try{await link(temporary,destination);}
        catch(error){
          if(codeOf(error)==='EEXIST'&&await this.status(asset)==='valid')return {status:'already_present',...receipt};
          throw error;
        }
        await this.store.verify(asset);
        return {status:'restored',...receipt};
      });
    }catch(error){
      const code=codeOf(error);
      const messages:Record<string,string>={
        ASSET_RECOVERY_CHANGED:'当前项目或提交已变化。请重新检查缺失原件。',
        ASSET_RECOVERY_SOURCE_MISMATCH:'所选文件与记录的字节数或摘要不同。请找回当初导入的那份原文件。',
        ASSET_RECOVERY_TARGET_OCCUPIED:'库内位置已有文件或无法读取。请保留它，并从研究包恢复到新项目。',
        WRITER_BUSY:'项目当前有其他保存操作，请等操作结束后再试。',
      };
      return {status:'error',code,message:messages[code]??'原件找回尚未确认。请重新检查完整性。'};
    }finally{
      if(temporary&&temporaryDirectory){
        const directory=temporaryDirectory as {path:string;ino:bigint;dev:bigint};
        try{
          const identity=await lstat(directory.path,{bigint:true});
          if(identity.isDirectory()&&!identity.isSymbolicLink()&&identity.ino===directory.ino&&identity.dev===directory.dev)await unlink(temporary);
        }catch(error){if(codeOf(error)!=='ENOENT')reportCleanupFailure('atomic-temporary-cleanup',error);}
      }
      this.busy=false;
    }
  }
}

async function copyVerifiedSource(file:string,temporary:string,asset:AssetDescriptor,current:()=>boolean){
  if(typeof file!=='string'||!path.isAbsolute(file)||file.includes('\0')||/^[\\/]{2}/.test(file))throw new StoreError('ASSET_RECOVERY_UNSAFE_PATH');
  const leaf=await lstat(file);
  if(!leaf.isFile()||leaf.isSymbolicLink())throw new StoreError('ASSET_RECOVERY_UNSAFE_PATH');
  if(leaf.size!==asset.byte_size)throw new StoreError('ASSET_RECOVERY_SOURCE_MISMATCH');
  const source=await open(file,'r');
  try{
    const before=await source.stat();
    if(!before.isFile()||before.ino!==leaf.ino||before.dev!==leaf.dev||before.size!==asset.byte_size)throw new StoreError('ASSET_RECOVERY_SOURCE_MISMATCH');
    const hash=createHash('sha256');let bytes=0;
    await pipeline(source.createReadStream({autoClose:false}),new Transform({transform(chunk:Buffer,_encoding,done){
      if(!current()){done(new StoreError('ASSET_RECOVERY_CHANGED'));return;}
      bytes+=chunk.length;
      if(bytes>asset.byte_size){done(new StoreError('ASSET_RECOVERY_SOURCE_MISMATCH'));return;}
      hash.update(chunk);done(null,chunk);
    }}),createWriteStream(temporary,{flags:'wx'}));
    const after=await source.stat();
    if(bytes!==asset.byte_size||hash.digest('hex')!==asset.sha256||after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs)throw new StoreError('ASSET_RECOVERY_SOURCE_MISMATCH');
    const output=await open(temporary,'r+');try{await output.sync();}finally{await output.close();}
  }finally{await source.close();}
}

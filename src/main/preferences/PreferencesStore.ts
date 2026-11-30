import {lstat,mkdir,open,readFile,rename,unlink} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {DEFAULT_PREFERENCES,validatePreferencesPatch,type Preferences} from '../../shared/preferences-api';
export class PreferencesStore {
  private readonly directory:string;
  private readonly file:string;
  private tail:Promise<void>=Promise.resolve();
  constructor(vaultRoot:string){this.directory=path.join(vaultRoot,'views');this.file=path.join(this.directory,'preferences.json')}
  private async ensureDirectory(){await mkdir(this.directory,{recursive:true});const s=await lstat(this.directory);if(!s.isDirectory()||s.isSymbolicLink())throw Error('Invalid preference directory')}
  async load():Promise<Preferences>{
    await this.ensureDirectory();
    let data:string;
    try{const s=await lstat(this.file);if(s.isSymbolicLink()||!s.isFile())throw Error('Invalid preference file');if(s.size>65536)return {...DEFAULT_PREFERENCES};data=await readFile(this.file,'utf8')}
    catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return {...DEFAULT_PREFERENCES};throw error}
    try{const parsed=JSON.parse(data);if(!parsed||parsed.version!==1)return {...DEFAULT_PREFERENCES};const {version:_,...patch}=parsed;return {...DEFAULT_PREFERENCES,...validatePreferencesPatch(patch)}}catch{return {...DEFAULT_PREFERENCES}}
  }
  update(input:unknown):Promise<Preferences>{
    let patch;try{patch=validatePreferencesPatch(input)}catch(error){return Promise.reject(error)}
    const result=this.tail.then(async()=>{
      const next:Preferences={...await this.load(),...patch};
      const temporary=path.join(this.directory,`.preferences-${randomUUID()}.tmp`);
      try{const handle=await open(temporary,'wx',0o600);try{await handle.writeFile(JSON.stringify(next,null,2)+'\n','utf8');await handle.sync()}finally{await handle.close()};await rename(temporary,this.file)}
      catch(error){await unlink(temporary).catch(()=>undefined);throw error}
      return {...next};
    });
    this.tail=result.then(()=>undefined,()=>undefined);
    return result;
  }
}

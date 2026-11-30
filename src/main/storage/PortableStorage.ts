import{mkdirSync,lstatSync,readFileSync,openSync,writeFileSync,fsyncSync,closeSync,unlinkSync}from'node:fs';
import path from'node:path';import{createHash,randomUUID}from'node:crypto';
type StoragePath='appData'|'userData'|'temp'|'sessionData'|'crashDumps'|'logs';
export interface PortableApp{getPath(name:'userData'):string;setPath(name:StoragePath,value:string):void;}
/** Check existing ancestors before writes; a lexical child may be a junction to another data root. */
function plainDirectories(directory:string,create=false){
 if(!path.isAbsolute(directory))throw Error('PORTABLE_PATH_NOT_ABSOLUTE');
 const absolute=path.resolve(directory);let cursor=path.parse(absolute).root;
 for(const part of absolute.slice(cursor.length).split(path.sep).filter(Boolean)){
  cursor=path.join(cursor,part);
  let stat;
  try{stat=lstatSync(cursor);}catch(error){
   if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
   if(!create)return;
   try{mkdirSync(cursor);}catch(mkdirError){if((mkdirError as NodeJS.ErrnoException).code!=='EEXIST')throw mkdirError;}
   stat=lstatSync(cursor);
  }
  if(stat.isSymbolicLink())throw Error('PORTABLE_LINK_NOT_ALLOWED');
  if(!stat.isDirectory())throw Error('PORTABLE_PATH_NOT_DIRECTORY');
 }
}
export function planPortableStorage(executable:string,environment:NodeJS.ProcessEnv){
 if(!path.isAbsolute(executable))throw Error('PORTABLE_EXECUTABLE_PATH');const configured=environment.PAPERBUS_DATA_ROOT;if(configured!==undefined&&(!configured||!path.isAbsolute(configured)))throw Error('PORTABLE_DATA_ROOT_NOT_ABSOLUTE');const root=configured?path.resolve(configured):path.join(path.dirname(executable),'PaperBusData'),explicit=environment.PAPERBUS_VAULT;
 if(explicit!==undefined&&(!explicit||!path.isAbsolute(explicit)))throw Error('PORTABLE_PROJECT_PATH');
 const vault=explicit?path.resolve(explicit):path.join(root,'projects','default'),key=createHash('sha256').update(vault.toLowerCase()).digest('hex').slice(0,24),profile=path.join(root,'profiles',key);
 return{root,vault,profile,appData:path.join(profile,'appdata'),userData:path.join(profile,'profile'),temp:path.join(profile,'temp'),cache:path.join(profile,'cache'),localAppData:path.join(profile,'local-appdata')};
}
export function initializePortableStorage(app:PortableApp,environment:NodeJS.ProcessEnv,executable:string){
 const selected={...environment};
 if(selected.PAPERBUS_DATA_ROOT===undefined){const config=path.join(path.dirname(executable),'PaperBus.storage.json');let info;try{info=lstatSync(config);}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  if(info){plainDirectories(path.dirname(config));if(info.isSymbolicLink()||!info.isFile()||info.size>8192)throw Error('PORTABLE_STORAGE_CONFIG_INVALID');const value=JSON.parse(readFileSync(config,'utf8'));if(!value||typeof value!=='object'||Array.isArray(value)||value.version!==1||typeof value.dataRoot!=='string'||Object.keys(value).some(k=>!['version','dataRoot'].includes(k)))throw Error('PORTABLE_STORAGE_CONFIG_INVALID');selected.PAPERBUS_DATA_ROOT=value.dataRoot;}
 }
 const p=planPortableStorage(executable,selected),directories=[p.root,p.appData,p.userData,p.temp,p.cache,p.localAppData];
 // Validate every existing destination before creating any earlier directory or mutating app/env.
 for(const dir of[...directories,p.vault])plainDirectories(dir);
 for(const dir of directories)plainDirectories(dir,true);
 const probe=path.join(p.profile,'.write-check-'+randomUUID());let fd:number|undefined,created=false;
 try{fd=openSync(probe,'wx');created=true;writeFileSync(fd,'PaperBus');fsyncSync(fd);}finally{if(fd!==undefined)closeSync(fd);if(created)unlinkSync(probe);}
 app.setPath('appData',p.appData);app.setPath('userData',p.userData);app.setPath('temp',p.temp);
 environment.PAPERBUS_DATA_ROOT=p.root;environment.PAPERBUS_VAULT=p.vault;environment.TEMP=p.temp;environment.TMP=p.temp;environment.TMPDIR=p.temp;environment.APPDATA=p.appData;environment.LOCALAPPDATA=p.localAppData;environment.XDG_CACHE_HOME=p.cache;
 return p;
}
export function finalizePortableSession(app:PortableApp,p:ReturnType<typeof planPortableStorage>){
 const userData=path.resolve(app.getPath('userData')),relative=path.relative(p.root,userData);if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('PORTABLE_PROFILE_OUTSIDE_DATA_ROOT');
 const crash=path.join(userData,'Crashpad'),logs=path.join(userData,'logs'),directories=[userData,crash,logs];
 for(const dir of directories)plainDirectories(dir);
 for(const dir of directories)plainDirectories(dir,true);
 app.setPath('sessionData',userData);app.setPath('crashDumps',crash);app.setPath('logs',logs);
}

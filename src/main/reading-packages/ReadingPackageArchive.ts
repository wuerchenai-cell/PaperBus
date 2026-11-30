import path from 'node:path';
import {lstat,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import * as zlib from 'node:zlib';
import yauzl from 'yauzl';
import {READING_PACKAGE_LIMITS as limits,RelativeFileSchema,parseReadingManifest,type ReadingPackageManifestV1} from '../../shared/reading-package-api';
import {StoreError} from '../store/storage-io';
import {readBoundedFile} from '../store/bounded-file';
import {requirePlainParent} from '../store/plain-parent';
import {IMAGE_LIMITS,TEXT_LIMITS} from '../../shared/document-limits';
import {DOCX_LIMITS} from '../import/DocxTypes';

export interface PackageReadOptions{signal?:AbortSignal;onProgress?:(completedFiles:number,totalFiles:number)=>void}
export interface PackageFile{bytes:Buffer;sha256:string}
export interface ReadReadingPackage{kind:'directory'|'zip';manifest:ReadingPackageManifestV1;manifestBytes:Buffer;manifestSha256:string;files:Map<string,PackageFile>;ignoredFiles:string[];fingerprint:string}
const sha=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex');
const folded=(s:string)=>s.normalize('NFC').toLowerCase();
function fail(code:string):never{throw new StoreError(code);}
function cancelled(options:PackageReadOptions){if(options.signal?.aborted)fail('PACKAGE_CANCELLED');}
function parseManifest(bytes:Buffer):ReadingPackageManifestV1{
 try{if(bytes.subarray(0,3).equals(Buffer.from([0xef,0xbb,0xbf])))fail('PACKAGE_MANIFEST_INVALID');return parseReadingManifest(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes));}
 catch{fail('PACKAGE_MANIFEST_INVALID');}
}
function checkedName(name:string):string{
 if(!RelativeFileSchema.safeParse(name).success)fail('PACKAGE_UNSAFE_PATH');
 if(name.split('/').some(p=>p.toLowerCase()==='.workbuddy'))fail('PACKAGE_PROHIBITED_PATH');
 return name;
}
function requiredFiles(manifest:ReadingPackageManifestV1):Map<string,{limit:number;hashes:string[]}>{
 const wanted=new Map<string,{limit:number;hashes:string[]}>();
 const add=(name:string,max:number,hash?:string)=>{const row=wanted.get(name)??{limit:max,hashes:[]};row.limit=Math.min(row.limit,max);if(hash)row.hashes.push(hash);wanted.set(name,row);};
 for(const p of manifest.papers){
  const ext=path.posix.extname(p.original).toLowerCase();
  const caps:Record<string,number>={'.pdf':50*1024*1024,'.png':IMAGE_LIMITS.bytes,'.jpg':IMAGE_LIMITS.bytes,'.jpeg':IMAGE_LIMITS.bytes,'.txt':TEXT_LIMITS.bytes,'.md':TEXT_LIMITS.bytes,'.markdown':TEXT_LIMITS.bytes,'.docx':DOCX_LIMITS.bytes};
  if(!Object.hasOwn(caps,ext))fail('UNSUPPORTED_DOCUMENT_FORMAT');add(p.original,caps[ext],p.sha256);
 }
 for(const a of manifest.artifacts)if(a.status==='provided')add(a.file!,a.format==='html_single'?2*1024*1024:a.format==='binary'?limits.expandedBytes:1024*1024,a.sha256);
 return wanted;
}
function result(kind:ReadReadingPackage['kind'],manifest:ReadingPackageManifestV1,manifestBytes:Buffer,files:Map<string,PackageFile>,ignoredFiles:string[],fingerprint:string):ReadReadingPackage{
 return{kind,manifest,manifestBytes,manifestSha256:sha(manifestBytes),files,ignoredFiles:ignoredFiles.sort(),fingerprint};
}
type DirectoryEntry={name:string;size:number;dev:number;ino:number;mtimeMs:number;ctimeMs:number;directory:boolean};
async function readDirectory(root:string,options:PackageReadOptions):Promise<ReadReadingPackage>{
 await requirePlainParent(root);cancelled(options);
 const rootIdentity=await lstat(root);
 // Fail before walking an accidentally selected project/home directory.
 const manifestFile=path.join(root,'manifest.json');let manifestBytes:Buffer;
 try{manifestBytes=await readBoundedFile(manifestFile,limits.manifestBytes);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')fail('PACKAGE_MANIFEST_MISSING');throw e;}
 const manifest=parseManifest(manifestBytes),wanted=requiredFiles(manifest),entries:DirectoryEntry[]=[],names=new Map<string,string>();let total=0,count=0;
 const walk=async(dir:string,prefix=''):Promise<void>=>{
  cancelled(options);for(const d of await readdir(dir,{withFileTypes:true})){
   cancelled(options);const name=checkedName(prefix+d.name),key=folded(name);if(++count>limits.files||names.has(key))fail('PACKAGE_PATH_COLLISION');names.set(key,name);
   const file=path.join(root,...name.split('/')),stat=await lstat(file);if(stat.isSymbolicLink()||(!stat.isDirectory()&&!stat.isFile()))fail('PACKAGE_LINK_NOT_ALLOWED');
   if(!stat.isDirectory()&&(!Number.isSafeInteger(stat.size)||(total+=stat.size)>limits.expandedBytes))fail('PACKAGE_EXPANSION_LIMIT');
   entries.push({name,size:stat.size,dev:stat.dev,ino:stat.ino,mtimeMs:stat.mtimeMs,ctimeMs:stat.ctimeMs,directory:stat.isDirectory()});
   if(stat.isDirectory())await walk(file,name+'/');
  }
 };await walk(root);
 const available=new Map(entries.filter(e=>!e.directory).map(e=>[e.name,e]));
 if(!available.has('manifest.json'))fail('PACKAGE_MANIFEST_MISSING');
 for(const name of wanted.keys())if(!available.has(name))fail('PACKAGE_FILE_MISSING');
 const files=new Map<string,PackageFile>();let completed=0;options.onProgress?.(0,wanted.size);
 for(const[name,rule]of wanted){
  cancelled(options);const file=path.join(root,...name.split('/'));await requirePlainParent(path.dirname(file));
  if(available.get(name)!.size>rule.limit)fail('PACKAGE_FILE_LIMIT');
  const bytes=await readBoundedFile(file,rule.limit),digest=sha(bytes);cancelled(options);
  if(rule.hashes.some(h=>h!==digest))fail('PACKAGE_HASH_MISMATCH');files.set(name,{bytes,sha256:digest});options.onProgress?.(++completed,wanted.size);
 }
 // Recheck directory identities and file metadata so replacement/late writes don't
 // produce a mixed snapshot. The confirmation path must read again and compare fingerprint.
 for(const e of entries){cancelled(options);const current=await lstat(path.join(root,...e.name.split('/')));if(current.isSymbolicLink()||current.ino!==e.ino||current.dev!==e.dev||current.size!==e.size||current.mtimeMs!==e.mtimeMs||current.ctimeMs!==e.ctimeMs)fail('PACKAGE_SOURCE_CHANGED');}
 await requirePlainParent(root);const rootAfter=await lstat(root);if(rootAfter.dev!==rootIdentity.dev||rootAfter.ino!==rootIdentity.ino||rootAfter.mtimeMs!==rootIdentity.mtimeMs||rootAfter.ctimeMs!==rootIdentity.ctimeMs)fail('PACKAGE_SOURCE_CHANGED');
 if(!(await readBoundedFile(manifestFile,limits.manifestBytes)).equals(manifestBytes))fail('PACKAGE_SOURCE_CHANGED');
 const ignored=entries.filter(e=>!e.directory&&e.name!=='manifest.json'&&!wanted.has(e.name)).map(e=>e.name);
 return result('directory',manifest,manifestBytes,files,ignored,sha(JSON.stringify([sha(manifestBytes),[...files].map(([name,f])=>[name,f.sha256]),entries.filter(e=>!e.directory).map(e=>[e.name,e.size]).sort()])));
}
function inspectLocalHeader(bytes:Buffer,entry:yauzl.Entry):{start:number;end:number}{
 const start=entry.relativeOffsetOfLocalHeader;if(!Number.isSafeInteger(start)||start<0||start+30>bytes.length||bytes.readUInt32LE(start)!==0x04034b50)fail('PACKAGE_ZIP_HEADER_MISMATCH');
 const flags=bytes.readUInt16LE(start+6),nameLength=bytes.readUInt16LE(start+26),extraLength=bytes.readUInt16LE(start+28),nameEnd=start+30+nameLength,end=nameEnd+extraLength+entry.compressedSize;
 const rawName=bytes.subarray(start+30,nameEnd);
 if(end>bytes.length||flags!==entry.generalPurposeBitFlag||bytes.readUInt16LE(start+8)!==entry.compressionMethod||!rawName.equals(entry.fileNameRaw)||!rawName.equals(Buffer.from(entry.fileName,'utf8'))||(!(flags&0x800)&&/[^\x00-\x7f]/.test(entry.fileName)))fail('PACKAGE_ZIP_HEADER_MISMATCH');
 if(!(flags&8)&&(bytes.readUInt32LE(start+14)!==entry.crc32||bytes.readUInt32LE(start+18)!==entry.compressedSize||bytes.readUInt32LE(start+22)!==entry.uncompressedSize))fail('PACKAGE_ZIP_HEADER_MISMATCH');
 // JSZip and many normal UTF-8 archives include this optional name field.
 // Accept only when its version, raw-name CRC and decoded name all agree;
 // never let an alternate Unicode name bypass local/central path checks.
 const checkUnicode=(data:Buffer)=>{if(data.length<5||data[0]!==1||data.readUInt32LE(1)!==(zlib as unknown as {crc32:(b:Buffer)=>number}).crc32(rawName))fail('PACKAGE_ZIP_HEADER_MISMATCH');let name:string;try{name=new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(5));}catch{fail('PACKAGE_ZIP_HEADER_MISMATCH');}if(name!==entry.fileName)fail('PACKAGE_ZIP_HEADER_MISMATCH');};
 let unicode=0;for(let p=nameEnd;p<nameEnd+extraLength;){if(p+4>nameEnd+extraLength)fail('PACKAGE_ZIP_HEADER_MISMATCH');const id=bytes.readUInt16LE(p),size=bytes.readUInt16LE(p+2);if(p+4+size>nameEnd+extraLength)fail('PACKAGE_ZIP_HEADER_MISMATCH');if(id===0x7075){if(++unicode>1)fail('PACKAGE_ZIP_HEADER_MISMATCH');checkUnicode(bytes.subarray(p+4,p+4+size));}p+=4+size;}
 unicode=0;for(const field of entry.extraFields)if(field.id===0x7075){if(++unicode>1)fail('PACKAGE_ZIP_HEADER_MISMATCH');checkUnicode(field.data);}
 return{start,end};
}
async function readZip(bytes:Buffer,options:PackageReadOptions):Promise<ReadReadingPackage>{
 cancelled(options);if(bytes.length<22||bytes.length>limits.archiveBytes)fail('PACKAGE_ARCHIVE_LIMIT');
 const zip=await new Promise<yauzl.ZipFile>((resolve,reject)=>yauzl.fromBuffer(bytes,{lazyEntries:true,validateEntrySizes:true,strictFileNames:true,autoClose:false},(e,z)=>e?reject(new StoreError('PACKAGE_ZIP_INVALID')):resolve(z)));
 let zipError:unknown=null;const remember=(e:unknown)=>{zipError=e;};zip.on('error',remember);
 try{
  const entries:yauzl.Entry[]=[],names=new Map<string,{name:string;directory:boolean}>(),ranges:{start:number;end:number}[]=[];let expanded=0;
  await new Promise<void>((resolve,reject)=>{
   const error=(e:unknown)=>{cleanup();reject(e instanceof StoreError?e:new StoreError('PACKAGE_ZIP_INVALID'));},end=()=>{cleanup();resolve();},abort=()=>error(new StoreError('PACKAGE_CANCELLED'));
   const cleanup=()=>{zip.removeListener('entry',entry);zip.removeListener('error',error);zip.removeListener('end',end);options.signal?.removeEventListener('abort',abort);};
   const entry=(e:yauzl.Entry)=>{try{
    cancelled(options);const directory=e.fileName.endsWith('/'),name=checkedName(directory?e.fileName.slice(0,-1):e.fileName),key=folded(name),mode=(e.externalFileAttributes>>>16)&0xf000;
    if(entries.length>=limits.files)fail('PACKAGE_FILE_LIMIT');if(names.has(key))fail('PACKAGE_PATH_COLLISION');
    if((mode!==0&&mode!==(directory?0x4000:0x8000))||(e.externalFileAttributes&0x400))fail('PACKAGE_LINK_NOT_ALLOWED');
    if(e.generalPurposeBitFlag&0x41||![0,8].includes(e.compressionMethod))fail('PACKAGE_ZIP_UNSUPPORTED');
    if(!Number.isSafeInteger(e.uncompressedSize)||!Number.isSafeInteger(e.compressedSize)||e.uncompressedSize<0||e.compressedSize<0||(expanded+=e.uncompressedSize)>limits.expandedBytes)fail('PACKAGE_EXPANSION_LIMIT');
    if(directory&&e.uncompressedSize!==0)fail('PACKAGE_ZIP_INVALID');
    const range=inspectLocalHeader(bytes,e);if(ranges.some(r=>range.start<r.end&&r.start<range.end))fail('PACKAGE_ZIP_HEADER_MISMATCH');ranges.push(range);names.set(key,{name,directory});entries.push(e);zip.readEntry();
   }catch(e){error(e);}};
   zip.on('entry',entry);zip.on('error',error);zip.on('end',end);options.signal?.addEventListener('abort',abort,{once:true});zip.readEntry();
  });
  for(const [key,file]of names)for(const[other]of names)if(!file.directory&&other.startsWith(key+'/'))fail('PACKAGE_PATH_COLLISION');
  const manifestEntry=entries.find(e=>e.fileName==='manifest.json');if(!manifestEntry)fail('PACKAGE_MANIFEST_MISSING');let receivedTotal=0;
  const readEntry=async(entry:yauzl.Entry,max:number,keep=true):Promise<Buffer>=>{
   cancelled(options);if(entry.uncompressedSize>max)fail('PACKAGE_FILE_LIMIT');if(zipError)fail('PACKAGE_ZIP_INVALID');
   return new Promise<Buffer>((resolve,reject)=>zip.openReadStream(entry,(error,stream)=>{
    if(error||!stream){reject(new StoreError('PACKAGE_ZIP_INVALID'));return;}
    const chunks:Buffer[]=[];let count=0,crc=0,done=false;
    const cleanup=()=>options.signal?.removeEventListener('abort',abort);
    const failed=(e:unknown)=>{if(done)return;done=true;cleanup();stream.destroy();reject(e instanceof StoreError?e:new StoreError('PACKAGE_ZIP_INVALID'));};
    const abort=()=>failed(new StoreError('PACKAGE_CANCELLED'));
    options.signal?.addEventListener('abort',abort,{once:true});if(options.signal?.aborted){abort();return;}
    stream.on('error',failed);stream.on('data',(chunk:Buffer)=>{
     if(done)return;count+=chunk.length;receivedTotal+=chunk.length;
     if(count>max||count>entry.uncompressedSize||receivedTotal>limits.expandedBytes){failed(new StoreError('PACKAGE_EXPANSION_LIMIT'));return;}
     crc=(zlib as unknown as {crc32:(b:Buffer,previous:number)=>number}).crc32(chunk,crc);if(keep)chunks.push(chunk);
    });
    stream.on('end',()=>{if(done)return;done=true;cleanup();if(count!==entry.uncompressedSize||crc!==entry.crc32){reject(new StoreError('PACKAGE_ZIP_CHECKSUM_MISMATCH'));return;}resolve(keep?Buffer.concat(chunks,count):Buffer.alloc(0));});
   }));
  };
  const manifestBytes=await readEntry(manifestEntry,limits.manifestBytes),manifest=parseManifest(manifestBytes),wanted=requiredFiles(manifest),files=new Map<string,PackageFile>(),ignored:string[]=[];
  const manifestRule=wanted.get('manifest.json');if(manifestRule){if(manifestBytes.length>manifestRule.limit)fail('PACKAGE_FILE_LIMIT');const digest=sha(manifestBytes);if(manifestRule.hashes.some(h=>h!==digest))fail('PACKAGE_HASH_MISMATCH');files.set('manifest.json',{bytes:manifestBytes,sha256:digest});}
  for(const name of wanted.keys())if(!entries.some(e=>e.fileName===name))fail('PACKAGE_FILE_MISSING');
  let completed=0;options.onProgress?.(0,entries.filter(e=>!e.fileName.endsWith('/')).length);
  for(const entry of entries){
   cancelled(options);if(entry.fileName.endsWith('/'))continue;if(entry===manifestEntry){options.onProgress?.(++completed,entries.filter(e=>!e.fileName.endsWith('/')).length);continue;}
   const rule=wanted.get(entry.fileName),data=await readEntry(entry,rule?.limit??limits.expandedBytes,!!rule);
   if(rule){const digest=sha(data);if(rule.hashes.some(h=>h!==digest))fail('PACKAGE_HASH_MISMATCH');files.set(entry.fileName,{bytes:data,sha256:digest});}else ignored.push(entry.fileName);
   options.onProgress?.(++completed,entries.filter(e=>!e.fileName.endsWith('/')).length);
  }
  cancelled(options);return result('zip',manifest,manifestBytes,new Map([...wanted.keys()].map(name=>[name,files.get(name)!])),ignored,sha(bytes));
 }finally{zip.removeListener('error',remember);zip.close();}
}
/** Main-only bounded reader. Never extracts archives or writes canonical/user files. */
export async function readReadingPackage(source:string,options:PackageReadOptions={}):Promise<ReadReadingPackage>{
 cancelled(options);if(typeof source!=='string'||!path.isAbsolute(source)||/[\u0000-\u001f\u007f]/.test(source)||source.split(/[\\/]/).some(p=>p.toLowerCase()==='.workbuddy'))fail('PACKAGE_INVALID_SOURCE');
 const absolute=path.resolve(source);await requirePlainParent(path.dirname(absolute));const stat=await lstat(absolute);if(stat.isSymbolicLink())fail('PACKAGE_LINK_NOT_ALLOWED');
 if(stat.isDirectory())return readDirectory(absolute,options);
 if(path.extname(absolute).toLowerCase()==='.paperbus')fail('PACKAGE_IS_RESEARCH_BACKUP');
 if(!['.zip','.paperbus-reading'].includes(path.extname(absolute).toLowerCase())||!stat.isFile())fail('PACKAGE_INVALID_SOURCE');
 const bytes=await readBoundedFile(absolute,limits.archiveBytes);cancelled(options);return readZip(bytes,options);
}

import {open} from 'node:fs/promises';
import {atomic,checkedPath,directory} from '../store/storage-io';
import {UiProblemSchema,UiProblemFileSchema,type UiProblem,type UiProblemWriteResult,type UiProblemReadResult} from '../../shared/ui-problem-api';

const FILE='ui-problems.json',LIMIT=65536;
/** Serialized, bounded local metadata. Diagnostic failures never interrupt saves. */
export class UiProblemStore {
 private queue:Promise<void>=Promise.resolve();
 constructor(private readonly root:string){}
 private async load():Promise<UiProblem[]> {
  try {
   const handle=await open(await checkedPath(this.root,FILE),'r');
   try {
    if((await handle.stat()).size>LIMIT)throw Error('UI_DIAGNOSTIC_TOO_LARGE');
    const buffer=Buffer.alloc(LIMIT+1);let offset=0;
    while(offset<buffer.length){const {bytesRead}=await handle.read(buffer,offset,buffer.length-offset,offset);if(!bytesRead)break;offset+=bytesRead;}
    if(offset>LIMIT)throw Error('UI_DIAGNOSTIC_TOO_LARGE');
    return UiProblemFileSchema.parse(JSON.parse(buffer.subarray(0,offset).toString('utf8'))).entries;
   } finally {await handle.close();}
  } catch(error) {if((error as NodeJS.ErrnoException).code==='ENOENT')return[];throw error;}
 }
 async read():Promise<UiProblemReadResult> {
  await this.queue;
  try{return{status:'ready',entries:await this.load()};}
  catch{return{status:'error',code:'UI_DIAGNOSTIC_UNAVAILABLE'};}
 }
 record(raw:unknown):Promise<UiProblemWriteResult> {
  const result=this.queue.then(async():Promise<UiProblemWriteResult>=>{
   const entry=UiProblemSchema.parse(raw);const previous=await this.load();
   const existing=previous.find(item=>item.id===entry.id);
   if(existing){if(JSON.stringify(existing)!==JSON.stringify(entry))throw Error('UI_DIAGNOSTIC_ID_COLLISION');return{status:'saved'};}
   const bytes=JSON.stringify({format:'paperbus-ui-diagnostic-v1',entries:[...previous.slice(-99),entry]})+'\n';
   if(Buffer.byteLength(bytes)>LIMIT)throw Error('UI_DIAGNOSTIC_TOO_LARGE');
   await directory(this.root);await atomic(this.root,FILE,bytes);return{status:'saved'};
  }).catch(():UiProblemWriteResult=>({status:'error',code:'UI_DIAGNOSTIC_UNAVAILABLE'}));
  this.queue=result.then(()=>{});return result;
 }
}

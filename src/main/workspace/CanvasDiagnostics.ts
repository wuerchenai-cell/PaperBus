import{readFile,stat}from'node:fs/promises';
import{atomic,checkedPath,directory}from'../store/storage-io';
import{safeCanvasDiagnostic,type CanvasDiagnostic}from'../../shared/canvas-diagnostic';
/** Best-effort local metadata only. Each file is bounded; business storage never depends on this log. */
export class CanvasDiagnostics{
 private queue:Promise<void>=Promise.resolve();
 private readonly maxBytes:number;
 constructor(private readonly root:string,options:{maxBytes?:number}={}){this.maxBytes=Math.max(512,Math.min(65536,Math.floor(options.maxBytes??65536)));}
 record(value:CanvasDiagnostic):Promise<void>{
  const event=safeCanvasDiagnostic(value);if(!event)return Promise.resolve();
  this.queue=this.queue.then(async()=>{
   const line=JSON.stringify(event)+'\n';if(Buffer.byteLength(line)>this.maxBytes)return;
   await directory(this.root);const file=await checkedPath(this.root,'canvas-save.jsonl');let previous='';
   try{const info=await stat(file);if(info.size<=this.maxBytes)previous=await readFile(file,'utf8');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
   if(Buffer.byteLength(previous)+Buffer.byteLength(line)>this.maxBytes){await atomic(this.root,'canvas-save.previous.jsonl',previous);previous='';}
   await atomic(this.root,'canvas-save.jsonl',previous+line);
  }).catch(()=>{/* No raw errors or business payload in logs; failure remains isolated. */});
  return this.queue;
 }
}

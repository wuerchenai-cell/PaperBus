import{Worker}from'node:worker_threads';import path from'node:path';import{MARKDOWN_LIMITS,type ParsedMarkdown}from'./MarkdownTypes';import{StoreError}from'../store/storage-io';
/** Parsing stays off the app thread; hostile inputs cannot keep the main UI busy forever. */
export async function parseMarkdownInWorker(text:string):Promise<ParsedMarkdown>{
 if(typeof text!=='string'||text.length>MARKDOWN_LIMITS.characters)throw new StoreError('INVALID_MARKDOWN_SOURCE');
 const worker=new Worker(path.join(__dirname,'MarkdownWorker.js'),{workerData:{text},resourceLimits:{maxOldGenerationSizeMb:64,maxYoungGenerationSizeMb:16,stackSizeMb:4}});let timer:ReturnType<typeof setTimeout>|undefined;
 try{return await new Promise<ParsedMarkdown>((resolve,reject)=>{timer=setTimeout(()=>reject(new StoreError('MARKDOWN_PARSE_TIMEOUT')),MARKDOWN_LIMITS.workerMs);worker.once('message',message=>{const result=message?.result;if(message?.status!=='parsed'||typeof result?.html!=='string'||Buffer.byteLength(result.html,'utf8')>MARKDOWN_LIMITS.htmlBytes||!result.warnings||['images','literalHtml','disabledLinks'].some(k=>!Number.isSafeInteger(result.warnings[k])||result.warnings[k]<0))reject(new StoreError('MARKDOWN_PARSE_FAILED'));else resolve(result);});worker.once('error',()=>reject(new StoreError('MARKDOWN_PARSE_FAILED')));worker.once('exit',code=>{if(code!==0)reject(new StoreError('MARKDOWN_PARSE_FAILED'));});});}
 finally{if(timer)clearTimeout(timer);await worker.terminate();worker.removeAllListeners();}
}

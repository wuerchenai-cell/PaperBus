import{parentPort,workerData}from'node:worker_threads';
import{parseMarkdown}from'./MarkdownParser';
if(parentPort){try{if(!workerData||Object.keys(workerData).some(k=>k!=='text')||typeof workerData.text!=='string')throw Error('INVALID_MARKDOWN_SOURCE');parentPort.postMessage({status:'parsed',result:parseMarkdown(workerData.text)});}catch(error){parentPort.postMessage({status:'error',code:(error as{code?:string}).code??'MARKDOWN_PARSE_FAILED'});}finally{parentPort.close();}}

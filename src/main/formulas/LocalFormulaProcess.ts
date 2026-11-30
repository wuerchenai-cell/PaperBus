import {spawn} from 'node:child_process';import path from 'node:path';import {lstat} from 'node:fs/promises';import {directory,digest,StoreError} from '../store/storage-io';
export interface FormulaRunnerInput{bytes:Buffer;sha256:string;requestId:string;signal:AbortSignal}
export type FormulaRunner=(input:FormulaRunnerInput)=>Promise<{latex:string;engine:string;elapsedMs:number}>;
/** Fixed packaged worker and interpreter; no shell, URLs, runtime installation
 * or renderer-chosen executable. Only the selected image crosses stdin. */
export function localFormulaRunner(root:string,scratch:string):FormulaRunner{return async input=>{
 if(input.bytes.length<1||input.bytes.length>20*1024*1024||digest(input.bytes)!==input.sha256)throw new StoreError('FORMULA_SOURCE_MISMATCH');if(input.signal.aborted)throw new StoreError('FORMULA_CANCELLED');
 const python=path.join(root,'runtime','python.exe'),script=path.join(root,'worker.py');try{for(const p of [root,python,script,path.join(root,'models.manifest.json')]){const s=await lstat(p);if(s.isSymbolicLink()||p!==root&&!s.isFile())throw Error('Invalid component');}}catch{throw new StoreError('FORMULA_COMPONENT_UNAVAILABLE');}
 await directory(scratch);const payload=JSON.stringify({version:1,requestId:input.requestId,sha256:input.sha256,imageBase64:input.bytes.toString('base64')});
 return new Promise((resolve,reject)=>{
  const child=spawn(python,['-I','-B',script],{cwd:root,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe'],env:{...process.env,TEMP:scratch,TMP:scratch,PYTHONDONTWRITEBYTECODE:'1',PYTHONPYCACHEPREFIX:path.join(scratch,'pycache'),PYTHONIOENCODING:'utf-8',PYTHONUSERBASE:path.join(scratch,'user'),HF_HOME:path.join(scratch,'hf'),HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',XDG_CACHE_HOME:path.join(scratch,'cache'),OMP_NUM_THREADS:'2',OPENBLAS_NUM_THREADS:'2',MKL_NUM_THREADS:'2'}});
  const out:Buffer[]=[];let outSize=0,errorSize=0,failure:StoreError|null=null,done=false;
  const stop=(code:string)=>{failure??=new StoreError(code);child.kill();},cancel=()=>stop('FORMULA_CANCELLED'),timer=setTimeout(()=>stop('FORMULA_TIMEOUT'),30000);
  const finish=(error?:Error,value?:{latex:string;engine:string;elapsedMs:number})=>{if(done)return;done=true;clearTimeout(timer);input.signal.removeEventListener('abort',cancel);error?reject(error):resolve(value!);};
  input.signal.addEventListener('abort',cancel,{once:true});if(input.signal.aborted)cancel();
  child.stdout.on('data',(b:Buffer)=>{outSize+=b.length;if(outSize>256*1024)stop('FORMULA_OUTPUT_LIMIT');else out.push(b);});child.stderr.on('data',(b:Buffer)=>{errorSize+=b.length;if(errorSize>64*1024)stop('FORMULA_OUTPUT_LIMIT');});child.on('error',()=>finish(new StoreError('FORMULA_PROCESS_UNAVAILABLE')));child.stdin.on('error',()=>stop('FORMULA_PROCESS_FAILED'));
  child.once('close',code=>{if(failure){finish(failure);return;}if(code!==0){finish(new StoreError('FORMULA_PROCESS_FAILED'));return;}try{const r=JSON.parse(Buffer.concat(out).toString('utf8'));if(r.status==='error'&&/^FORMULA_[A-Z_]{1,70}$/.test(r.code))throw new StoreError(r.code);if(r.status!=='recognized'||r.requestId!==input.requestId||r.sha256!==input.sha256||r.verification!=='unreviewed'||typeof r.latex!=='string'||!r.latex.trim()||r.latex.length>20000||typeof r.engine!=='string'||r.engine.length>200||!Number.isFinite(r.elapsedMs)||r.elapsedMs<0)throw new StoreError('FORMULA_OUTPUT_INVALID');finish(undefined,{latex:r.latex,engine:r.engine,elapsedMs:r.elapsedMs});}catch(e){finish(e instanceof StoreError?e:new StoreError('FORMULA_OUTPUT_INVALID'));}});child.stdin.end(payload,'utf8');
 });
};}

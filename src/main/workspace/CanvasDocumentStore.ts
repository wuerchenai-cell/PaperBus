import {readFile} from 'node:fs/promises';
import {TextDecoder} from 'node:util';
import {z} from 'zod';
import {VaultStore} from '../store/VaultStore';
import {atomic,checkedPath,digest,encode,StoreError} from '../store/storage-io';
import {applyViewCommand,parseWorkspace} from '../../domain/workspace/runtime';
import {assertJson,IdSchema,RevisionSchema,type WorkspaceDocument} from '../../shared/workspace';
import type {CanvasLoadResult,CanvasCommitRequest,CanvasCommitResult} from '../../shared/canvas-api';
import {canvasFailure,type CanvasDiagnostic,type CanvasFailureStage} from '../../shared/canvas-diagnostic';
const FILE='views/research-workspace.json';
const RequestSchema=z.object({expectedRevision:RevisionSchema,idempotencyKey:IdSchema,command:z.unknown()}).strict();
type Ledger={key:string;fingerprint:string;revision:number};
interface Envelope{format:number;document:WorkspaceDocument;applied:Ledger[];[key:string]:unknown}
export const freshCanvas=():WorkspaceDocument=>({workspace_id:'ws_research_main',schema_version:1,revision:1,view_instances:[],viewport:{x:24,y:24,zoom:.8},dock_layout:null,presentation:'canvas'});
function stable(value:unknown):unknown{if(Array.isArray(value))return value.map(stable);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,stable(v)]));return value;}
function decode(bytes:string):Envelope{
 const v=JSON.parse(bytes);assertJson(v);
 if(!v||typeof v!=='object'||!Number.isSafeInteger(v.format)||v.format<1||!Array.isArray(v.applied)||v.applied.length>256)throw new StoreError('CANVAS_FILE_INVALID');
 const document=parseWorkspace(v.document),keys=new Set<string>();
 for(const item of v.applied){if(!item||Object.keys(item).some(k=>!['key','fingerprint','revision'].includes(k))||!IdSchema.safeParse(item.key).success||keys.has(item.key)||!/^[a-f0-9]{64}$/.test(item.fingerprint)||!RevisionSchema.safeParse(item.revision).success||item.revision>document.revision)throw new StoreError('CANVAS_LEDGER_INVALID');keys.add(item.key);}
 return{...v,document};
}
interface Options{onDiagnostic?:(event:CanvasDiagnostic)=>void|Promise<void>}
interface Trace{stage:CanvasFailureStage}
/** Layout is a separate document; the existing VaultStore writer guards its CAS across processes. */
export class CanvasDocumentStore{
 /** Only the exact most recently validated bytes are memoized. Every access
  * still checks the path and reads disk, including under the writer lock.
  * This private envelope is never returned directly to a caller. */
 private decoded:{raw:Buffer;envelope:Envelope}|null=null;
 private remember(raw:Buffer,envelope:Envelope){this.decoded=raw.length<=8*1024*1024?{raw,envelope}:null;}
 private constructor(private readonly vault:VaultStore,private readonly options:Options){}
 static async open(root:string,options:Options={}):Promise<CanvasDocumentStore>{return new CanvasDocumentStore(await VaultStore.open(root),options);}
 private async failure(operation:CanvasDiagnostic['operation'],trace:Trace,error:unknown){const result=canvasFailure(operation,trace.stage,error);try{await this.options.onDiagnostic?.(result.diagnostic);}catch{/* Diagnosis must never replace the business result. */}return result;}
 private async read(trace:Trace):Promise<{envelope:Envelope;persisted:boolean}>{
  trace.stage='read';
  const file=await checkedPath(this.vault.root,FILE);
  let raw:Buffer;try{raw=await readFile(file);}catch(error){this.decoded=null;if((error as NodeJS.ErrnoException).code==='ENOENT')return{envelope:{format:1,document:freshCanvas(),applied:[]},persisted:false};throw error;}
  trace.stage='decode';
  if(this.decoded?.raw.equals(raw))return{envelope:this.decoded.envelope,persisted:true};
  // Do not normalize corrupt bytes into a seemingly valid layout. Keep BOM
  // handling identical to JSON.parse rather than silently stripping it.
  this.decoded=null;const envelope=decode(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(raw));this.remember(raw,envelope);return{envelope,persisted:true};
 }
 async load():Promise<CanvasLoadResult>{const trace:Trace={stage:'read'};try{const {envelope,persisted}=await this.read(trace);return{status:envelope.format===1&&envelope.document.schema_version===1?'ready':'read_only',document:structuredClone(envelope.document),persisted,...(envelope.format!==1||envelope.document.schema_version!==1?{message:'此布局来自更新版本，已保留为只读。'}:{})};}catch(error){return{status:'error',document:null,persisted:false,...await this.failure('load',trace,error)};}}
 async commit(raw:CanvasCommitRequest):Promise<CanvasCommitResult>{
  const trace:Trace={stage:'request'};
  try{
   assertJson(raw);if(Buffer.byteLength(encode(raw))>8*1024*1024)throw new StoreError('CANVAS_REQUEST_TOO_LARGE');
   const request=RequestSchema.parse(raw),fingerprint=digest(encode(stable(request)));
   trace.stage='lock';return await this.vault.withWriter(async()=>{
    const {envelope}=await this.read(trace),document=envelope.document;
    if(envelope.format!==1||document.schema_version!==1)return{status:'read_only',document:structuredClone(document),message:'此布局格式只读，原文件未改。'};
    const known=envelope.applied.find(item=>item.key===request.idempotencyKey);
    if(known)return known.fingerprint===fingerprint?{status:'saved',document:structuredClone(document),replayed:true}:{status:'conflict',document:structuredClone(document),code:'IDEMPOTENCY_REUSE',message:'此请求标识已用于其他布局修改，本次修改仍保留。'};
    if(document.revision!==request.expectedRevision)return{status:'conflict',document:structuredClone(document),code:'STALE_CANVAS_REVISION',message:'布局已在另一窗口更新，本次未保存修改仍保留。'};
    trace.stage='apply';const next=applyViewCommand(document,request.command as CanvasCommitRequest['command']);
    const updated:Envelope={...envelope,document:next,applied:[...envelope.applied,{key:request.idempotencyKey,fingerprint,revision:next.revision}].slice(-256)};
    trace.stage='write';const written=encode(updated);await atomic(this.vault.root,FILE,written,{windowsRenameRetries:5});this.remember(Buffer.from(written,'utf8'),updated);trace.stage='release';
    return{status:'saved',document:structuredClone(next)};
   });
  }catch(error){return{status:'error',document:null,...await this.failure('commit',trace,error)};}
 }
}
export {decode as validateCanvasEnvelope};

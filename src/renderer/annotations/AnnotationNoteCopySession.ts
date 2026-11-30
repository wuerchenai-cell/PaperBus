import {AnnotationNoteRequestSchema,type AnnotationApi,type AnnotationNoteRequest,type AnnotationNoteResult} from '../../shared/annotation-api';
import type {NoteRecord} from '../../shared/workspace-api';
type State={busy:boolean;status:'idle'|'saving'|'saved'|'uncertain'|'conflict';request:AnnotationNoteRequest|null;note:NoteRecord|null;message:string};
/** No unsaved text in this operation: it copies an already committed revision.
 * The main process derives a stable operation and note ID from that revision,
 * so replay after restart also reuses the same editable copy. */
export class AnnotationNoteCopySession{
 private state:State={busy:false,status:'idle',request:null,note:null,message:''};private listeners=new Set<()=>void>();private running:Promise<boolean>|null=null;
 constructor(private api:Pick<AnnotationApi,'copyAnnotationNote'>,private timeoutMs=6000){}
 get=()=>this.state;subscribe=(f:()=>void)=>{this.listeners.add(f);return()=>{this.listeners.delete(f);};};private set(p:Partial<State>){this.state={...this.state,...p};for(const f of this.listeners)f();}
 copy(request:AnnotationNoteRequest):Promise<boolean>{if(this.running)return this.running;const parsed=AnnotationNoteRequestSchema.safeParse(request);if(!parsed.success)return Promise.resolve(false);if(this.state.request&&JSON.stringify(parsed.data)!==JSON.stringify(this.state.request)){this.set({message:'上一份笔记副本回执未确认，请先重试原操作；两条批注均保持。'});return Promise.resolve(false);}this.set({request:parsed.data});return this.run();}
 retry(){return this.state.request?this.run():Promise.resolve(false);}
 private run(){return this.running??=(async()=>{const request=this.state.request;if(!request)return false;let timer:ReturnType<typeof setTimeout>|undefined;this.set({busy:true,status:'saving',message:'正在把已保存批注复制成来源笔记…'});try{
  const result:AnnotationNoteResult=await Promise.race([Promise.resolve().then(()=>this.api.copyAnnotationNote(structuredClone(request))),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('ANNOTATION_NOTE_ACK_TIMEOUT')),this.timeoutMs);})]);
  if('note'in result){if(result.source.annotationId!==request.annotationId||result.source.expectedRevision!==request.expectedRevision||result.note.entity_type!=='note'||result.note.lifecycle!=='active')throw Error('ANNOTATION_NOTE_RECEIPT_MISMATCH');this.set({request:null,note:result.note,status:'saved',message:'来源笔记副本已保存。它可独立编辑，原批注与原文保持。'});return true;}
  if(result.status==='conflict'){this.set({request:null,status:'conflict',message:result.message+'（'+result.code+'）'});return false;}
  this.set({status:'uncertain',message:result.message+'（'+result.code+'）'});return false;
 }catch{this.set({status:'uncertain',message:'笔记副本回执未确认。原批注已保存，请重试原操作；不会重复新建或覆盖已存副本，也可到笔记库查看。'});return false;}finally{if(timer)clearTimeout(timer);this.set({busy:false});}})().finally(()=>{this.running=null;});}
}

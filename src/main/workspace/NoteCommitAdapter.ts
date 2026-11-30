import { z } from 'zod';
import { DraftRecordSchema,DraftEnvelopeSchema,IdSchema,RevisionSchema,assertJson,type DraftRecord,type DraftEnvelope } from '../../shared/workspace';
import type { SaveNoteInput,SaveNoteResult } from '../../shared/workspace-api';
/** Structural injection fits the existing WorkspaceService without importing its store or opening another DB. */
export interface ExistingNoteService {saveNote(input:SaveNoteInput):Promise<SaveNoteResult>}
const draftKey=(note:string,view:string,base:number)=>JSON.stringify([note,view,base]);
export class DraftLayer {
 private records=new Map<string,{draft:DraftRecord;generation:number}>();private generation=0;
 private envelope:DraftEnvelope={schema_version:1,revision:1,drafts:[]};
 private requireWritable():void {if(this.envelope.schema_version!==1)throw new Error('unsupported draft envelope retained read-only');if(this.envelope.revision===Number.MAX_SAFE_INTEGER)throw new Error('draft revision exhausted');}
 put(value:DraftRecord):void {this.requireWritable();assertJson(value);const draft=DraftRecordSchema.parse(value);this.records.set(draftKey(draft.note_id,draft.view_id,draft.base_revision),{draft:structuredClone(draft),generation:++this.generation});this.envelope.revision++;}
 get(note:string,view:string,base:number):DraftRecord|undefined {const value=this.records.get(draftKey(note,view,base));return value?structuredClone(value.draft):undefined;}
 all():DraftRecord[]{return [...this.records.values()].map(value=>structuredClone(value.draft));}
 capture(note:string,view:string,base:number):{draft:DraftRecord;generation:number}|undefined {const value=this.records.get(draftKey(note,view,base));return value?structuredClone(value):undefined;}
 acknowledge(note:string,view:string,base:number,generation:number):void {this.requireWritable();const key=draftKey(note,view,base);if(this.records.get(key)?.generation===generation){this.records.delete(key);this.envelope.revision++;}}
 toJSON():DraftEnvelope {return DraftEnvelopeSchema.parse({...structuredClone(this.envelope),drafts:this.all()});}
 serialize():string {return JSON.stringify(this.toJSON());}
 static fromJSON(value:unknown):DraftLayer {const raw=typeof value==='string'?JSON.parse(value):value;assertJson(raw);const envelope=DraftEnvelopeSchema.parse(raw),layer=new DraftLayer();layer.envelope=structuredClone(envelope);for(const draft of envelope.drafts)layer.records.set(draftKey(draft.note_id,draft.view_id,draft.base_revision),{draft:structuredClone(draft),generation:++layer.generation});return layer;}
}
const SubmitSchema=z.object({note_id:IdSchema,view_id:IdSchema,expectedRevision:RevisionSchema,idempotencyKey:IdSchema,title:z.string().max(300)}).strict();
export type SubmitNoteInput=z.infer<typeof SubmitSchema>;
export class NoteCommitAdapter {
 constructor(private readonly service:ExistingNoteService,private readonly layer:DraftLayer){}
 async submit(raw:SubmitNoteInput):Promise<SaveNoteResult> {
  try {
   assertJson(raw);const input=SubmitSchema.parse(raw),captured=this.layer.capture(input.note_id,input.view_id,input.expectedRevision);
   if(!captured)return{status:'error',message:'没有对应修订的草稿；请保留编辑并检查版本。'};
   if(captured.draft.idempotency_key&&captured.draft.idempotency_key!==input.idempotencyKey)return{status:'conflict',message:'幂等键与草稿不匹配；草稿已保留。'};
   const submitted:SaveNoteInput={noteId:input.note_id,title:input.title,body:structuredClone(captured.draft.body),expectedRevision:input.expectedRevision,idempotencyKey:input.idempotencyKey};
   const result=await this.service.saveNote(submitted);
   if(result.status==='saved'){
    if(!result.note||result.note.entity_type!=='note'||result.note.title!==submitted.title||result.note.id!==input.note_id||result.note.revision!==input.expectedRevision+1||JSON.stringify(result.note.body)!==JSON.stringify(submitted.body))return{status:'error',message:'正文提交回执版本或内容不匹配；草稿已保留，需核查权威正文。'};
    this.layer.acknowledge(input.note_id,input.view_id,input.expectedRevision,captured.generation);
   }
   return structuredClone(result);
  } catch{return{status:'error',message:'保存失败；草稿已保留，可使用原幂等键重试。'};}
 }
}

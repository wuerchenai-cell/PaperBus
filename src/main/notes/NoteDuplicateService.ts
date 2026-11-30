import{NoteDuplicateSchema,type NoteDuplicateResult}from'../../shared/note-duplicate-api';import type{NoteRecord}from'../../shared/workspace-api';import{assertJson}from'../../shared/workspace';import{VaultStore,type Entity}from'../store/VaultStore';import{CommandService}from'../store/CommandService';import{entityValidator}from'../store/EntityValidator';import{digest,encode,StoreError}from'../store/storage-io';import{validateBody}from'../../domain/notes/NoteService';
/** A new canonical standalone note, not another view or a second source of truth. */
export class NoteDuplicateService{
 private readonly commands:CommandService;private readonly valid:(v:unknown)=>boolean;
 private constructor(private readonly vault:VaultStore,schema:Record<string,unknown>){this.commands=new CommandService(vault,schema);this.valid=entityValidator(schema);}
 static async open(root:string,schema:Record<string,unknown>){return new NoteDuplicateService(await VaultStore.open(root),schema);}
 private supported(note:Entity|undefined):note is Entity{if(!note||note.entity_type!=='note'||note.lifecycle!=='active')throw new StoreError('COPY_NOTE_MISSING');if(!this.valid(note)||!validateBody(note.body).ok)throw new StoreError('COPY_BODY_READ_ONLY');return true;}
 async copy(raw:unknown):Promise<NoteDuplicateResult>{try{
  assertJson(raw);const request=NoteDuplicateSchema.parse(raw),operation='note_copy_'+digest(request.requestId),id='n_copy_'+digest(encode(request)).slice(0,32),timestamp=new Date().toISOString(),source={noteId:request.sourceNoteId,revision:request.expectedRevision};
  for(let attempt=0;attempt<3;attempt++){
   const state=await this.vault.readSnapshot();if(state.recovered)throw new StoreError('COPY_RECOVERY_READ_ONLY');const known=state.commit.ledger[operation];
   if(known){if(known.receipt.status!=='applied'||!known.receipt.affected_entity_ids.includes(id))return{status:'conflict',code:'COPY_REQUEST_REUSED',message:'此请求标识已用于其他副本；原稿保持，请核对已有结果。'};const note=state.entities[id];this.supported(note);return{status:'already_copied',note:structuredClone(note)as NoteRecord,source};}
   const original=state.entities[request.sourceNoteId];this.supported(original);if(original.revision!==request.expectedRevision)return{status:'conflict',code:'COPY_SOURCE_CHANGED',message:'原笔记已在其他窗口修改，未复制。请读取最新已提交记录后重新操作。'};
   const sourceReference=state.objects[original.id];if(!sourceReference||sourceReference.revision!==original.revision)throw new StoreError('COPY_SOURCE_UNAVAILABLE');
   const copied_from={version:1,note_id:original.id,note_revision:original.revision,source_commit_id:state.commit_id,note_object_sha256:sourceReference.sha256};
   const note={copied_from,schema_version:'1.0',entity_type:'note',id,revision:1,created_at:timestamp,updated_at:timestamp,lifecycle:'active',title:request.title,note_scope:'standalone',body:structuredClone(original.body)};
   if(!this.valid(note))throw new StoreError('COPY_BODY_READ_ONLY');const receipt=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:operation,entities:[note]});
   if(receipt.status==='applied'){
    // Identical timestamps can make the command itself replay its applied receipt.
    // Refresh after acknowledgement so a later copy edit is not returned as revision one.
    const latest=await this.vault.readSnapshot();if(latest.recovered)throw new StoreError('COPY_RECOVERY_READ_ONLY');const current=latest.entities[id];this.supported(current);return{status:'copied',note:structuredClone(current)as NoteRecord,source};
   }
   if(receipt.error_code==='STALE_REVISION'||receipt.error_code==='IDEMPOTENCY_REUSE')continue;
   return{status:'error',code:receipt.error_code??'COPY_WRITE_FAILED',message:'副本创建尚未确认；原笔记未改，请保留同一请求后重试。'};
  }
  return{status:'error',code:'COPY_BUSY',message:'项目正在保存其他修改，副本尚未确认；请使用原请求重试。'};
 }catch(e){const code=(e as{code?:string}).code??'COPY_INVALID_INPUT';return{status:code.endsWith('_READ_ONLY')?'read_only':'error',code,message:code.endsWith('_READ_ONLY')?'正文格式或恢复状态暂只读，原稿保持，未创建新副本。':'复制请求无效或来源不可用，原稿和本地草稿保持。'};}}
}

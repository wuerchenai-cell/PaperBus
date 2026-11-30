import type {AnnotationRecord,AnnotationFailure,AnnotationList,AnnotationSave} from '../../shared/annotation-api';
import {SaveAnnotationSchema} from '../../shared/annotation-api';
import {AnnotationNoteWriter} from './AnnotationNoteWriter';
import {assertJson} from '../../shared/workspace';
import {CommandService} from '../store/CommandService';
import {VaultStore} from '../store/VaultStore';
import {entityValidator} from '../store/EntityValidator';
import {digest,encode,StoreError} from '../store/storage-io';

/** Comments belong to independent canonical records, never evidence verification
 * or view state. Existing ResourceLifecycleService owns recycling/restoration. */
export class AnnotationService{
 private commands:CommandService;
 private valid:(value:unknown)=>boolean;
 constructor(private vault:VaultStore,private schema:Record<string,unknown>){this.commands=new CommandService(vault,schema);this.valid=entityValidator(schema);}
 copyToNote(raw:unknown){return new AnnotationNoteWriter(this.vault,this.schema).copy(raw);}
 private failure(error:unknown):AnnotationFailure{
  const raw=(error as{code?:unknown})?.code,code=typeof raw==='string'&&/^[A-Z0-9_]{1,80}$/.test(raw)?raw:'ANNOTATION_INVALID_INPUT';
  return{status:code.endsWith('READ_ONLY')?'read_only':'error',code,message:code.endsWith('READ_ONLY')?'当前资料只读，批注原稿保持。请核对项目恢复状态。':'批注尚未确认保存。请保留原稿，核对来源与修订后重试原请求。'};
 }
 async list():Promise<AnnotationList>{
  try{const state=await this.vault.readSnapshot();if(state.recovered)throw new StoreError('ANNOTATION_READ_ONLY');
   const items=Object.values(state.entities).filter(e=>e.entity_type==='annotation'&&e.lifecycle==='active');if(items.some(e=>!this.valid(e)))throw new StoreError('ANNOTATION_FORMAT_READ_ONLY');
   return{status:'ready',storeRevision:state.revision,items:structuredClone(items)as AnnotationRecord[]};
  }catch(error){return this.failure(error);}
 }
 async save(raw:unknown):Promise<AnnotationSave>{
  try{
   assertJson(raw);const request=SaveAnnotationSchema.parse(raw);
   const prefix='ann_'+digest(request.requestId).slice(0,24)+'_',key=prefix+digest(encode(request)).slice(0,32);
   const id=request.annotationId??'annotation_'+digest(request.requestId).slice(0,32);
   for(let attempt=0;attempt<4;attempt++){
    const state=await this.vault.readSnapshot();if(state.recovered)throw new StoreError('ANNOTATION_READ_ONLY');const prior=state.entities[id];
    const known=state.commit.ledger[key];
    if(known?.receipt.status==='applied'){
     if(!known.receipt.affected_entity_ids.includes(id)||!prior||prior.entity_type!=='annotation'||!this.valid(prior)||prior.lifecycle!=='active')throw new StoreError('ANNOTATION_REPLAY_READ_ONLY');
     // Return the latest canonical version, with the original applied revision
     // explicit. A late receipt must not silently overwrite another edit.
     return{status:'already_applied',record:structuredClone(prior)as AnnotationRecord,appliedRevision:request.expectedRevision+1,requestId:request.requestId};
    }
    if(Object.keys(state.commit.ledger).some(k=>k.startsWith(prefix)))throw new StoreError('ANNOTATION_REQUEST_REUSE');
    if(prior&&(prior.entity_type!=='annotation'||prior.lifecycle!=='active'||!this.valid(prior)))throw new StoreError('ANNOTATION_TARGET_READ_ONLY');
    if((prior?.revision??0)!==request.expectedRevision)return{status:'conflict',current:prior?structuredClone(prior)as AnnotationRecord:null,message:'这条批注已有其他修订，您的原稿保持。请对照后明确合并，不能自动覆盖。'};
    const now=new Date().toISOString();
    const record={...(prior??{schema_version:'1.0',entity_type:'annotation',id,created_at:now,lifecycle:'active',source_kind:'local_annotation',verification:'unreviewed'}),anchor:structuredClone(request.anchor),kind:request.fields.kind,color:request.fields.color,body_text:request.fields.bodyText,tags:request.fields.tags,revision:request.expectedRevision+1,updated_at:now};
    const receipt=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:key,entities:[record]});
    if(receipt.status==='applied')return{status:'saved',record:structuredClone(record)as AnnotationRecord,appliedRevision:record.revision,requestId:request.requestId};
    if(receipt.error_code==='STALE_REVISION'||receipt.error_code==='IDEMPOTENCY_REUSE')continue;
    throw new StoreError(receipt.error_code??'ANNOTATION_WRITE_FAILED');
   }
   throw new StoreError('ANNOTATION_BUSY');
  }catch(error){return this.failure(error);}
 }
}

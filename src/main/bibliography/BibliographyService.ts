import {citationKeyWarning} from './CitationKeys';
import {CITATION_KEY_CONFLICT} from '../../shared/citation-key';
import type{BibliographyFields,BibliographyRecord,BibliographyReadResult,BibliographySaveResult}from'../../shared/bibliography-api';
import{BibliographyRequestSchema,BibliographySaveSchema,normalizeBibliography}from'../../shared/bibliography-api';
import{assertJson}from'../../shared/workspace';import{VaultStore,type Snapshot,type Entity}from'../store/VaultStore';import{CommandService}from'../store/CommandService';import{entityValidator}from'../store/EntityValidator';import{digest,encode,StoreError}from'../store/storage-io';
/** Bibliography edits share the existing canonical paper entity and writer/CAS path. */
export class BibliographyService{
 private readonly commands:CommandService;private readonly valid:(v:unknown)=>boolean;
 private constructor(private readonly vault:VaultStore,schema:Record<string,unknown>){this.commands=new CommandService(vault,schema);this.valid=entityValidator(schema);}
 static async open(root:string,schema:Record<string,unknown>){return new BibliographyService(await VaultStore.open(root),schema);}
 private target(state:Snapshot,versionId:string):{paper:Entity;record:BibliographyRecord}{
  if(state.recovered)throw new StoreError('BIBLIOGRAPHY_RECOVERY_READ_ONLY');
  const version=state.entities[versionId],paper=version&&state.entities[version.paper_id];
  if(!version||version.entity_type!=='paper_version'||version.lifecycle!=='active'||!paper||paper.entity_type!=='paper'||paper.lifecycle!=='active')throw new StoreError('BIBLIOGRAPHY_MISSING_PAPER');
  if(!this.valid(version)||!this.valid(paper))throw new StoreError('BIBLIOGRAPHY_FUTURE_READ_ONLY');
  let fields:BibliographyFields;try{fields=normalizeBibliography({title:paper.title,authors:paper.authors,year:paper.year??null,venue:paper.venue??null,doi:paper.doi??null,...(paper.bibliography_details?{details:paper.bibliography_details}:{})});}catch{throw new StoreError('BIBLIOGRAPHY_UNSUPPORTED_READ_ONLY');}
  const asset=state.entities[version.asset_id];if(!asset||asset.entity_type!=='asset'||!/^[a-f0-9]{64}$/.test(asset.sha256))throw new StoreError('BIBLIOGRAPHY_MISSING_SOURCE');
  return{paper,record:{paperId:paper.id,paperVersionId:version.id,readingSha256:asset.sha256,revision:paper.revision,fields,verification:'user_recorded_unverified'}};
 }
 private failure(error:unknown):Extract<BibliographyReadResult,{status:'read_only'|'error'}>{const code=(error as{code?:string}).code??'BIBLIOGRAPHY_INVALID_INPUT',readonly=code.endsWith('_READ_ONLY');return{status:readonly?'read_only':'error',code,message:readonly?'当前记录或恢复状态暂不支持修改，原记录保持。':'书目信息尚未保存，请检查字段和论文版本；原记录保持。'};}
 async read(raw:unknown):Promise<BibliographyReadResult>{try{assertJson(raw);const request=BibliographyRequestSchema.parse(raw);const state=await this.vault.readSnapshot(),{paper,record}=this.target(state,request.paperVersionId),warning=citationKeyWarning(paper,state.entities);return{status:'ready',record,...(warning?{citationKeyWarning:warning}:{})};}catch(e){return this.failure(e);}}
 async save(raw:unknown):Promise<BibliographySaveResult>{
  try{
   assertJson(raw);if(Buffer.byteLength(encode(raw))>256*1024)throw new StoreError('BIBLIOGRAPHY_SIZE_LIMIT');const request=BibliographySaveSchema.parse(raw),fields=normalizeBibliography(request.fields),operation='bib_'+digest(encode({paper_version_id:request.paperVersionId,expected_revision:request.expectedRevision,fields})),timestamp=new Date().toISOString();
   for(let attempt=0;attempt<3;attempt++){
    const state=await this.vault.readSnapshot(),{paper,record}=this.target(state,request.paperVersionId),known=state.commit.ledger[operation];
    if(known?.receipt.status==='applied'&&known.receipt.affected_entity_ids.includes(paper.id))return{status:'already_applied',record};
    if(record.revision!==request.expectedRevision)return{status:'conflict',current:record,message:'另一窗口已修改书目信息，您的输入尚未覆盖它；请保留本地稿并核对。'};
    const{details:requestedDetails,...baseFields}=fields,effectiveDetails=Object.hasOwn(request.fields,'details')?requestedDetails:record.fields.details,entity:Entity={...paper,...baseFields,revision:paper.revision+1,updated_at:timestamp};if(effectiveDetails)entity.bibliography_details=effectiveDetails;else delete entity.bibliography_details;const effectiveFields={...baseFields,...(effectiveDetails?{details:effectiveDetails}:{})},receipt=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:operation,entities:[entity]});
    if(receipt.status==='applied')return{status:'saved',record:{...record,revision:entity.revision,fields:effectiveFields}};
    // The same normalized request can overlap another instance before HEAD advances.
    // Its timestamp differs, but the next read must recognize the applied operation.
    if(receipt.error_code==='STALE_REVISION'||receipt.error_code==='IDEMPOTENCY_REUSE')continue;
    return{status:'error',code:receipt.error_code??'BIBLIOGRAPHY_WRITE_FAILED',message:receipt.error_code===CITATION_KEY_CONFLICT?(citationKeyWarning(entity,state.entities)??'引用键已被其他论文使用，请修改后重试；原记录与输入保持。'):'书目信息未确认写入，请保留本地输入并重试。'};
   }
   return{status:'error',code:'BIBLIOGRAPHY_BUSY',message:'项目正在保存其他修改，请保留输入后重试。'};
  }catch(e){return this.failure(e);}
 }
}

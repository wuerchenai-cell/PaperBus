import {VaultStore,type Entity,type Snapshot} from '../store/VaultStore';
import {CommandService} from '../store/CommandService';
import {entityValidator} from '../store/EntityValidator';
import {digest,encode,StoreError} from '../store/storage-io';
import {assertJson} from '../../shared/workspace';
import {SourceAnchorSchema} from '../../shared/evidence-api';
import {EvidenceOutlineSchema,OUTLINE_TEXT_LIMIT,type EvidenceOutlineRequest,type EvidenceOutlineResult} from '../../shared/evidence-outline-api';
import type {VersionedBody} from '../../shared/domain';
import type {NoteRecord} from '../../shared/workspace-api';
import type {AstNode} from '../../domain/notes/NoteService';
import {BODY_AST_FORMAT} from '../../shared/domain';
import {resolveAnchor} from '../../domain/evidence/AnchorService';

const p=(text:string):AstNode=>({node_type:'paragraph',children:text?[{node_type:'text',text}]:[]});
/** Manual organization of direct excerpts. No inference, AI, duplicate note store or asset copy. */
export class EvidenceOutlineService {
 private readonly commands:CommandService;
 private readonly valid:(v:unknown)=>boolean;
 private constructor(private readonly vault:VaultStore,schema:Record<string,unknown>){this.commands=new CommandService(vault,schema);this.valid=entityValidator(schema);}
 static async open(root:string,schema:Record<string,unknown>){return new EvidenceOutlineService(await VaultStore.openExisting(root),schema);}
 private sources(state:Snapshot,request:EvidenceOutlineRequest){
  let total=0;
  return request.sources.map(s=>{
   const e=state.entities[s.evidenceId],v=state.entities[s.paperVersionId],a=v&&state.entities[v.asset_id],paper=v&&state.entities[v.paper_id];
   if(!e||!this.valid(e)||e.entity_type!=='evidence'||e.lifecycle!=='active'||e.source_kind!=='direct_excerpt'||e.verification!=='source_checked'||e.revision!==s.expectedEvidenceRevision||
    !v||v.entity_type!=='paper_version'||v.lifecycle!=='active'||!paper||paper.entity_type!=='paper'||paper.lifecycle!=='active'||!a||a.entity_type!=='asset'||a.lifecycle!=='active'||a.sha256!==s.assetSha256||!Number.isSafeInteger(v.page_count)||v.page_count<1)throw new StoreError('OUTLINE_SOURCE_CHANGED');
   const anchor=SourceAnchorSchema.parse(e.anchor);
   if(resolveAnchor(anchor,{paperVersionId:s.paperVersionId,sha256:s.assetSha256,pageCount:v.page_count}).status!=='resolved')throw new StoreError('OUTLINE_SOURCE_CHANGED');
   total+=anchor.quote.length;if(total>OUTLINE_TEXT_LIMIT)throw new StoreError('OUTLINE_TEXT_LIMIT');
   const name=v.source_provenance?.original_filename??v.original_filename??a.original_filename;
   return {id:e.id,anchor,name:typeof name==='string'?name:'原件'};
  });
 }
 private body(rows:ReturnType<EvidenceOutlineService['sources']>):VersionedBody{
  const children:AstNode[]=[p('以下原文摘录由你选择和排序，尚未形成结论。可修改小标题，在每段下写下自己的理解、条件与待核对点。')];
  rows.forEach((row,i)=>{
   const label=row.name.slice(0,380)+' · 第 '+(row.anchor.page_index+1)+' 页';
   children.push({node_type:'heading',level:2,children:[{node_type:'text',text:(i+1)+'. '+label}]});
   if(row.anchor.quote)children.push({node_type:'blockquote',children:[p(row.anchor.quote)]});
   else children.push(p('区域摘录：需回看原图，未识别文字。'));
   children.push({node_type:'paragraph',children:[{node_type:'evidence_ref',evidence_id:row.id,text:label}]},p('我的理解、适用条件与待核对点：'),p(''));
  });
  return{ast_format:BODY_AST_FORMAT,ast_revision:1,root:{node_type:'doc',children}};
 }
 async create(raw:unknown):Promise<EvidenceOutlineResult>{
  try{
   assertJson(raw);const request=EvidenceOutlineSchema.parse(raw),operation='outline_'+digest(request.requestId),id='n_outline_'+digest(encode(request)).slice(0,32),at=new Date().toISOString();
   for(let attempt=0;attempt<3;attempt++){
    const state=await this.vault.readSnapshot();if(state.recovered)throw new StoreError('OUTLINE_RECOVERY_READ_ONLY');
    if(Object.values(state.entities).some(e=>!this.valid(e)))throw new StoreError('CANONICAL_FORMAT_READ_ONLY');
    const known=state.commit.ledger[operation];
    if(known){
     if(known.receipt.status!=='applied'||!known.receipt.affected_entity_ids.includes(id))throw new StoreError('OUTLINE_REQUEST_REUSED');
     const note=state.entities[id];if(!note||note.entity_type!=='note'||note.lifecycle!=='active'||!this.valid(note))throw new StoreError('OUTLINE_RESULT_UNAVAILABLE');
     // Return the current authority; an edited saved outline is never overwritten by retry.
     return{status:'already_saved',requestId:request.requestId,note:structuredClone(note) as NoteRecord};
    }
    const rows=this.sources(state,request),note:Entity={schema_version:'1.0',entity_type:'note',id,revision:1,created_at:at,updated_at:at,lifecycle:'active',title:request.title,note_scope:'standalone',body:this.body(rows)};
    if(!this.valid(note))throw new StoreError('OUTLINE_BODY_INVALID');
    const receipt=await this.commands.executeGuarded({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:operation,entities:[note]},async current=>{
     try{this.sources(current,request);return null;}catch{return{status:'conflict',code:'OUTLINE_SOURCE_CHANGED'};}
    });
    if(receipt.status==='applied')return{status:'saved',requestId:request.requestId,note:structuredClone(note) as NoteRecord};
    if(['STALE_REVISION','IDEMPOTENCY_REUSE'].includes(receipt.error_code??''))continue;
    throw new StoreError(receipt.error_code??'OUTLINE_WRITE_UNCONFIRMED');
   }
   throw new StoreError('OUTLINE_BUSY');
  }catch(error){
   const candidate=(error as {code?:unknown})?.code,code=typeof candidate==='string'&&/^[A-Z0-9_]{1,80}$/.test(candidate)?candidate:'OUTLINE_INVALID_REQUEST';
   const status=code.endsWith('READ_ONLY')||code==='RECOVERY_REVIEW_REQUIRED'?'read_only':['OUTLINE_SOURCE_CHANGED','OUTLINE_REQUEST_REUSED','OUTLINE_RESULT_UNAVAILABLE'].includes(code)?'conflict':'error';
   const message=code==='OUTLINE_SOURCE_CHANGED'?'所选摘录或原件已变化、未核验或已回收。未创建大纲，请重新核对来源。':code==='OUTLINE_REQUEST_REUSED'?'此请求标识已用于另一组内容，未创建第二份笔记。请核对已有结果。':code==='OUTLINE_RESULT_UNAVAILABLE'?'该请求的大纲已存在但当前被回收或不可用；请先检查回收站，不会重新创建。':code==='OUTLINE_TEXT_LIMIT'?'所选摘录合计超过12万字符，请分组整理；未截断原文，也未创建笔记。':status==='read_only'?'项目格式或恢复状态暂只读，未创建大纲，原资料保持。':code==='OUTLINE_INVALID_REQUEST'?'大纲请求无效，请选择1–30条不同的原文摘录；未创建笔记。':'大纲保存尚未确认，原摘录保持。请保留同一请求后重试，避免重复创建。';
   return{status,code,message};
  }
 }
}

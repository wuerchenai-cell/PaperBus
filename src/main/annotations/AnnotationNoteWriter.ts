import {isDeepStrictEqual} from 'node:util';
import {AnnotationNoteRequestSchema,type AnnotationNoteRequest,type AnnotationNoteResult,type AnnotationRecord} from '../../shared/annotation-api';
import {SourceAnchorSchema} from '../../shared/evidence-api';import {assertJson} from '../../shared/workspace';
import {BODY_AST_FORMAT} from '../../shared/domain';import type {NoteRecord} from '../../shared/workspace-api';
import {bodyFromPlainText,validateBody,type AstNode} from '../../domain/notes/NoteService';
import {VaultStore,type Snapshot,type Entity} from '../store/VaultStore';import {CommandService} from '../store/CommandService';import {entityValidator} from '../store/EntityValidator';import {digest,encode,StoreError} from '../store/storage-io';
const p=(text:string):AstNode=>({node_type:'paragraph',children:[{node_type:'text',text}]});
/** An explicit editable copy, not a live second authority for the annotation.
 * The quotation stays in a distinct unreviewed evidence record. The user's
 * personal comment is never written into that record or marked source_checked. */
export class AnnotationNoteWriter{
 private commands:CommandService;private valid:(v:unknown)=>boolean;
 constructor(private vault:VaultStore,schema:Record<string,unknown>){this.commands=new CommandService(vault,schema);this.valid=entityValidator(schema);}
 private source(state:Snapshot,request:AnnotationNoteRequest){
  const a=state.entities[request.annotationId],version=a&&state.entities[a.anchor?.paper_version_id],asset=version&&state.entities[version.asset_id],paper=version&&state.entities[version.paper_id];
  const anchor=SourceAnchorSchema.safeParse(a?.anchor);
  if(!a||a.entity_type!=='annotation'||a.lifecycle!=='active'||!this.valid(a)||a.source_kind!=='local_annotation'||a.verification!=='unreviewed'||a.revision!==request.expectedRevision||!anchor.success||version?.entity_type!=='paper_version'||version.lifecycle!=='active'||paper?.entity_type!=='paper'||paper.lifecycle!=='active'||asset?.entity_type!=='asset'||asset.lifecycle!=='active'||asset.sha256!==anchor.data.asset_sha256||!Number.isSafeInteger(version.page_count)||anchor.data.page_index>=version.page_count)throw new StoreError('ANNOTATION_NOTE_SOURCE_CHANGED');
  return{annotation:a as AnnotationRecord,anchor:anchor.data,name:String(version.original_filename??asset.original_filename??paper.title??'原文')};
 }
 private existing(state:Snapshot,id:string,evidenceId:string,source:AnnotationNoteRequest,status:'saved'|'already_saved'):AnnotationNoteResult{
  const note=state.entities[id],evidence=state.entities[evidenceId];
  if(!note||note.entity_type!=='note'||note.lifecycle!=='active'||!this.valid(note)||!validateBody(note.body).ok||!evidence||evidence.entity_type!=='evidence'||evidence.lifecycle!=='active'||!this.valid(evidence))throw new StoreError('ANNOTATION_NOTE_RESULT_READ_ONLY');
  return{status,note:structuredClone(note)as NoteRecord,evidenceId,source};
 }
 async copy(raw:unknown):Promise<AnnotationNoteResult>{
  try{
   assertJson(raw);const request=AnnotationNoteRequestSchema.parse(raw),hash=digest(encode(request)),operation='annotation_note_'+hash,id='n_annotation_'+hash.slice(0,32),at=new Date().toISOString();
   for(let attempt=0;attempt<4;attempt++){
    const state=await this.vault.readSnapshot();if(state.recovered)throw new StoreError('ANNOTATION_NOTE_RECOVERY_READ_ONLY');
    const known=state.commit.ledger[operation];
    if(known){
     if(known.receipt.status!=='applied'||!known.receipt.affected_entity_ids.includes(id))throw new StoreError('ANNOTATION_NOTE_REQUEST_REUSE');
     // Resolve the saved reference rather than the current annotation: an ACK
     // can be lost just before another window edits or recycles the original.
     // The original evidence identity is stable for this annotation's immutable
     // anchor, including when the editable note has since removed its citation.
     const annotation=state.entities[request.annotationId];
     if(!annotation?.anchor)throw new StoreError('ANNOTATION_NOTE_RESULT_READ_ONLY');
     const evidenceId='ev_annotation_'+digest(encode({annotationId:request.annotationId,anchor:SourceAnchorSchema.parse(annotation.anchor)})).slice(0,32);
     return this.existing(state,id,evidenceId,request,'already_saved');
    }
    if(state.entities[id])throw new StoreError('ANNOTATION_NOTE_RESULT_READ_ONLY');
    const row=this.source(state,request),a=row.annotation,evidenceId='ev_annotation_'+digest(encode({annotationId:request.annotationId,anchor:row.anchor})).slice(0,32),prior=state.entities[evidenceId];
    if(prior&&(prior.entity_type!=='evidence'||prior.lifecycle!=='active'||prior.source_kind!=='direct_excerpt'||!this.valid(prior)||!isDeepStrictEqual(prior.anchor,a.anchor)))throw new StoreError('ANNOTATION_NOTE_EVIDENCE_READ_ONLY');
    const label=(row.name.slice(0,380)+' · 第 '+(row.anchor.page_index+1)+' 页').slice(0,500);
    const children:AstNode[]=[p(a.pdf_origin?'来自PDF原批注的独立副本 · 原文件作者字段（未核验）：'+(a.pdf_origin.author||'未标注')+'。本地评论可能经过编辑，仍不是论文正文或已核验结论。':'个人批注的独立笔记副本 · 修订 '+a.revision+'。个人理解不代表来源核验，后续批注修改不会自动改写本笔记。'),...(bodyFromPlainText(a.body_text||'这条批注只有标记，没有另写评论。').root.children as AstNode[]),p('标签：'+(a.tags.join('，')||'无')),p('选中原文与出处（引用待核验）：')];
    if(row.anchor.quote)children.push({node_type:'blockquote',children:bodyFromPlainText(row.anchor.quote).root.children as AstNode[]});else children.push(p('原文是框选区域，未进行文字识别；请点击来源回看原图。'));
    children.push({node_type:'paragraph',children:[{node_type:'evidence_ref',evidence_id:evidenceId,text:label}]});
    const body={ast_format:BODY_AST_FORMAT,ast_revision:1,root:{node_type:'doc',children}},title=('批注笔记 · '+(a.body_text.trim().replace(/\s+/g,' ').slice(0,90)||row.name)).slice(0,300);
    const note:Entity={schema_version:'1.0',entity_type:'note',id,revision:1,created_at:at,updated_at:at,lifecycle:'active',note_scope:'paper',paper_version_id:a.anchor.paper_version_id,title,body};
    const evidence:Entity={schema_version:'1.0',entity_type:'evidence',id:evidenceId,revision:1,created_at:at,updated_at:at,lifecycle:'active',source_kind:'direct_excerpt',verification:'unreviewed',anchor:structuredClone(a.anchor)};
    if(!this.valid(note)||!validateBody(body).ok||!this.valid(evidence))throw new StoreError('ANNOTATION_NOTE_INVALID_BODY');
    const receipt=await this.commands.executeGuarded({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:operation,entities:prior?[note]:[evidence,note]},async current=>{try{this.source(current,request);return null;}catch{return{status:'conflict',code:'ANNOTATION_NOTE_SOURCE_CHANGED'};}});
    if(receipt.status==='applied')return this.existing(await this.vault.readSnapshot(),id,evidenceId,request,'saved');
    if(['STALE_REVISION','IDEMPOTENCY_REUSE'].includes(receipt.error_code??''))continue;
    throw new StoreError(receipt.error_code??'ANNOTATION_NOTE_UNCONFIRMED');
   }
   throw new StoreError('ANNOTATION_NOTE_BUSY');
  }catch(error){const raw=(error as{code?:unknown})?.code,code=typeof raw==='string'&&/^[A-Z0-9_]{1,80}$/.test(raw)?raw:'ANNOTATION_NOTE_INVALID_REQUEST';const status=code.endsWith('READ_ONLY')?'read_only':code==='ANNOTATION_NOTE_SOURCE_CHANGED'?'conflict':'error';return{status,code,message:status==='conflict'?'批注或原文修订已变化，未复制。请核对最新已保存批注后再操作。':status==='read_only'?'原副本已回收、当前只读或引用不可用，未覆盖或重复创建；请到笔记库或回收站核对。':'批注笔记保存尚未确认；原批注保持。重试同一条批注修订会重用原操作，不应重新手工复制。'};}
 }
}

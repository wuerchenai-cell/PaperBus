import{isDeepStrictEqual,TextDecoder}from'node:util';
import{ManualAnswerRecordSchema,type ManualAnswerRecord}from'../../shared/manual-answer-api';
import{QuestionSelectionSchema}from'../../shared/evidence-question-api';
import type{Entity,Snapshot}from'../store/VaultStore';
import{digest,encode,StoreError}from'../store/storage-io';
import{assertFrozenCommitAncestor}from'../maps/AiMapHistoricalSource';

function fail():never{throw new StoreError('MANUAL_ANSWER_PROVENANCE_INVALID');}
export function manualAnswerFingerprint(record:Omit<ManualAnswerRecord,'request_sha256'>|ManualAnswerRecord){const{source_commit_id:_,created_at:__,request_sha256:___,...intent}=record as ManualAnswerRecord;return digest(encode(intent));}
export function validManualAnswerEntity(note:Entity):boolean{
 try{
  const r=ManualAnswerRecordSchema.parse(note.manual_answer);
  return (!r.answer_origin||r.answer_origin.paperRefs[0]===r.source.paperVersionId)&&note.entity_type==='note'&&note.note_scope==='paper'&&note.paper_version_id===r.source.paperVersionId&&note.ai_provenance?.request_id===r.request_id&&note.ai_provenance?.result_sha256===r.raw_sha256&&note.ai_provenance?.source_kind==='ai_candidate'&&note.ai_provenance?.verification==='unreviewed'&&
   new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(r.raw_text,'utf8'))===r.raw_text&&digest(Buffer.from(r.raw_text,'utf8'))===r.raw_sha256&&digest(Buffer.from(r.prompt_text,'utf8'))===r.prompt_sha256&&manualAnswerFingerprint(r)===r.request_sha256&&
   (r.mode==='excerpt'?r.context_text==='':Boolean(r.context_text.trim()));
 }catch{return false;}
}
/** The source snapshot is authenticated and is exactly the creation command's parent. */
export async function assertManualAnswerBirth(note:Entity,source:Snapshot,read:(name:string)=>Promise<Buffer|undefined>){
 if(!validManualAnswerEntity(note))fail();const r=note.manual_answer as ManualAnswerRecord,s=r.source;
 if(source.recovered||r.source_commit_id!==source.commit_id||note.revision!==1||note.lifecycle!=='active'||source.objects[note.id]||note.id!=='n_ma_'+digest(r.request_id).slice(0,32))fail();
 const e=source.entities[s.evidenceId],p=source.entities[s.paperVersionId],a=p&&source.entities[p.asset_id];
 if(!e||e.entity_type!=='evidence'||e.lifecycle!=='active'||e.revision!==s.expectedEvidenceRevision||e.anchor?.paper_version_id!==s.paperVersionId||e.anchor?.asset_sha256!==s.assetSha256||!p||p.entity_type!=='paper_version'||p.lifecycle!=='active'||!a||a.entity_type!=='asset'||a.lifecycle!=='active'||a.sha256!==s.assetSha256||digest(encode(e.anchor))!==r.anchor_sha256)fail();
 const a0=e.anchor,actual=QuestionSelectionSchema.parse({page_index:a0.page_index,page_label:a0.page_label,coordinate_space:a0.coordinate_space,rectangles:a0.rectangles,quote:a0.quote});
 if(!isDeepStrictEqual(actual,r.selection)||r.selection.page_index>=p.page_count||(p.source_provenance?.original_filename??p.original_filename??'source.pdf')!==r.file_name)fail();
 const bytes=await read(a.stored_path??`assets/${a.sha256}.pdf`);if(!bytes||bytes.length!==a.byte_size||digest(bytes)!==s.assetSha256)fail();
}
type Version={note:Entity;commitId:string;commitRevision:number};
/** Also rejects a rehashed package that removes/changes provenance in later note revisions. */
export async function assertManualAnswerHistory(versions:Version[],head:Snapshot,read:(name:string)=>Promise<Buffer|undefined>){
 const own=(e:Entity)=>Object.hasOwn(e,'manual_answer'),ids=new Set(versions.filter(v=>own(v.note)).map(v=>v.note.id));
 for(const id of ids){
  const group=versions.filter(v=>v.note.id===id),birth=group.find(v=>v.note.revision===1);
  if(!birth||!group.every(v=>own(v.note)&&isDeepStrictEqual(v.note.manual_answer,birth.note.manual_answer)&&validManualAnswerEntity(v.note)))fail();
  const get=async(name:string,max=32*1024*1024)=>{const b=await read(name);if(!b||b.length>max)fail();return Buffer.from(b!);};
  let birthRaw:Buffer|undefined,sourceRaw:Buffer|undefined;
  await assertFrozenCommitAncestor(head,birth.commitId,async cid=>{const b=await get(`commits/${cid}.json`);if(cid===birth.commitId)birthRaw=b;return b;});
  const containing=birth.commitId===head.commit_id?head.commit:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(birthRaw!)),sourceId=birth.note.manual_answer.source_commit_id;
  if(containing.parent_id!==sourceId)fail();
  await assertFrozenCommitAncestor(head,sourceId,async cid=>{const b=await get(`commits/${cid}.json`);if(cid===sourceId)sourceRaw=b;return b;});
  if(!sourceRaw)fail();const commit=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(sourceRaw!)),entities:Record<string,Entity>=Object.create(null),s=birth.note.manual_answer.source;
  async function entity(id:string){const ref=commit.objects[id];if(!ref||ref.path!==`objects/${id}/r${ref.revision}-${ref.sha256}.json`)fail();const b=await get(ref.path);if(b.length!==ref.bytes||digest(b)!==ref.sha256)fail();const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));if(value.id!==id||value.revision!==ref.revision)fail();entities[id]=value;return value;}
  await entity(s.evidenceId);const p=await entity(s.paperVersionId);await entity(p.asset_id);
  await assertManualAnswerBirth(birth.note,{commit,commit_id:commit.id,revision:commit.revision,objects:commit.objects,entities,recovered:false},name=>get(name,128*1024*1024));
 }
}

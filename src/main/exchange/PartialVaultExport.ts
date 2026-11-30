import path from 'node:path';
import JSZip from 'jszip';
import schema from '../../shared/schemas/entities.schema.json';
import {isSha256,isValidEntityId} from '../../shared/domain';
import type {NoteRecord,PaperAsset} from '../../shared/workspace-api';
import type {EvidenceRecord} from '../../shared/evidence-api';
import {noteLinkTarget} from '../../domain/notes/note-cross-links';
import {noteToMarkdown} from '../../domain/export/note-markdown';
import {checkedExportTarget} from '../export/export-target';
import {publishVerifiedExport,verifyExportFile} from '../export/export-file-io';
import {checkedPath,digest,StoreError} from '../store/storage-io';
import {assetEntityLocation,validAssetLocation} from '../store/asset-location';
import {AssetStore,MAX_ASSET_BYTES} from '../store/AssetStore';
import {readBoundedFile} from '../store/bounded-file';
import {requirePlainParent} from '../store/plain-parent';
import {VaultStore,type Entity} from '../store/VaultStore';
import {PACKAGE_LIMITS} from './ResearchPackage';

type Index=Awaited<ReturnType<typeof VaultStore.partialRecoveryIndex>>;
const entityKinds = new Set(schema.oneOf.map(entry => entry.$ref.split('/').pop()));
type Entry={id:string;revision:number;sha256:string;title:string;kind:string;archived:boolean;deleted:boolean;metadataOnly:boolean};
type Issue={id:string;reason:string};
export interface PartialPreview {
  pointer:Index['pointer'];anchorSha256:string;depth:number;hasParent:boolean;commitId:string;sha256:string;revision:number;items:Entry[];unreadable:Issue[];
}
const clean=(s:unknown)=>typeof s==='string'?s.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,300):'';
const recoveryKey=(item:Entry)=>JSON.stringify([item.id,item.revision,item.sha256]);
function bound(index:Index){
  if(Object.keys(index.objects).length>PACKAGE_LIMITS.files||index.assets.length>PACKAGE_LIMITS.files)throw new StoreError('PACKAGE_LIMIT_EXCEEDED');
}
function assetKey(sha:string,bytes:number,file:string){return JSON.stringify([sha,bytes,file]);}
function descriptors(index:Index){
  return new Set(index.assets.filter(a=>a&&Number.isSafeInteger(a.byte_size)&&a.byte_size>=0&&validAssetLocation(a.sha256,a.stored_path)).map(a=>assetKey(a.sha256,a.byte_size,a.stored_path)));
}
async function readObject(root:string,index:Index,id:string){
  const ref=index.objects[id];
  if(!isValidEntityId(id)||!ref||!isSha256(ref.sha256)||!Number.isSafeInteger(ref.revision)||ref.revision<1||
     !Number.isSafeInteger(ref.bytes)||ref.bytes<=0||ref.path!=='objects/'+id+'/r'+ref.revision+'-'+ref.sha256+'.json')throw new StoreError('INVALID_OBJECT_REFERENCE');
  const raw=await readBoundedFile(await checkedPath(root,ref.path),32*1024*1024,ref.bytes);
  if(digest(raw)!==ref.sha256)throw new StoreError('OBJECT_MISMATCH');
  const entity:Entity=JSON.parse(raw.toString('utf8'));
  if(entity?.id!==id||entity.revision!==ref.revision)throw new StoreError('ENTITY_MISMATCH');
  return {entity,raw,ref};
}
function descriptor(entity:Entity,known:Set<string>){
  const file=assetEntityLocation(entity);
  if(!file||!known.has(assetKey(entity.sha256,entity.byte_size,file))||entity.byte_size>MAX_ASSET_BYTES)throw new StoreError('ASSET_MANIFEST_COVERAGE');
  return {sha256:entity.sha256 as string,byte_size:entity.byte_size as number,stored_path:file};
}
export async function inspectPartialVault(root:string,depth=0):Promise<PartialPreview>{
  root=await requirePlainParent(root);
  const index=await VaultStore.partialRecoveryIndex(root,depth);
  bound(index);
  const known=descriptors(index),assets=new AssetStore(root),items:Entry[]=[],unreadable:Issue[]=[];
  for(const id of Object.keys(index.objects)){
    try{
      const {entity,ref}=await readObject(root,index,id);
      if(!entityKinds.has(entity.entity_type)||!['active','archived','deleted'].includes(entity.lifecycle)){
        unreadable.push({id,reason:'记录类型或生命周期不受当前格式支持'});continue;
      }
      const deleted=entity.lifecycle==='deleted';
      let metadataOnly=false;
      if(entity.entity_type==='asset'){
        metadataOnly=deleted;
        if(!deleted)try{await assets.verify(descriptor(entity,known));}catch{metadataOnly=true;}
      }
      items.push({id,revision:ref.revision,sha256:ref.sha256,kind:entity.entity_type,deleted,metadataOnly,archived:entity.lifecycle==='archived',
        title:clean(entity.title)||clean(entity.original_filename)||clean(entity.name)||clean(entity.notation)||clean(entity.statement)||clean(entity.anchor?.quote)||id});
    }catch{unreadable.push({id:clean(id),reason:'记录或附件未通过校验'});}
  }
  return {pointer:index.pointer,anchorSha256:index.anchorSha256,depth,hasParent:index.hasParent,commitId:index.commitId,revision:index.revision,sha256:index.sha256,items,unreadable};
}
function assertPreview(index:Index,preview:PartialPreview){
  if(index.pointer!==preview.pointer||index.anchorSha256!==preview.anchorSha256||index.commitId!==preview.commitId||index.sha256!==preview.sha256)throw new StoreError('RECOVERY_STATE_CHANGED');
}
function noteReferences(record:Entity):Set<string>{
  const refs=new Set<string>(),stack:unknown[]=[record.body?.root];
  while(stack.length){
    const node=stack.pop() as Entity|undefined;
    if(!node||typeof node!=='object')continue;
    const target=noteLinkTarget(node.href);
    if(target)refs.add(target);
    if(isValidEntityId(node.evidence_id))refs.add(node.evidence_id);
    if(isValidEntityId(node.asset_id))refs.add(node.asset_id);
    else if(isSha256(node.asset_sha256))refs.add(node.asset_sha256);
    if(Array.isArray(node.children))for(const child of node.children)stack.push(child);
  }
  return refs;
}
// Only follow fields that identify canonical records. A matrix dimension or
// cell ID, for example, is local to the matrix and does not name a lost file.
const linkFields=new Set(['paper_id','paper_version_id','asset_id','evidence_id','note_id','goal_id','dossier_id','membership_id','left_membership_id','right_membership_id','entity_id','workspace_id','model_id','implementation_id','symbol_id','left_symbol_id','right_symbol_id','trigger_parse_id','parent_parse_id','artifact_id','package_id','import_id','paper_version_ids','claim_ids','evidence_ids','dossier_ids','source_entity_ids','view_ids','active_view_id']);
function recordReferences(entity:Entity):Set<string>{
  const found=new Set<string>(), stack:unknown[]=[entity];
  while(stack.length){
    const current=stack.pop();
    if(!current||typeof current!=='object')continue;
    if(Array.isArray(current)){for(const part of current)stack.push(part);continue;}
    for(const [key,value] of Object.entries(current)){
      if(linkFields.has(key)){
        for(const id of Array.isArray(value)?value:[value])if(typeof id==='string'&&isValidEntityId(id)&&id!==entity.id)found.add(id);
      }else if(value&&typeof value==='object'&&key!=='body'&&key!=='parameters'&&key!=='layout_snapshot_ref')stack.push(value);
    }
  }
  return found;
}
export async function exportPartialVault(root:string,preview:PartialPreview,selection:readonly string[],chosen:string){
  root=await requirePlainParent(root);
  const file=await checkedExportTarget(root,/\.zip$/i.test(chosen)?chosen:chosen+'.zip');
  const index=await VaultStore.partialRecoveryIndex(root,preview.depth);assertPreview(index,preview);bound(index);
  const selected=new Set(selection),items=preview.items.filter(i=>selected.has(i.id));
  if(!items.length||items.length!==selected.size)throw new StoreError('INVALID_RECOVERY_SELECTION');
  const known=descriptors(index),zip=new JSZip(),saved:{id:string;title:string;revision:number;files:string[];objectSha256:string;attachmentSha256?:string}[]=[];
  const metadataOnly:typeof saved=[],skipped:Issue[]=[],notices:Issue[]=[];
  const notes=new Map<string,NoteRecord>(),evidence:EvidenceRecord[]=[],exportedAssets=new Map<string,Entry>(),assetsByHash=new Map<string,string>();
  const refs=new Map<string,Set<string>>();
  let total=0,fileCount=0;
  function add(name:string,bytes:Buffer|string){
    total+=Buffer.byteLength(bytes);
    if(++fileCount>PACKAGE_LIMITS.files||total>PACKAGE_LIMITS.totalBytes)throw new StoreError('PACKAGE_LIMIT_EXCEEDED');
    zip.file(name,bytes,{date:new Date(2000,0,1),createFolders:false});
  }
  for(const [i,item] of items.entries()){
    const prefix='items/'+String(i+1).padStart(4,'0'),files:string[]=[];
    let partial=item.metadataOnly;
    let object:Awaited<ReturnType<typeof readObject>>,binary:Buffer|undefined,ext='bin';
    try{
      object=await readObject(root,index,item.id);
      const {entity,ref}=object;
      if(recoveryKey(item)!==JSON.stringify([entity.id,ref.revision,ref.sha256])||
         item.kind!==entity.entity_type||!entityKinds.has(item.kind)||entity.lifecycle!==(item.deleted?'deleted':item.archived?'archived':'active'))throw new StoreError('RECOVERY_STATE_CHANGED');
      if(item.kind==='asset'&&!partial)try{
        const asset=descriptor(entity,known);
        binary=await readBoundedFile(await checkedPath(root,asset.stored_path),MAX_ASSET_BYTES,asset.byte_size);
        if(digest(binary)!==asset.sha256)throw new StoreError('ASSET_MISMATCH');
        ext=asset.stored_path.endsWith('.pdf')?'pdf':entity.media_type==='image/png'?'png':entity.media_type==='image/jpeg'?'jpg':'bin';
      }catch{binary=undefined;partial=true;}
    }catch{skipped.push({id:item.id,reason:'预览后记录或附件未通过复核，本项跳过'});continue;}
    const put=(suffix:string,data:Buffer|string)=>{const name=prefix+suffix;add(name,data);files.push(name);};
    put('.json',object.raw);
    if(binary)put('.'+ext,binary);
    const info={id:item.id,title:item.title,kind:item.kind,lifecycle:object.entity.lifecycle,revision:item.revision,files,objectSha256:item.sha256};
    if(partial){
      metadataOnly.push(info);
      notices.push({id:item.id,reason:item.deleted?'已删除原件仅导出记录 JSON。':'仅保存已核对的原件记录 JSON，附件内容未能核验。'});
      continue;
    }
    if(!item.deleted)refs.set(item.id,recordReferences(object.entity));
    if(item.kind==='note'&&!item.deleted){notes.set(item.id,object.entity as NoteRecord);for(const key of noteReferences(object.entity))refs.get(item.id)!.add(key);}
    if(item.kind==='evidence'&&!item.deleted)evidence.push(object.entity as EvidenceRecord);
    if(binary){exportedAssets.set(item.id,item);assetsByHash.set(object.entity.sha256,item.id);}
    saved.push({...info,...(binary?{attachmentSha256:object.entity.sha256 as string}:{})});
  }
  if(!saved.length&&!metadataOnly.length)throw new StoreError('RECOVERY_NOTHING_LEFT');
  const papers=new Map<string,PaperAsset>();
  for(const quote of evidence){
    const anchor=quote.anchor;
    if(!anchor||!isValidEntityId(anchor.paper_version_id)||!isSha256(anchor.asset_sha256)){
      notices.push({id:quote.id,reason:'原始摘录保留，来源锚点无法识别。'});refs.set(quote.id,new Set(['未知来源']));continue;
    }
    let target:string|undefined;
    try{
      const {entity:v}=await readObject(root,index,anchor.paper_version_id);
      if(v.entity_type==='paper_version'&&v.lifecycle!=='deleted'&&assetsByHash.get(anchor.asset_sha256)===v.asset_id){
        const asset=exportedAssets.get(v.asset_id);
        if(asset){target=asset.id;papers.set(v.id,{paperId:v.paper_id,paperVersionId:v.id,assetId:asset.id,sha256:anchor.asset_sha256,fileName:asset.title,pageCount:v.page_count});}
      }
    }catch{ /* The excerpt and its original anchor can still be read. */ }
    refs.set(quote.id,new Set([target??'原文版本 '+anchor.paper_version_id]));
  }
  const written=new Map(saved.map(r=>[r.id,r])),byTitle=new Map(preview.items.map(i=>[i.id,i.title]));
  const parents=new Map<string,Set<string>>(),incomplete=new Set<string>(),queue:string[]=[];
  const mark=(id:string)=>{if(!incomplete.has(id)){incomplete.add(id);queue.push(id);}};
  for(const [id,links] of refs)for(const key of links){
    const ref=assetsByHash.get(key)??key;
    if(!written.has(ref)){
      notices.push({id,reason:'引用未随本次导出：'+(byTitle.get(ref)??ref)});mark(id);
    }else{
      if(!parents.has(ref))parents.set(ref,new Set());
      parents.get(ref)!.add(id);
    }
  }
  for(let i=0;i<queue.length;i++)for(const parent of parents.get(queue[i])??[]){
    if(parent!==queue[i])notices.push({id:parent,reason:'引用资料的来源不完整：'+(byTitle.get(queue[i])??queue[i])});
    mark(parent);
  }
  for(const [id,note] of notes){
    let markdown:string;
    try{const rendered=noteToMarkdown(note,evidence,[...papers.values()]);markdown=rendered.markdown;
      if(rendered.losses.length)notices.push({id,reason:'阅读副本的格式或引用不完整，详见正文末尾。'});}
    catch{notices.push({id,reason:'保留原始笔记 JSON，当前格式无法生成可读副本。'});continue;}
    const row=written.get(id)!,name=row.files[0].replace(/\.json$/,'.md');add(name,markdown);row.files.push(name);
  }
  const report={format:'paperbus-partial-export-v1',commitId:index.commitId,commitSha256:index.sha256,pointer:index.pointer,
    revision:index.revision,selected:items.length,saved,metadataOnly,skipped,unreadableAtInspection:preview.unreadable,notices};
  add('manifest.json',JSON.stringify(report,null,2)+'\n');
  add('恢复说明.txt',['PaperBus 单项恢复','修订 '+index.revision+' · 已保存 '+saved.length+' 项，另有 '+metadataOnly.length+' 份仅含记录的 JSON，共选择 '+items.length+' 项',
    '解压后可打开 Markdown 笔记和原件。JSON 保留所选记录的原始字节和删除状态。只包括该提交中选定的记录；未提交草稿、浏览器登录与执行权限不在其中。此 ZIP 不能作为完整项目导入。摘录与笔记中的来源仍指向原库，请对照原件核实。',
    ...(index.pointer==='HEAD.previous'||index.depth>0?['使用历史修订，之后的修改与删除状态无法确认。']:[]),'',
    ...[...saved,...metadataOnly].map(row=>row.title+'（修订 '+row.revision+'） '+row.files.join('、')),'',
    ...[...preview.unreadable,...skipped,...notices].map(row=>row.id+'：'+row.reason)].join('\r\n'));
  const bytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
  assertPreview(await VaultStore.partialRecoveryIndex(root,preview.depth),preview);
  if(await checkedExportTarget(root,file)!==file)throw new StoreError('RECOVERY_STATE_CHANGED');
  const hash=digest(bytes);
  try{await publishVerifiedExport(file,bytes,'partial-recovery');}
  catch(error){
    // A retry after a lost acknowledgment can reuse only a byte-identical result.
    try{await verifyExportFile(file,bytes.length,hash);}
    catch{throw error;}
  }
  return {file,count:saved.length,metadataOnly:metadataOnly.length,skipped:skipped.length,sha256:hash};
}

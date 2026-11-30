import {SourceAnchorSchema} from '../../../shared/evidence-api';
import type {NoteRecord} from '../../../shared/workspace-api';
import type {Snapshot} from '../../store/VaultStore';
import {digest} from '../../store/storage-io';
import type {ExportSourceRef,ExportDiagnostic} from './types';

/** Resolve IDs against one authenticated snapshot. Never infer page identity
 * from a renderer-supplied label or overwrite the canonical evidence record. */
export function canonicalOfficeSources(state:Snapshot,note:NoteRecord){
  const evidenceIds=new Set<string>();
  const versionIds=new Set<string>();
  const dependencyIds=new Set<string>([note.id]);
  const diagnostics:ExportDiagnostic[]=[];
  const sources:ExportSourceRef[]=[];
  if(note.paper_version_id)versionIds.add(note.paper_version_id);
  function visit(raw:unknown,depth=0):void{
    if(depth>64||!raw||typeof raw!=='object'||Array.isArray(raw))return;
    const n=raw as Record<string,any>;
    if(n.node_type==='evidence_ref'&&typeof n.evidence_id==='string')evidenceIds.add(n.evidence_id);
    if(n.node_type==='image'&&typeof n.asset_id==='string')dependencyIds.add(n.asset_id);
    if(n.node_type==='formula'&&typeof n.attributes?.source_asset_id==='string')dependencyIds.add(n.attributes.source_asset_id);
    if(n.node_type==='blockquote'&&typeof n.attributes?.source_note_id==='string')dependencyIds.add(n.attributes.source_note_id);
    if(Array.isArray(n.children))for(const child of n.children)visit(child,depth+1);
  }
  visit(note.body.root);
  for(const id of evidenceIds){
    dependencyIds.add(id);
    const e=state.entities[id];
    const parsed=e?.entity_type==='evidence'?SourceAnchorSchema.safeParse(e.anchor):null;
    if(!e||!parsed?.success){
      diagnostics.push({code:'source-evidence-unavailable',severity:'warn',detail:'证据记录缺失或格式不支持；保留引用ID，不伪造原件与页码。'});
      sources.push({evidenceId:id,label:'来源记录待核对',assetSha256:'',sourceStatus:'unavailable'});
      continue;
    }
    const anchor=parsed.data;
    versionIds.add(anchor.paper_version_id);
    const version=state.entities[anchor.paper_version_id];
    const asset=version?.entity_type==='paper_version'?state.entities[version.asset_id]:undefined;
    const paper=version?.entity_type==='paper_version'?state.entities[version.paper_id]:undefined;
    const available=version?.entity_type==='paper_version'&&asset?.entity_type==='asset'&&asset.sha256===anchor.asset_sha256&&Number.isSafeInteger(version.page_count)&&anchor.page_index<version.page_count;
    const recycled=[e,version,asset,paper].some(entity=>entity&&entity.lifecycle!=='active');
    const sourceStatus=!available?'unavailable':recycled?'recycled':'available';
    if(sourceStatus!=='available')diagnostics.push({code:'source-evidence-unavailable',severity:'warn',detail:sourceStatus==='recycled'?'引用的来源处于回收态；旧锚点保留，需核对。':'引用的原件身份或页数暂不可核对；旧锚点保留，不能作为当前原件已验证。'});
    sources.push({evidenceId:id,label:'来源',assetSha256:anchor.asset_sha256,pageIndex:anchor.page_index,pageLabel:anchor.page_label??undefined,anchor,paperTitle:paper?.entity_type==='paper'?String(paper.title):undefined,fileName:asset?.entity_type==='asset'?String(asset.original_filename??'原件'):undefined,sourceStatus,verification:e.verification==='source_checked'?'source_checked':'unreviewed'});
  }
  for(const id of versionIds){
    dependencyIds.add(id);
    const version=state.entities[id];
    if(version?.entity_type==='paper_version'){
      dependencyIds.add(version.asset_id);dependencyIds.add(version.paper_id);
      if(typeof version.source_provenance?.source_asset_id==='string')dependencyIds.add(version.source_provenance.source_asset_id);
    }
  }
  return{sources,diagnostics,versionIds:[...versionIds],dependencyIds:[...dependencyIds].sort()};
}

/** A change to a cited entity matters; an unrelated note commit does not. */
export function officeDependencyHash(state:Snapshot,note:NoteRecord):string{
  const captured=canonicalOfficeSources(state,note);
  return digest(JSON.stringify(captured.dependencyIds.map(id=>[id,state.entities[id]??null])));
}

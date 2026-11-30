import{CompareLocalStateSchema,assertJson}from'../../shared/workspace';
import type{EvidenceRecord}from'../../shared/evidence-api';
import type{PaperAsset}from'../../shared/workspace-api';
import{sourceAnchorForView}from'../evidence/source-view';
export function compareState(raw:unknown){assertJson(raw);return CompareLocalStateSchema.parse(raw);}
export function updateCompareState(raw:unknown,patch:Record<string,unknown>){return compareState({...compareState(raw),...patch});}
export function compareColumns(ids:readonly string[],papers:readonly PaperAsset[],items:readonly EvidenceRecord[]){
 return[...new Set(ids)].map(id=>{const paper=papers.find(p=>p.paperVersionId===id)??null;
  const entries=items.filter(e=>e.anchor.paper_version_id===id).map(record=>{const available=Boolean(sourceAnchorForView(record.anchor,paper,record.anchor.page_index));return{record,available,reason:available?'':!paper?'原件版本未在当前库中':record.anchor.asset_sha256!==paper.sha256?'原件摘要不匹配，保留旧来源记录':'来源页码或坐标无效，保留旧来源记录'};});
  return{id,paper,entries};
 });
}

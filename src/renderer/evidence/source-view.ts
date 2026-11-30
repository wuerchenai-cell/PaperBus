import type {EvidenceAnchor} from '../../shared/domain';
import {SourceAnchorSchema,type EvidenceRecord} from '../../shared/evidence-api';
import type {PaperAsset} from '../../shared/workspace-api';
import type {ToolViewInstance} from '../../shared/workspace';
import {createCanvasTool} from '../workbench/placement';
export function sourceAnchorForView(raw:unknown,paper:PaperAsset|null,pageIndex:number):EvidenceAnchor|null {
 const result=SourceAnchorSchema.safeParse(raw);if(!result.success||!paper)return null;const a=result.data;
 return a.paper_version_id===paper.paperVersionId&&a.asset_sha256===paper.sha256&&a.page_index===pageIndex&&a.page_index<paper.pageCount?a:null;
}
export function createSourceView(record:Pick<EvidenceRecord,'anchor'|'id'>&{entity_type?:string},paper:PaperAsset|null,point:{x:number;y:number}):ToolViewInstance {
 if(!sourceAnchorForView(record.anchor,paper,record.anchor.page_index))throw Error('原件版本或摘要不匹配，无法跳转，请保留来源记录。');
 const view=createCanvasTool('pdf',point,{entity_id:paper!.paperVersionId,entity_type:'paper_version',revision:1,binding:'fixed',paper_version_id:paper!.paperVersionId,asset_sha256:paper!.sha256});
 return{...view,local_state:{...(view.local_state as Record<string,unknown>),page_index:record.anchor.page_index,source_highlight:structuredClone(record.anchor),source_jump:{...(record.entity_type==='annotation'?{annotation_id:record.id}:{evidence_id:record.id}),anchor:structuredClone(record.anchor)}}};
}

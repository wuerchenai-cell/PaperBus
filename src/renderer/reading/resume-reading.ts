import {ReadingCheckpointSchema,readingResumeToken,type ReadingCheckpoint} from '../../shared/reading-continuity';
import type {PaperAsset,WorkspaceApi} from '../../shared/workspace-api';
import type {ToolViewInstance,WorkspaceDocument} from '../../shared/workspace';
import {isProjectContext} from '../../shared/project-context';
import {libraryResourceView} from '../library/library-resource-view';

export async function resumeReading(options:{
 checkpoint:ReadingCheckpoint;paper:PaperAsset;
 api:Pick<WorkspaceApi,'getProjectContext'|'resolveLibraryResource'>;
 getDocument:()=>Pick<WorkspaceDocument,'workspace_id'|'view_instances'>|null;
 prepare:()=>Promise<boolean>;active:()=>boolean;
 append:(view:ToolViewInstance)=>boolean;reveal:(view:ToolViewInstance)=>unknown;flush:()=>Promise<unknown>;
}):Promise<{status:'revealed'|'opened'|'layout_pending';view:ToolViewInstance}>{
 const checkpoint=ReadingCheckpointSchema.parse(structuredClone(options.checkpoint)),paper=structuredClone(options.paper),before=options.getDocument();
 if(!before||!options.active()||checkpoint.paperVersionId!==paper.paperVersionId||checkpoint.assetSha256!==paper.sha256||checkpoint.pageIndex>=paper.pageCount)throw Error('READING_SOURCE_CHANGED');
 const context=await options.api.getProjectContext();if(!isProjectContext(context))throw Error('READING_PROJECT_UNCONFIRMED');
 if(!await options.prepare())throw Error('READING_PREPARE_REFUSED');
 const preparedContext=await options.api.getProjectContext();if(!isProjectContext(preparedContext)||preparedContext.path_key!==context.path_key||!options.active()||options.getDocument()?.workspace_id!==before.workspace_id)throw Error('READING_PROJECT_CHANGED');
 const resolved=await options.api.resolveLibraryResource({resource:{entity_id:checkpoint.paperVersionId,entity_type:'paper_version',revision:1},paperVersionId:checkpoint.paperVersionId,intent:'open'}),after=await options.api.getProjectContext(),document=options.getDocument();
 if(!options.active()||!isProjectContext(after)||context.path_key!==after.path_key||document?.workspace_id!==before.workspace_id||resolved.status!=='ready'||resolved.resource.entity_type!=='paper_version'||resolved.resource.entity_id!==checkpoint.paperVersionId||resolved.paper?.paperVersionId!==checkpoint.paperVersionId||resolved.paper.sha256!==checkpoint.assetSha256||checkpoint.pageIndex>=resolved.paper.pageCount)throw Error('READING_SOURCE_CHANGED');
 const token=readingResumeToken(checkpoint),matches=(view:ToolViewInstance)=>view.tool_type==='pdf'&&(view.local_state as Record<string,unknown>).mode==='original'&&view.resource_refs.some(r=>r.entity_type==='paper_version'&&r.entity_id===checkpoint.paperVersionId&&r.asset_sha256===checkpoint.assetSha256);
 const existing=document.view_instances.find(v=>matches(v)&&(v.view_id===checkpoint.viewId||(v.local_state as Record<string,unknown>).reading_resume_token===token));
 if(existing){if(options.reveal(existing)===false)throw Error('READING_REVEAL_REFUSED');try{await options.flush();}catch{return{status:'layout_pending',view:existing};}return{status:'revealed',view:existing};}
 const view=libraryResourceView(resolved,{x:0,y:0});
 if(view.tool_type!=='pdf')throw Error('READING_SOURCE_NOT_PAGED');
 view.local_state={...view.local_state as object,page_index:checkpoint.pageIndex,pdf_scale:checkpoint.pdfScale,pdf_page_offset:checkpoint.pageOffset,pdf_layout_mode:checkpoint.layout,pdf_spread:checkpoint.layout==='spread'?'facing':'single',pdf_fit_mode:checkpoint.fitMode??'manual',pdf_cover_separate:checkpoint.coverSeparate??false,scroll_left:checkpoint.scrollLeft??0,reading_resume_token:token};
 if(!options.append(view))throw Error('READING_PLACE_REFUSED');
 try{await options.flush();return{status:'opened',view};}catch{return{status:'layout_pending',view};}
}

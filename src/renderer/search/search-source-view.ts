import {SourceAnchorSchema} from '../../shared/evidence-api';
import type {SearchHit} from '../../shared/search-api';
import type {PaperAsset} from '../../shared/workspace-api';
import {createCanvasTool} from '../workbench/placement';

/** Resolve only the exact original and physical page named by this search hit. */
export function searchSourceView(hit:SearchHit,paper:PaperAsset|null){
 if(!paper||hit.paperVersionId!==paper.paperVersionId||!hit.assetSha256||hit.assetSha256!==paper.sha256)
  throw Error('无法定位这条检索来源，请刷新检索并核对原件版本。');
 if(!Number.isSafeInteger(hit.pageIndex)||hit.pageIndex!<0||hit.pageIndex!>=paper.pageCount)
  throw Error('无法定位这条检索来源，页码超出原文范围。');
 const view=createCanvasTool('pdf',{x:0,y:0},{entity_id:paper.paperVersionId,entity_type:'paper_version',
  binding:'fixed',revision:1,paper_version_id:paper.paperVersionId,asset_sha256:paper.sha256});
 let anchor=null;
 if(hit.rectangles?.length){
  const parsed=SourceAnchorSchema.safeParse({paper_version_id:hit.paperVersionId,asset_sha256:hit.assetSha256,
   page_index:hit.pageIndex,page_label:hit.pageLabel,coordinate_space:'unrotated_crop_top_left_normalized',
   rectangles:hit.rectangles,quote:'',prefix:'',suffix:''});
  if(!parsed.success)throw Error('无法定位这条检索来源，区域坐标有误，请刷新检索。');
  anchor=parsed.data;
 }
 view.local_state={...view.local_state as Record<string,unknown>,page_index:hit.pageIndex,source_highlight:anchor,
  source_jump:anchor?{anchor:structuredClone(anchor)}:null};
 return view;
}

import {memo,useMemo} from 'react';
import type {EvidenceRecord} from '../../shared/evidence-api';
import type {AnnotationRecord} from '../../shared/annotation-api';
import {annotationPlacementKey} from '../../shared/annotation-placement';
import type {PaperAsset} from '../../shared/workspace-api';
import {sourceAnchorForView} from '../evidence/source-view';
import {anchorRectToPercent,type AnchorRect,type PdfViewportGeometry} from './pdf-geometry';

export function savedMarksForPaper(records:readonly EvidenceRecord[],paper:PaperAsset|null,personal:readonly AnnotationRecord[]=[]){
  const pages=new Map<number,EvidenceRecord[]>();
  let count=0;
  if(!paper)return {pages,count};
  const personalSelections=new Set(personal.filter(a=>a.lifecycle==='active'&&a.source_kind==='local_annotation'&&a.verification==='unreviewed'&&sourceAnchorForView(a.anchor,paper,a.anchor.page_index)).map(a=>annotationPlacementKey(a.anchor)));
  for(const record of records){
    const anchor=record.anchor;
    if(record.lifecycle!=='active'||record.source_kind!=='direct_excerpt'||
       anchor.paper_version_id!==paper.paperVersionId||anchor.asset_sha256!==paper.sha256||
       !sourceAnchorForView(anchor,paper,anchor.page_index)||personalSelections.has(annotationPlacementKey(anchor)))continue;
    const list=pages.get(anchor.page_index);
    if(list)list.push(record);
    else pages.set(anchor.page_index,[record]);
    count++;
  }
  return {pages,count};
}

/** One pointer-transparent layer per painted page, below transient selections. */
export const PdfSavedMarkLayer=memo(function PdfSavedMarkLayer({marks,viewport}:{marks:readonly EvidenceRecord[];viewport:PdfViewportGeometry}){
  const paths=useMemo(()=>{
    const text:string[]=[],regions:string[]=[];
    for(const mark of marks){
      const segments=mark.anchor.quote?text:regions;
      for(const rectangle of mark.anchor.rectangles){
        const box=anchorRectToPercent(rectangle as AnchorRect,viewport);
        if(!box)continue;
        segments.push(`M${box.left} ${box.top}h${box.width}v${box.height}h${-box.width}z`);
      }
    }
    return {text:text.join(' '),regions:regions.join(' ')};
  },[marks,viewport]);
  if(!paths.text&&!paths.regions)return null;
  return <svg className="pdf-saved-marks" data-saved-excerpt-layer="" aria-hidden="true" focusable="false" viewBox="0 0 1 1" preserveAspectRatio="none">
    {paths.text&&<path d={paths.text} className="pdf-saved-mark is-text"/>}
    {paths.regions&&<path d={paths.regions} className="pdf-saved-mark is-region" vectorEffect="non-scaling-stroke"/>}
  </svg>;
});

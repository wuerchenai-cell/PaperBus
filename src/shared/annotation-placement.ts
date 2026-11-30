import type {EvidenceAnchor} from './domain';
/** Same visible source selection, irrespective of capture context strings. Used
 * only for presentation; canonical records and their identities remain intact. */
export function annotationPlacementKey(anchor:EvidenceAnchor):string{
 return JSON.stringify([anchor.paper_version_id,anchor.asset_sha256,anchor.page_index,anchor.coordinate_space,anchor.rectangles,anchor.quote??'']);
}

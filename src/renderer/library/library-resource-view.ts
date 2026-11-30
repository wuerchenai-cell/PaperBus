import type {ResolvedLibraryResource} from '../../shared/resource-library-api';
import type {ToolViewInstance} from '../../shared/workspace';
import {imageResourceView} from '../tools/image-view';
import {createCanvasTool} from '../workbench/placement';
import {artifactNoteView} from '../artifacts/artifact-view';
import {htmlResourceView} from '../artifacts/html-view';
import {resourceMapView} from '../artifacts/MapArtifactHost';
/** Opens a new view only. Identity is supplied by the resolved resource, never
 * by the workbench's currently selected paper. No canonical body is constructed.
 */
export function libraryResourceView(resolved:Extract<ResolvedLibraryResource,{status:'ready'}>,point:{x:number;y:number}):ToolViewInstance{
 const paper=resolved.paper,source=paper?{entity_id:paper.paperVersionId,entity_type:'paper_version',binding:'fixed' as const,revision:1,paper_version_id:paper.paperVersionId,asset_sha256:paper.sha256}:null;
 if(resolved.artifact&&resolved.note)return artifactNoteView(resolved.artifact,resolved.note,point);
 if(resolved.note)return createCanvasTool('note',point,{entity_id:resolved.note.id,entity_type:'note',binding:'live',revision:resolved.note.revision,...(paper?{paper_version_id:paper.paperVersionId,asset_sha256:paper.sha256}:{})});
 if(resolved.html)return htmlResourceView(resolved.html,point);
 if(resolved.map&&source)return resourceMapView(createCanvasTool('pdf',point,source),resolved.map);
 if(source&&paper?.source?.status==='ready'&&['png','jpeg'].includes(paper.source.format))return imageResourceView(paper,point);
 if(source)return createCanvasTool('pdf',point,{...source,revision:resolved.resource.revision});
 throw Error('LIBRARY_RESOURCE_VIEW_UNAVAILABLE');
}

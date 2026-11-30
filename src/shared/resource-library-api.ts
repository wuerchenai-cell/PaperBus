import type {ReadingPackageCatalogRecord,ReadingCatalogItem,PackageFailure,ResourceOpenRequest,SourceLocation} from './reading-package-api';
import type {PaperAsset,NoteRecord} from './workspace-api';
import type {PaperArtifactRecord} from './paper-artifact-api';
import type {CanonicalPaperMapRecord} from './map-artifact-api';
import type {HtmlMetadata} from './html-artifact-api';
/** Read-only projection of user-recorded canonical paper fields. It is neither
 * a second bibliography authority nor a source-verification assertion. */
export interface LibraryBibliography{authors:string[];year:number|null;venue:string|null;doi:string|null;citation_key:string|null}
export interface LibraryResource{entity_id:string;entity_type:string;revision:number;title:string;paper_version_ids:string[];asset_sha256?:string;note_id?:string;external_unreviewed?:boolean;bibliography?:LibraryBibliography}
export interface ResourceLibrarySnapshot{status:'ready'|'read_only';revision:number;packages:ReadingPackageCatalogRecord[];legacy:ReadingCatalogItem[];resources:LibraryResource[];unavailable:{id:string;reason:string}[]}
export type PackageReadingSources={status:'ready';verification:'unreviewed';scope:'artifact';items:{paperTitle:string;paperVersionId:string;assetSha256:string;locator:SourceLocation['locator']}[]}|{status:'unavailable'};
export type ResolvedLibraryResource={status:'ready';resource:LibraryResource;paper?:PaperAsset;note?:NoteRecord;artifact?:PaperArtifactRecord;map?:CanonicalPaperMapRecord;html?:HtmlMetadata;packageSources?:PackageReadingSources}|PackageFailure;
export interface ResourceLibraryApi{listResourceLibrary():Promise<ResourceLibrarySnapshot|PackageFailure>;resolveLibraryResource(request:ResourceOpenRequest):Promise<ResolvedLibraryResource>;exportLibraryAttachment(request:{resourceId:string;expectedRevision:number}):Promise<{status:'exported';filename:string;bytes:number;sha256:string}|{status:'cancelled'}|PackageFailure>;createLibraryComparison(request:{title:string;paperVersionIds:[string,string];expectedRevision:number;requestId:string}):Promise<{status:'registered'|'existing';packageId:string;paperVersionIds:[string,string]}|PackageFailure>}
export type {ResourceOpenRequest};

import {isDeepStrictEqual} from 'node:util';
import {SourceAnchorSchema} from '../../shared/evidence-api';
import {AnnotationFieldsSchema} from '../../shared/annotation-api';
import {PdfAnnotationOriginSchema} from '../../shared/pdf-annotation-import-api';
import {StoreError} from '../store/storage-io';
import type {Entity} from '../store/VaultStore';

/** Runs inside the same writer transaction as every canonical put. */
export function assertAnnotationLinks(entities:Record<string,Entity>,previous:Record<string,Entity>){
 for(const entry of Object.values(entities)){
  if(entry.entity_type!=='annotation')continue;
  const anchor=SourceAnchorSchema.safeParse(entry.anchor);
  const fields=AnnotationFieldsSchema.safeParse({kind:entry.kind,color:entry.color,bodyText:entry.body_text,tags:entry.tags});
  if(!anchor.success||!fields.success||entry.source_kind!=='local_annotation'||entry.verification!=='unreviewed')throw new StoreError('ANNOTATION_INVALID');
  const old=previous[entry.id];
  if(old&&!isDeepStrictEqual(old.anchor,entry.anchor))throw new StoreError('ANNOTATION_ANCHOR_IMMUTABLE');
  if(old&&!isDeepStrictEqual(old.pdf_origin,entry.pdf_origin))throw new StoreError('ANNOTATION_PDF_ORIGIN_IMMUTABLE');
  if(old?.pdf_origin&&(old.kind!==entry.kind||old.color!==entry.color))throw new StoreError('ANNOTATION_PDF_STYLE_IMMUTABLE');
  if(entry.pdf_origin){
   const origin=PdfAnnotationOriginSchema.safeParse(entry.pdf_origin);
   if(!origin.success||origin.data.source_pdf_sha256!==anchor.data.asset_sha256||origin.data.page_index!==anchor.data.page_index)throw new StoreError('ANNOTATION_PDF_ORIGIN_MISMATCH');
  }
  const version=entities[anchor.data.paper_version_id],asset=version?.entity_type==='paper_version'?entities[version.asset_id]:null;
  if(version?.entity_type!=='paper_version'||asset?.entity_type!=='asset'||asset.sha256!==anchor.data.asset_sha256||!Number.isSafeInteger(version.page_count)||version.page_count<1||anchor.data.page_index>=version.page_count)throw new StoreError('ANNOTATION_SOURCE_MISMATCH');
  if(entry.lifecycle==='active'&&(version.lifecycle!=='active'||asset.lifecycle!=='active'))throw new StoreError('ANNOTATION_SOURCE_INACTIVE');
 }
}

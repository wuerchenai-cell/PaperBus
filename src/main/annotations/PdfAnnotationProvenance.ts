import {isDeepStrictEqual} from 'node:util';
import type {PdfAnnotationImportItem,PdfAnnotationParseResult} from '../../shared/pdf-annotation-import-api';
import type {Entity} from '../store/VaultStore';
import {digest,encode,StoreError} from '../store/storage-io';
import {parsePdfAnnotations} from './PdfAnnotationParser';

export function importedPdfAnnotationId(item:PdfAnnotationImportItem):string{
 return'annotation_pdf_'+digest(encode([item.anchor.paper_version_id,item.entryId])).slice(0,32);
}

/** Birth proof inside the canonical writer, shared only within this transaction.
 * A valid-looking origin object cannot turn invented comments into PDF content. */
export async function assertPdfAnnotationBirth(rows:Entity[],previous:Record<string,Entity>,readSource:(asset:Entity)=>Promise<Uint8Array>):Promise<void>{
 const all={...previous,...Object.fromEntries(rows.map(row=>[row.id,row]))};
 const parsed=new Map<string,Promise<PdfAnnotationParseResult>>();
 for(const row of rows){
  if(row.entity_type!=='annotation'||!row.pdf_origin||previous[row.id])continue;
  const version=all[row.anchor?.paper_version_id],asset=version&&all[version.asset_id];
  if(version?.entity_type!=='paper_version'||asset?.entity_type!=='asset'||asset.media_type!=='application/pdf'||asset.sha256!==row.anchor?.asset_sha256||!Number.isSafeInteger(version.page_count)||version.page_count<1)throw new StoreError('ANNOTATION_PDF_ORIGIN_MISMATCH');
  const key=encode([version.id,asset.sha256,version.page_count]);
  let pending=parsed.get(key);
  if(!pending){pending=readSource(asset).then(bytes=>parsePdfAnnotations(bytes,{paperVersionId:version.id,assetSha256:asset.sha256,pageCount:version.page_count}));parsed.set(key,pending);}
  const result=await pending;
  const original=result.entries.find(item=>importedPdfAnnotationId(item)===row.id);
  if(!original||!isDeepStrictEqual(original.origin,row.pdf_origin)||!isDeepStrictEqual(original.anchor,row.anchor)||original.bodyText!==row.body_text||original.kind!==row.kind||original.color!==row.color)throw new StoreError('ANNOTATION_PDF_ORIGIN_MISMATCH');
 }
}

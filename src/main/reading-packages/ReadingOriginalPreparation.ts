import path from 'node:path';
import {inspectPdfBytes} from '../import/PdfImportService';
import {prepareImageDocument,type ImageDecoder} from '../import/ImageDocumentAdapter';
import {prepareTextDocument,type TextPdfRenderer} from '../import/TextDocumentAdapter';
import {prepareMarkdownDocument} from '../import/MarkdownDocumentAdapter';
import {prepareDocxDocument} from '../import/DocxDocumentAdapter';
import type {DocxPdfRenderer} from '../import/DocxTypes';
import {StoreError} from '../store/storage-io';

export interface ReadingOriginalRenderers{decodeImage?:ImageDecoder;renderTextPdf?:TextPdfRenderer;renderMarkdownPdf?:TextPdfRenderer;renderDocxPdf?:DocxPdfRenderer}
/** Uses existing source adapters in memory. Canonical and asset writes happen only at commit. */
export async function prepareReadingOriginal(bytes:Buffer,fileName:string,renderers:ReadingOriginalRenderers){
 if(typeof fileName!=='string'||!fileName.trim()||fileName.length>255||/[\\/\u0000-\u001f\u007f]/.test(fileName))throw new StoreError('PACKAGE_ORIGINAL_FILENAME');
 const ext=path.extname(fileName).toLowerCase();
 if(ext==='.pdf'){const{pageCount}=await inspectPdfBytes(bytes);return{format:'pdf' as const,mediaType:'application/pdf',source:Buffer.from(bytes),pdf:Buffer.from(bytes),pageCount,adapter:'paperbus-pdf-original@1' as const};}
 if(ext==='.txt'){if(!renderers.renderTextPdf)throw new StoreError('TEXT_RENDERER_UNAVAILABLE');return prepareTextDocument(bytes,fileName,renderers.renderTextPdf);}
 if(['.md','.markdown'].includes(ext)){if(!renderers.renderMarkdownPdf)throw new StoreError('MARKDOWN_RENDERER_UNAVAILABLE');return prepareMarkdownDocument(bytes,fileName,renderers.renderMarkdownPdf);}
 if(ext==='.docx'){if(!renderers.renderDocxPdf)throw new StoreError('DOCX_RENDERER_UNAVAILABLE');return prepareDocxDocument(bytes,fileName,renderers.renderDocxPdf);}
 if(['.png','.jpg','.jpeg'].includes(ext)){if(!renderers.decodeImage)throw new StoreError('IMAGE_DECODER_UNAVAILABLE');return prepareImageDocument(bytes,fileName,renderers.decodeImage);}
 throw new StoreError('UNSUPPORTED_DOCUMENT_FORMAT');
}
export type PreparedReadingOriginal=Awaited<ReturnType<typeof prepareReadingOriginal>>;

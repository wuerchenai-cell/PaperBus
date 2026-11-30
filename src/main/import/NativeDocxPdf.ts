import{BrowserWindow,nativeImage}from'electron';import{parseDocxInWorker}from'./DocxWorkerClient';import{markdownDocumentHtml}from'./MarkdownDocumentAdapter';import{printPrivateDocument}from'./PrivateDocumentPrinter';import{StoreError}from'../store/storage-io';import type{DocxPdfRenderer,ParsedDocx}from'./DocxTypes';
export function docxDocumentHtml(parsed:ParsedDocx,title:string){
 const shell=markdownDocumentHtml({html:'<!--PAPERBUS_DOCX_BODY-->',warnings:{images:0,literalHtml:0,disabledLinks:0}},title);
 return shell.replace("img-src 'none'","img-src data:").replace('</style>','img{max-width:100%;height:auto;break-inside:avoid}sup,sub{line-height:0}</style>').replace('<!--PAPERBUS_DOCX_BODY-->',parsed.html);
}
export async function renderDocxPdf(input:Parameters<DocxPdfRenderer>[0],owner?:BrowserWindow){
 const parsed=await parseDocxInWorker(input.bytes);if(owner?.isDestroyed())throw new StoreError('TEXT_PRINT_OWNER_CLOSED');
 for(const image of parsed.images){const decoded=nativeImage.createFromDataURL(image.url),size=decoded.getSize();if(decoded.isEmpty()||size.width!==image.width||size.height!==image.height)throw new StoreError('DOCX_IMAGE_DECODE_FAILED');}
 return printPrivateDocument(docxDocumentHtml(parsed,input.title),owner,parsed.images.map(i=>i.url));
}

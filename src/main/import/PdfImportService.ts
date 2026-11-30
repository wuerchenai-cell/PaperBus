import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { AssetStore, MAX_ASSET_BYTES } from "../store/AssetStore";
import { digest, StoreError } from "../store/storage-io";
import {readBoundedFile} from '../store/bounded-file';

/** Shared preparation for file imports and package previews. No asset or vault write. */
export async function inspectPdfBytes(bytes:Buffer):Promise<{pageCount:number}>{
  if(!Buffer.isBuffer(bytes)||bytes.length>MAX_ASSET_BYTES||bytes.subarray(0,5).toString()!=='%PDF-')throw new StoreError('NOT_PDF');
  const pdf=await PDFDocument.load(bytes,{updateMetadata:false}),pageCount=pdf.getPageCount();
  if(pageCount<1||pageCount>100000)throw new StoreError('INVALID_PAGE_COUNT');
  return{pageCount};
}

export class PdfImportService {
  constructor(private readonly assets: AssetStore) {}
  async prepare(file: string) {
    const info = await stat(file);
    if (!info.isFile() || info.size > MAX_ASSET_BYTES)
      throw new StoreError("PDF_TOO_LARGE_OR_NOT_FILE");
    let bytes:Buffer;
    try {
      // A user-selected link keeps its original filename; read the resolved
      // source with the same bound as the subsequent asset copy.
      bytes = await readBoundedFile(await realpath(file),MAX_ASSET_BYTES,info.size);
    } catch (error) {
      if (['FILE_READ_LIMIT','FILE_CHANGED'].includes((error as {code?:string}).code??'')) throw new StoreError('PDF_CHANGED_DURING_IMPORT');
      throw error;
    }
    // This parses the actual page tree; a PDF header alone is not a document.
    const {pageCount}=await inspectPdfBytes(bytes);
    const expectedSha256=digest(bytes);
    const asset = await this.assets.importPdf(file,{sha256:expectedSha256,byte_size:bytes.length});
    if (asset.sha256 !== expectedSha256)
      throw new StoreError("PDF_CHANGED_DURING_IMPORT");
    return { asset, pageCount, fileName: path.basename(file) };
  }
}

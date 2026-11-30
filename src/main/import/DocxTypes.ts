export const DOCX_LIMITS={bytes:20*1024*1024,entries:512,entryBytes:8*1024*1024,totalBytes:32*1024*1024,ratio:200,workerMs:8000,htmlBytes:2*1024*1024,imageBytes:8*1024*1024,totalImageBytes:12*1024*1024,images:20}as const;
export type ParsedDocx={html:string;images:{url:string;width:number;height:number}[]};
export type DocxPdfRenderer=(input:{bytes:Buffer;title:string})=>Promise<Buffer>;

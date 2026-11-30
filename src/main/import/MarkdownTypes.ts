export const MARKDOWN_LIMITS={bytes:1024*1024,characters:120000,lines:3000,htmlBytes:2*1024*1024,workerMs:3000} as const;
export interface ParsedMarkdown{html:string;warnings:{images:number;literalHtml:number;disabledLinks:number}}

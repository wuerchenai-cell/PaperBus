import type{GeneratedFrom}from'./generated-html-api';
/** Fixed escaped metadata fragment, shared by generation and integrity checking. */
export function generatedHtmlMetadata(from:GeneratedFrom,at:string){const text=JSON.stringify({generated_at:at,...from},null,2).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');return'<pre id="pb-reader-provenance">'+text+'</pre>';}

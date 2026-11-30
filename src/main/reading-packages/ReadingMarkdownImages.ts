import path from'node:path';import{createHash}from'node:crypto';
import type{ReadingPackageManifestV1 as ReadingManifest}from'../../shared/reading-package-api';
import{RelativeFileSchema}from'../../shared/reading-package-api';
import{inspectImageHeader}from'../import/ImageDocumentAdapter';
export interface BoundMarkdownImage{assetId:string;sha256:string}
export type MarkdownImageResolver=(href:string)=>BoundMarkdownImage|null;
type Artifact=ReadingManifest['artifacts'][number];
/** Works exclusively over already read, manifest-declared bytes. It neither
 * reads paths nor fetches URLs. Cached structural inspection is shared by notes. */
export function markdownImageResolvers(manifest:ReadingManifest,files:ReadonlyMap<string,{bytes:Buffer;sha256:string}>,assetId:(attachmentKey:string)=>string){
 const cache=new Map<string,string|null>(),attachments=manifest.artifacts.filter(a=>a.status==='provided'&&a.role==='attachment'&&a.format==='binary');
 return(artifact:Artifact):MarkdownImageResolver=>href=>{
  if(!artifact.file||href.length>2048||/[\\\u0000-\u001f\u007f?#]/.test(href)||/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(href))return null;
  let decoded:string;try{decoded=decodeURIComponent(href);}catch{return null;}
  if(/[\\:\u0000-\u001f\u007f?#]/.test(decoded)||decoded.startsWith('/'))return null;
  const file=path.posix.normalize(path.posix.join(path.posix.dirname(artifact.file),decoded));if(!RelativeFileSchema.safeParse(file).success)return null;
  const candidates=attachments.filter(a=>a.file===file&&a.paperKeys.every(key=>artifact.paperKeys.includes(key)));if(candidates.length!==1)return null;
  const attachment=candidates[0],data=files.get(file);if(!data)return null;
  if(!cache.has(file)){let hash:string|null=null;try{inspectImageHeader(data.bytes,file);const actual=createHash('sha256').update(data.bytes).digest('hex');if(actual===data.sha256&&(!attachment.sha256||attachment.sha256===actual))hash=actual;}catch{/* Unsupported/damaged files remain visible literal Markdown. */}cache.set(file,hash);}
  const hash=cache.get(file);return hash&&(!attachment.sha256||attachment.sha256===hash)?{assetId:assetId(attachment.key),sha256:hash}:null;
 };
}

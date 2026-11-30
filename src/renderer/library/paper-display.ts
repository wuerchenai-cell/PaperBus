import type{PaperAsset}from'../../shared/workspace-api';
import type{ResourceLibrarySnapshot}from'../../shared/resource-library-api';

const generic=/^(original|document|paper|untitled|未命名|原文)(\.(pdf|docx?|md|txt|png|jpe?g))?$/i;
const fold=(s:string)=>s.normalize('NFKC').toLocaleLowerCase();
export interface PaperDisplay{title:string;label:string;fileName:string;context:string;description:string}
export function resolvePaperTitle(canonical:string|undefined,provided:string|undefined,fallback:string):string{
 return canonical&&!generic.test(canonical.trim())?canonical:provided||canonical||fallback;
}
/** Display only. Never mutate filenames, resource identities or package history. */
export function libraryPaperTitle(snapshot:ResourceLibrarySnapshot,paperId:string,packageId?:string,fallback='论文'):string{
 const canonical=snapshot.resources.find(r=>r.entity_type==='paper_version'&&r.entity_id===paperId)?.title;
 const provided=snapshot.packages.find(p=>p.id===packageId)?.items.find(i=>i.role==='original'&&i.paper_version_ids.length===1&&i.paper_version_ids[0]===paperId)?.title;
 return resolvePaperTitle(canonical,provided,fallback);
}
export function paperDisplays(papers:readonly PaperAsset[],snapshot?:ResourceLibrarySnapshot|null):ReadonlyMap<string,PaperDisplay>{
 const result=new Map<string,PaperDisplay>();
 for(const paper of papers){
  const resource=snapshot?.resources.find(r=>r.entity_type==='paper_version'&&r.entity_id===paper.paperVersionId);
  const canonical=resource?.title||paper.fileName;
  const packages=snapshot?.packages.filter(p=>p.paper_version_ids.includes(paper.paperVersionId)&&p.items.some(i=>i.role==='original'&&i.state==='available'&&i.paper_version_ids.length===1&&i.paper_version_ids[0]===paper.paperVersionId))??[];
  // Explicit latest package context is a display hint, never a resource/version selection.
  packages.sort((a,b)=>(b.imported_at??'').localeCompare(a.imported_at??'')||a.id.localeCompare(b.id));
  const pack=generic.test(canonical.trim())?packages.find(p=>{const t=libraryPaperTitle(snapshot!,paper.paperVersionId,p.id,paper.fileName);return!generic.test(t.trim());}):undefined;
  const title=pack?libraryPaperTitle(snapshot!,paper.paperVersionId,pack.id,paper.fileName):canonical;
  const context=pack?(pack.title||'资料包')+(pack.source_bundle_revision!==undefined?' · 修订 '+pack.source_bundle_revision:''):'';
  result.set(paper.paperVersionId,{title,label:title,fileName:paper.fileName,context,description:[title,paper.fileName,context].filter(Boolean).join(' · ')});
 }
 const groups=new Map<string,PaperAsset[]>();for(const paper of papers){const key=fold(result.get(paper.paperVersionId)!.title),group=groups.get(key)??[];group.push(paper);groups.set(key,group);}
 for(const group of groups.values())if(group.length>1)for(const paper of group){
  let suffix=paper.sha256?.slice(0,8)||paper.paperVersionId;
  if(group.some(other=>other!==paper&&(other.sha256?.slice(0,8)||other.paperVersionId)===suffix)){
   suffix=paper.sha256||paper.paperVersionId;
   if(group.some(other=>other!==paper&&(other.sha256||other.paperVersionId)===suffix))suffix+=' · '+paper.paperVersionId;
  }
  const item=result.get(paper.paperVersionId)!;result.set(paper.paperVersionId,{...item,label:item.title+' · '+suffix});
 }
 return result;
}

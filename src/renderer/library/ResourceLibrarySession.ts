import type {ResourceLibraryApi,ResourceLibrarySnapshot,ResourceOpenRequest,LibraryResource} from '../../shared/resource-library-api';
import type {ReadingCatalogItem} from '../../shared/reading-package-api';
import {ResourceOpenRequestSchema} from '../../shared/reading-package-api';
import {resolvePaperTitle} from './paper-display';
import {libraryBibliographyText} from './library-bibliography';
import {LocalReadTimeout,withLocalReadDeadline} from '../async/local-read-deadline';
export const LIBRARY_RESOURCE_MIME='application/x-paperbus-library-resource';
export function parseLibraryDrag(text:string):ResourceOpenRequest{if(typeof text!=='string'||text.length>4096)throw Error('LIBRARY_DRAG_INVALID');return ResourceOpenRequestSchema.parse(JSON.parse(text));}
export type LibraryBranch={key:string;title:string;items:ReadingCatalogItem[];paperVersionId?:string};
export type LibraryTree={key:string;packageId?:string;title:string;branches:LibraryBranch[];count:number};
const fold=(s:string)=>s.normalize('NFKC').toLocaleLowerCase();
export function resourceLibraryTree(snapshot:ResourceLibrarySnapshot,query=''):LibraryTree[]{
 const resources=new Map(snapshot.resources.map(r=>[r.entity_id,r]));
 const q=fold(query.slice(0,300).trim()).replace(/^https?:\/\/(?:dx\.)?doi\.org\//,'').replace(/^doi:\s*/,'');
 const terms=q.split(/\s+/).filter(Boolean),trees:LibraryTree[]=[];
 const matches=(...parts:string[])=>{const text=fold(parts.join(' '));return terms.every(term=>text.includes(term));};
 const build=(id:string,title:string,papers:string[],items:ReadingCatalogItem[],packageId?:string)=>{
  const all=terms.length===0||matches(title),branches:LibraryBranch[]=[];
  const papersInGroup=new Set(papers);
  const originalTitles=new Map<string,string>(),singleOriginalTitles=new Map<string,string>();
  const itemsByPaper=new Map<string,ReadingCatalogItem[]>(),sharedItems:ReadingCatalogItem[]=[];
  for(const item of items){
   const paperId=item.paper_version_ids[0],single=item.paper_version_ids.length===1;
   if(item.role==='original'&&paperId!==undefined){
    if(!originalTitles.has(paperId))originalTitles.set(paperId,item.title);
    if(single&&!singleOriginalTitles.has(paperId))singleOriginalTitles.set(paperId,item.title);
   }
   if(single&&papersInGroup.has(paperId)){
    const previous=itemsByPaper.get(paperId);
    if(previous)previous.push(item);else itemsByPaper.set(paperId,[item]);
   }else sharedItems.push(item);
  }
  const partsByPaper=new Map<string,[string,string]>();
  const paperParts=(paperId:string)=>{
   const cached=partsByPaper.get(paperId);if(cached)return cached;
   const paper=resources.get(paperId),canonical=paper?.entity_type==='paper_version'?paper.title:undefined;
   const name=resolvePaperTitle(canonical,packageId?singleOriginalTitles.get(paperId):undefined,paper?.title??originalTitles.get(paperId)??'论文');
   const parts:[string,string]=[name,libraryBibliographyText(paper)];partsByPaper.set(paperId,parts);return parts;
  };
  for(const paperId of papers){
   const parts=paperParts(paperId),name=parts[0],matched=all||matches(title,...parts);
   const children=(itemsByPaper.get(paperId)??[]).filter(i=>matched||matches(title,...parts,i.title,resources.get(i.resource_ref?.entity_id??'')?.title??''));
   if(children.length)branches.push({key:paperId,title:name,items:children,paperVersionId:paperId});
  }
  const shared=sharedItems.filter(i=>{
   const own=[title,i.title,resources.get(i.resource_ref?.entity_id??'')?.title??''];
   return all||matches(...own)||i.paper_version_ids.some(paperId=>matches(...own,...paperParts(paperId)));
  });
  if(shared.length)branches.push({key:'shared',title:packageId?'包级成果与附件':'独立笔记与资料',items:shared});
  if(branches.length)trees.push({key:id,...(packageId?{packageId}:{}),title,branches,count:branches.reduce((n,b)=>n+b.items.length,0)});
 };
 const packages=[...snapshot.packages].sort((a,b)=>a.sort_order-b.sort_order||a.imported_at.localeCompare(b.imported_at)||a.id.localeCompare(b.id));
 for(const p of packages)build(p.id,p.title,p.paper_version_ids,p.items,p.id);
 // Skim/deep artifacts already expose their canonical note in the package.
 // Do not present the same body again as an unrelated legacy attachment.
 const representedNotes=new Set(snapshot.packages.flatMap(p=>p.items.flatMap(i=>{const r=i.resource_ref&&resources.get(i.resource_ref.entity_id);return r?.note_id?[r.note_id]:r?.entity_type==='note'?[r.entity_id]:[];})));
 const legacy=snapshot.legacy.filter(i=>!(i.resource_ref?.entity_type==='note'&&representedNotes.has(i.resource_ref.entity_id)));
 if(legacy.length)build('legacy','已有资料',[...new Set(legacy.flatMap(i=>i.paper_version_ids))],legacy);
 return trees;
}
interface State{status:'idle'|'loading'|'ready'|'error';snapshot:ResourceLibrarySnapshot|null;query:string;message:string}
/** Stale refreshes never replace a newer directory. Expansion/search are view
 * preferences only, never rewritten into package or note entities.
 */
export class ResourceLibrarySession{
 private state:State={status:'idle',snapshot:null,query:'',message:''};private listeners=new Set<()=>void>();private epoch=0;
 private resources=new Map<string,LibraryResource>();
 constructor(private api:ResourceLibraryApi){}
 get=()=>this.state;subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn);};};
 private set(p:Partial<State>){this.state={...this.state,...p};for(const l of this.listeners)l();}
 search(query:string){this.set({query:query.slice(0,300)});}
 async refresh(){
  const epoch=++this.epoch;
  this.set({status:'loading',message:this.state.snapshot?'正在刷新资料，继续显示上次读取的目录。':''});
  try{
   const result=await withLocalReadDeadline(()=>this.api.listResourceLibrary());
   if(epoch!==this.epoch)return;
   if(!('packages'in result)){
    this.set({status:'error',message:result.message});
    return;
   }
   this.resources=new Map(result.resources.map(resource=>[resource.entity_id,resource]));
   this.set({status:'ready',snapshot:result,message:result.status==='read_only'?'目录含只读或暂不可解释的资料，原记录保留。':''});
  }catch(error){
   if(epoch!==this.epoch)return;
   this.set({status:'error',message:error instanceof LocalReadTimeout
    ?'资料列表读取超时，已有目录保留；可点击刷新重新读取。'
    :'资料列表暂时无法刷新，已有内容保留；可点击刷新重试。'});
  }
 }
 request(item:ReadingCatalogItem,packageId?:string):ResourceOpenRequest{
  if(item.state!=='available'||!item.resource_ref)throw Error('RESOURCE_NOT_PROVIDED');const r=this.resource(item);if(!r||r.entity_type!==item.resource_ref.entity_type)throw Error('RESOURCE_UNAVAILABLE');
  return{...(packageId?{packageId}:{}),resource:{entity_id:r.entity_id,entity_type:r.entity_type as ResourceOpenRequest['resource']['entity_type'],revision:r.revision},...(item.paper_version_ids.length===1?{paperVersionId:item.paper_version_ids[0]}:{}),intent:'new_view'};
 }
 resource(item:ReadingCatalogItem):LibraryResource|undefined{return this.resourceById(item.resource_ref?.entity_id);}
 resourceById(id:string|undefined):LibraryResource|undefined{return id===undefined?undefined:this.resources.get(id);}
}

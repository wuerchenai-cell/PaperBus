import {useEffect,useRef,useState} from 'react';
import type {ResourceLibraryApi,PackageReadingSources} from '../../shared/resource-library-api';
import type {ProjectContext} from '../../shared/project-context';
import './package-reading-sources.css';
import {withLocalReadDeadline,LocalReadTimeout} from '../async/local-read-deadline';

type Item=Extract<PackageReadingSources,{status:'ready'}>['items'][number];
type Api=Pick<ResourceLibraryApi,'resolveLibraryResource'>&{getProjectContext:()=>Promise<ProjectContext>};

/** These are package-level declarations, never evidence for an edited passage. */
export function PackageReadingSources({api,artifactId,revision,noteId,paperVersionId,assetSha256,onOpen}:{api:Api;artifactId:string;revision:number;noteId:string;paperVersionId:string;assetSha256:string;onOpen:(paperId:string,pageIndex:number|undefined,sha:string)=>void}){
 const [open,setOpen]=useState(false),[items,setItems]=useState<Item[]|null>(null),[notice,setNotice]=useState(''),[isImage,setIsImage]=useState(false);
 const sequence=useRef(0),identity=artifactId+'/'+revision+'/'+noteId+'/'+paperVersionId+'/'+assetSha256,latest=useRef(identity),project=useRef(''),opening=useRef(false),openAttempt=useRef(0);latest.current=identity;
 const [openingPage,setOpeningPage]=useState(false);
 useEffect(()=>()=>{sequence.current++;},[identity]);
 async function load(){
  if(open){sequence.current++;openAttempt.current++;opening.current=false;setOpeningPage(false);setOpen(false);setItems(null);setNotice('');return;}
  setOpen(true);setItems(null);setIsImage(false);setNotice('正在读取资料包声明的来源…');const turn=++sequence.current,owner=identity;
  try{
   const [before,result,after]=await withLocalReadDeadline(async()=>{
    const before=await api.getProjectContext();
    if(turn!==sequence.current||latest.current!==owner)throw Error('source read superseded');
    const result=await api.resolveLibraryResource({resource:{entity_id:artifactId,entity_type:'paper_artifact',revision},paperVersionId,intent:'open',includePackageSources:true});
    if(turn!==sequence.current||latest.current!==owner)throw Error('source read superseded');
    const after=await api.getProjectContext();return [before,result,after] as const;
   });
   if(turn!==sequence.current||latest.current!==owner)return;
   if(!before.path_key||before.path_key!==after.path_key)throw Error('project changed');
   if(result.status!=='ready'||result.artifact?.id!==artifactId||result.artifact.note_id!==noteId||result.artifact.paper_version_id!==paperVersionId||result.artifact.asset_sha256!==assetSha256||result.paper?.paperVersionId!==paperVersionId||result.paper.sha256!==assetSha256||!Number.isInteger(result.paper.pageCount)||result.paper.pageCount<1)throw Error('source unavailable');
   if(!result.packageSources){setNotice('这份成果没有来自阅读包的来源声明。');return;}
   if(result.packageSources.status!=='ready')throw Error('source unavailable');
   if(result.paper.source?.status==='unavailable')throw Error('original unavailable');
   const image=result.paper.source?.status==='ready'&&['png','jpeg'].includes(result.paper.source.format);
   if(result.packageSources.items.some(item=>item.paperVersionId!==paperVersionId||item.assetSha256!==assetSha256||item.locator.kind==='page'&&(item.locator.pageIndex>=result.paper!.pageCount||image&&item.locator.pageIndex!==0)))throw Error('source mismatch');
   project.current=before.path_key;setIsImage(image);setItems(result.packageSources.items);setNotice('');
  }catch(error){if(turn===sequence.current&&latest.current===owner){sequence.current++;setNotice(error instanceof LocalReadTimeout?'来源读取超时，正文保持。请收起后重新查看来源。':'声明的来源暂时无法读取，正文保持。请刷新资料库后重试。');}}
 }
 async function openPage(item:Item){
  if(item.locator.kind!=='page'||opening.current)return;const owner=identity,turn=sequence.current,attempt=++openAttempt.current;opening.current=true;setOpeningPage(true);setNotice('');
  try{const current=await withLocalReadDeadline(()=>api.getProjectContext());if(turn!==sequence.current||latest.current!==owner)return;if(!project.current||current.path_key!==project.current)throw Error('project changed');onOpen(item.paperVersionId,isImage?undefined:item.locator.pageIndex,item.assetSha256);}
  catch(error){if(turn===sequence.current&&latest.current===owner)setNotice(error instanceof LocalReadTimeout?'打开原文超时，当前阅读位置保持，请重试。':'项目已变化或原文暂不可用，未跳转；请重新查看来源。');}
  finally{if(attempt===openAttempt.current){opening.current=false;if(turn===sequence.current&&latest.current===owner)setOpeningPage(false);}}
 }
 return <section className="pb-package-reading-sources"><button type="button" aria-expanded={open} onClick={()=>void load()}>查看声明的来源</button>{open&&<div>
  <p>这是成果整体的来源声明，未逐段核验。请结合原文核对内容。</p>
  {notice&&<p role="status">{notice}</p>}{items&&!items.length&&<p>这份成果没有声明来源位置。</p>}
  {items&&<ul>{items.map((item,index)=>{const loc=item.locator,label=item.paperTitle+' · '+(loc.kind==='page'?(isImage?'图片原件':'第 '+(loc.pageIndex+1)+' 页'+(loc.printedPage?'（原文标页 '+loc.printedPage+'）':'')):loc.kind==='section'?loc.section:'第 '+loc.from+'–'+loc.to+' 行');return <li key={index}>{loc.kind==='page'?<button type="button" disabled={openingPage} onClick={()=>void openPage(item)}>{label}</button>:<span>{label}</span>}</li>;})}</ul>}
 </div>}</section>;
}

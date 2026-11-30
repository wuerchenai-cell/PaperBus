import{useEffect,useRef,useState}from'react';import{ViewTextSearch}from'./ViewTextSearch';import'./current-content-find.css';
export function CurrentContentFind({viewId,epoch,label,initialQuery,onClose}:{viewId:string;epoch:number;label:string;initialQuery?:string;onClose:()=>void}){
 const[query,setQuery]=useState(initialQuery??''),[result,setResult]=useState({count:0,active:0,limited:false,unavailable:false}),input=useRef<HTMLInputElement>(null),search=useRef<ViewTextSearch|null>(null);
 useEffect(()=>{if(initialQuery!==undefined)setQuery(initialQuery);input.current?.focus();input.current?.select();let active=true;if(initialQuery!==undefined)queueMicrotask(()=>{if(active){input.current?.focus();input.current?.select();}});return()=>{active=false;};},[epoch,viewId,initialQuery]);
 useEffect(()=>{
  let root:HTMLElement|null=null,engine:ViewTextSearch|null=null;
  let owners:HTMLElement[]=[],ancestors:HTMLElement[]=[];
  const ownerSelector='[data-view-id]';
  const selector='[data-view-id="'+viewId+'"]';
  const hidden='[hidden],[aria-hidden="true"]';
  const content='.pb-native-reading article,.tiptap,.pdf-tool-scroll,.pdf-page-text-view textarea[readonly]';
  const observer=new MutationObserver(records=>refresh(records));
  function parentElements(elements:HTMLElement[]) {
   const parents=new Set<HTMLElement>();
   for(const element of elements)for(let parent=element.parentElement;parent;parent=parent.parentElement)parents.add(parent);
   return [...parents];
  }
  function observe(nextOwners:HTMLElement[],nextAncestors:HTMLElement[]) {
   observer.disconnect();owners=nextOwners;ancestors=nextAncestors;
   if(!owners.length){observer.observe(document.body,{childList:true,subtree:true});return;}
   const attributes={attributes:true,attributeFilter:['hidden','aria-hidden','class','data-view-id']};
   for(const owner of owners)observer.observe(owner,{...attributes,childList:true,subtree:true,characterData:true});
   for(const parent of ancestors)if(!owners.includes(parent))observer.observe(parent,{...attributes,childList:true});
  }
  function refresh(records:MutationRecord[]=[]) {
   const nextOwners=Array.from(document.querySelectorAll<HTMLElement>(selector));
   const nextAncestors=parentElements(nextOwners);
   const moved=(before:HTMLElement[],after:HTMLElement[])=>before.length!==after.length||before.some((node,i)=>node!==after[i]);
   if(!records.length||moved(owners,nextOwners)||moved(ancestors,nextAncestors))observe(nextOwners,nextAncestors);
   let nextRoot:HTMLElement|null=null;
   for(const owner of owners){
    if(owner.closest(hidden))continue;
    const candidates=Array.from(owner.querySelectorAll<HTMLElement>(content));
    if(owner.matches(content))candidates.unshift(owner);
    nextRoot=candidates.find(candidate=>candidate.closest(ownerSelector)?.getAttribute('data-view-id')===viewId&&!candidate.closest(hidden))??null;
    if(nextRoot)break;
   }
   const changed=nextRoot!==root;
   if(changed){engine?.clear();engine=null;search.current=null;root=nextRoot;}
   if(!root){
    if(changed||!records.length)setResult({count:0,active:0,limited:false,unavailable:true});
    return;
   }
   if(!engine){engine=new ViewTextSearch(root);search.current=engine;}
   if(!changed&&records.length&&!records.some(record=>root!.contains(record.target)))return;
   const found=engine.search(query);
   setResult({...found,active:found.count?engine.move():0,unavailable:false});
  }
  refresh();
  return()=>{observer.disconnect();engine?.clear();if(search.current===engine)search.current=null;};
 },[viewId,query]);
 function move(direction:number){const active=search.current?.move(direction)??0;setResult(r=>({...r,active}));}
 return<section className="pb-current-find" data-native-overlay="true" role="search" aria-label="当前视图内查找" onKeyDown={e=>{if(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return;if(e.key==='Escape'){e.preventDefault();e.stopPropagation();onClose();}if(e.key==='Enter'){e.preventDefault();move(e.shiftKey?-1:1);}}}><label>{label}<input ref={input} aria-label="当前视图查找文字" value={query} maxLength={256} onChange={e=>setQuery(e.target.value)}/></label><span role="status">{result.unavailable?'此内容目前没有可查找的已显示文字层':result.limited?'仅显示前2000项或内容超出本地查找限额':result.active+' / '+result.count}</span><button type="button" disabled={!result.count} onClick={()=>move(-1)}>上一个</button><button type="button" disabled={!result.count} onClick={()=>move(1)}>下一个</button><button type="button" onClick={onClose}>关闭查找</button></section>;
}

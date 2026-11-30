import{useContext,createContext,useEffect,useMemo,useState}from'react';
import type{PaperAsset}from'../../shared/workspace-api';import type{ResourceLibraryApi,ResourceLibrarySnapshot}from'../../shared/resource-library-api';
import{paperDisplays,type PaperDisplay}from'../library/paper-display';
export const PaperDisplayContext=createContext<ReadonlyMap<string,PaperDisplay>>(new Map());
export function usePaperLabel(){const displays=useContext(PaperDisplayContext);return(id:string|undefined,fallback:string)=>id?(displays.get(id)?.label??fallback):fallback;}
export function usePaperDisplays(papers:readonly PaperAsset[],api:Partial<Pick<ResourceLibraryApi,'listResourceLibrary'>>,epoch=0,scope?:string|null){
 const[state,setState]=useState<{scope:typeof scope;snapshot:ResourceLibrarySnapshot}|null>(null);
 useEffect(()=>{let alive=true;setState(null);if(typeof api.listResourceLibrary==='function')void api.listResourceLibrary().then(snapshot=>{if(alive&&'resources'in snapshot)setState({scope,snapshot});}).catch(()=>{});return()=>{alive=false;};},[api,epoch,scope]);
 return useMemo(()=>paperDisplays(papers,state?.scope===scope?state?.snapshot:null),[papers,state,scope]);
}

import {useCallback,useEffect,useState} from 'react';
import {isProjectContext} from '../../shared/project-context';

type Status='loading'|'ready'|'error';
type Reader=()=>Promise<unknown>;
interface Identity {reader:Reader;status:Status;projectKey:string|null}

/** A failed identity read must neither unlock scoped commands nor unmount the
 * reader/editor tree. Changes of the owning port invalidate old replies. */
export function useProjectCommandIdentity(read:Reader){
 const [attempt,setAttempt]=useState(0),[value,setValue]=useState<Identity>(()=>({reader:read,status:'loading',projectKey:null}));
 useEffect(()=>{let live=true;setValue({reader:read,status:'loading',projectKey:null});
  void Promise.resolve().then(read).then(context=>{
   if(!isProjectContext(context))throw Error('PROJECT_IDENTITY_UNCONFIRMED');
   if(live)setValue({reader:read,status:'ready',projectKey:context.path_key});
  }).catch(()=>{if(live)setValue({reader:read,status:'error',projectKey:null});});
  return()=>{live=false;};
 },[read,attempt]);
 const retry=useCallback(()=>{setValue({reader:read,status:'loading',projectKey:null});setAttempt(value=>value+1);},[read]);
 const current=value.reader===read?value:{status:'loading' as const,projectKey:null};
 return{status:current.status,projectKey:current.projectKey,retry};
}

export function ProjectIdentityNotice({status,onRetry}:{status:Status;onRetry:()=>void}){
 if(status!=='error')return null;
 return <section className="wb-first-reading-status" role="status" aria-label="项目身份读取失败">
  <span>项目身份暂未确认，项目操作尚不可用。资料与输入保持，请重试读取项目身份。</span>
  <button type="button" onClick={onRetry}>重试读取项目身份</button>
 </section>;
}

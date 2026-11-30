import{useEffect,useRef,useState}from'react';
import type{ExportPackageResult,RestorePackageResult,OpenProjectResult}from'../../shared/research-package-api';
import type{PackagePreparationAttempt}from'./prepareResearchPackage';
export function ResearchPackageActions({onPrepare,onFinished,onRegisterRun}:{onRegisterRun?:(run:((kind:'export'|'restore'|'open')=>Promise<void>)|null)=>void;onPrepare:(attempt:PackagePreparationAttempt)=>Promise<boolean>;onFinished?:(attempt:PackagePreparationAttempt)=>void}){
 const[pending,setPending]=useState(false),[preparing,setPreparing]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[restored,setRestored]=useState<Extract<RestorePackageResult,{status:'restored'}>|null>(null);
 const active=useRef<symbol|null>(null),cancelPreparation=useRef<((message:string)=>void)|null>(null),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;cancelPreparation.current?.('准备窗口已关闭，未开始导出；保存中的草稿不会被撤回。');};},[]);
 async function run(kind:'export'|'restore'|'open'|'open-restored'){
  if(active.current)return;const identity=Symbol(kind);active.current=identity;setPending(true);setError('');setMessage('');let attempt:PackagePreparationAttempt|undefined,finished=false,timer:ReturnType<typeof setTimeout>|undefined;
  const finish=()=>{if(attempt&&!finished){finished=true;onFinished?.(attempt);}};
  const current=()=>mounted.current&&active.current===identity;
  try{
   if(kind==='export'){
    const controller=new AbortController();attempt={owner:'package-export-'+crypto.randomUUID(),signal:controller.signal};setPreparing(true);
    const cancelled=new Promise<boolean>(resolve=>{cancelPreparation.current=reason=>{if(active.current!==identity)return;controller.abort();finish();active.current=null;cancelPreparation.current=null;resolve(false);if(mounted.current){setPending(false);setPreparing(false);setError(reason);}};});
    timer=setTimeout(()=>cancelPreparation.current?.('保存准备超过15秒，已停止等待，未开始导出。现有内容保留，请确认保存回执后重试。'),15000);
    const prepared=await Promise.race([Promise.resolve().then(()=>onPrepare(attempt!)),cancelled]);clearTimeout(timer);timer=undefined;
    if(!current()||controller.signal.aborted)return;cancelPreparation.current=null;setPreparing(false);
    if(!prepared){setError('当前编辑尚未确认保存，研究包未导出，请保留窗口后重试。');return;}
   }
   let result:ExportPackageResult|RestorePackageResult|OpenProjectResult;
   if(kind==='export')result=await window.paperbusWorkspace.exportResearchPackage();else if(kind==='restore')result=await window.paperbusWorkspace.restoreResearchPackage();else if(kind==='open')result=await window.paperbusWorkspace.openResearchProject();else{if(!restored)return;result=await window.paperbusWorkspace.openRestoredProject({restore_id:restored.restore_id});}
   if(!current())return;
   if(result.status==='cancelled')setMessage('已取消，当前项目未改。');else if(result.status==='error')setError(result.message+(result.partial_project_path?' '+result.partial_project_path:''));else if(result.status==='exported')setMessage(`已导出研究包：${result.summary.papers} 份原件、${result.summary.notes} 篇笔记、${result.summary.views} 个视图、${result.summary.drafts} 份草稿。${result.file_path}`);else if(result.status==='restored'){setRestored(result);setMessage(`已恢复到新项目：${result.summary.papers} 份原件、${result.summary.notes} 篇笔记、${result.summary.views} 个视图、${result.summary.drafts} 份草稿。${result.project_path}`);}else setMessage('已请求在新窗口打开项目；当前窗口继续保留。');
  }catch{if(current())setError('项目操作尚未确认，当前项目保持，请重试。');}finally{if(timer)clearTimeout(timer);finish();if(active.current===identity){active.current=null;cancelPreparation.current=null;if(mounted.current){setPending(false);setPreparing(false);}}}
 }
 useEffect(()=>{onRegisterRun?.(run);return()=>onRegisterRun?.(null);});
 return<details className="wb-project-package" data-testid="research-package-actions"><summary>项目备份与恢复</summary><p>包含原件、笔记、来源、布局和草稿；恢复新建项目，不覆盖当前项目，不含网页登录态。</p><div><button disabled={pending} onClick={()=>void run('export')} data-testid="export-research-package">导出研究包</button><button disabled={pending} onClick={()=>void run('restore')} data-testid="restore-research-package">恢复为新项目</button><button disabled={pending} onClick={()=>void run('open')} data-testid="open-research-project">打开已有项目</button></div>{restored&&<button disabled={pending} onClick={()=>void run('open-restored')} data-testid="open-restored-project">在新窗口打开恢复项目</button>}{pending&&<p role="status">{preparing?'正在确认编辑与布局保存…':'正在处理项目文件…'}</p>}{preparing&&<button data-testid="cancel-package-preparation" onClick={()=>cancelPreparation.current?.('已取消准备，未开始导出。保存中的草稿不会被撤回，请确认回执后重试。')}>取消准备</button>}{message&&<p role="status" data-testid="research-package-result">{message}</p>}{error&&<p role="alert">{error}</p>}</details>;
}

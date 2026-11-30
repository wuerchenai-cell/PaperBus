import {useEffect,useRef,useState} from 'react';
import type {AssetRecoveryApi,AssetRecoveryGap,AssetRecoveryInspection} from '../../shared/asset-recovery-api';
import {LocalReadTimeout,withLocalReadDeadline} from '../async/local-read-deadline';

const labels={missing:'文件缺失',mismatch:'内容与原记录不同',unreadable:'无法安全读取'};
export function AssetRecoverySection({api,disabled,onBusy,onRestored}:{
  api:AssetRecoveryApi;disabled:boolean;onBusy:(value:boolean)=>void;onRestored:()=>Promise<void>;
}){
  const [result,setResult]=useState<AssetRecoveryInspection|null>(null);
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const [checking,setChecking]=useState(false);
  const [confirmed,setConfirmed]=useState(false);
  const runGeneration=useRef(0),inspectionGeneration=useRef(0);
  const operation=useRef(false),mounted=useRef(false),currentApi=useRef(api);
  const releaseBusy=useRef<((value:boolean)=>void)|null>(null);
  currentApi.current=api;
  function finish(){operation.current=false;const release=releaseBusy.current;releaseBusy.current=null;release?.(false);}
  useEffect(()=>{
    mounted.current=true;setResult(null);setConfirmed(false);setNotice('');setBusy(false);setChecking(false);
    return()=>{mounted.current=false;runGeneration.current++;inspectionGeneration.current++;finish();};
  },[api]);
  const active=(ticket:number,owner:AssetRecoveryApi)=>mounted.current&&ticket===runGeneration.current&&owner===currentApi.current;
  async function run(work:(ticket:number,owner:AssetRecoveryApi)=>Promise<unknown>,inspection=false){
    if(operation.current||disabled)return;
    const ticket=++runGeneration.current,owner=api;operation.current=true;releaseBusy.current=onBusy;
    setBusy(true);setChecking(inspection);onBusy(true);setNotice('');
    try{await work(ticket,owner);}
    catch(error){if(active(ticket,owner)){
      setConfirmed(false);
      setNotice(inspection?(error instanceof LocalReadTimeout?'缺失原件检查超时，未修改原件。可重新检查。':'缺失原件检查尚未完成，未修改原件。请重试。'):'找回结果尚未确认。请重新检查缺失原件。');
    }}
    finally{if(active(ticket,owner)){finish();setBusy(false);setChecking(false);}}
  }
  async function inspect(ticket:number,owner:AssetRecoveryApi){
    const inspection=++inspectionGeneration.current;setConfirmed(false);
    // Start the click-owned read now; unmounting must not schedule a new read.
    const pending=owner.inspectAssetRecovery();
    const next=await withLocalReadDeadline(()=>pending);
    if(active(ticket,owner)&&inspection===inspectionGeneration.current){setResult(next);setConfirmed(next.status==='ready');return next.status==='ready';}
    return false;
  }
  function stopInspection(){if(!checking)return;runGeneration.current++;inspectionGeneration.current++;finish();setBusy(false);setChecking(false);setConfirmed(false);setNotice('已停止等待缺失原件检查，未修改原件。底层读取可能仍在收尾，可重新检查。');}
  async function restore(gap:AssetRecoveryGap,ticket:number,owner:AssetRecoveryApi){
    if(!confirmed||result?.status!=='ready'||gap.status!=='missing')return;
    const request={commitId:result.commitId,headSha256:result.headSha256,assetSha256:gap.assetSha256,kind:gap.kind},refresh=onRestored;
    // A write keeps its original request until its receipt arrives. Only reads have a deadline.
    setConfirmed(false);
    const answer=await owner.restoreMissingAsset(request);
    if(!active(ticket,owner))return;
    if(answer.status==='error'){setNotice(answer.message+'（'+answer.code+'）');return;}
    if(answer.status==='cancelled'){setNotice('已取消选择。');return;}
    if(answer.commitId!==request.commitId||answer.assetSha256!==request.assetSha256){setNotice('找回回执与所选原件身份不匹配，未采用这份回执。请重新检查缺失原件。');return;}
    const success=answer.status==='restored'?'原件已按原摘要补回':'原件已在项目中（摘要已确认）';
    setNotice(success+'。正在重新核对项目。');
    let inspectionPending=false,refreshPending=false;
    try{inspectionPending=!await inspect(ticket,owner);}catch{inspectionPending=true;}
    if(!active(ticket,owner))return;
    try{await refresh();}catch{refreshPending=true;}
    if(!active(ticket,owner))return;
    setNotice(success+'。'+(inspectionPending?'缺失原件检查尚未完成，请重新检查。':'缺失原件检查已更新。')+(refreshPending?'工作台刷新尚未完成，可返回后刷新；补回结果保持。':''));
  }
  return <section aria-label="缺失原件" className="wb-missing-assets">
    <h3>找回缺失原件</h3>
    <p>先核对缺的是哪份文件，再选择当初导入的原件。软件按文件大小和 SHA-256 核对。</p>
    <button type="button" disabled={disabled||busy} onClick={()=>void run(inspect,true)}>检查缺失原件</button>{checking&&<button type="button" onClick={stopInspection}>停止检查</button>}
    {result?.status==='unavailable'&&<p role="alert">{result.message}（{result.code}）</p>}
    {result?.status==='ready'&&<>
      <p>{result.totalGaps?`当前提交有 ${result.totalGaps} 份原件需要核对。`:'当前提交的原件均可读取。'}</p>
      {result.totalGaps>result.gaps.length&&<p>先显示前 {result.gaps.length} 份，处理后可再次检查。</p>}
      <ul>{result.gaps.map(gap=><li key={gap.kind+':'+gap.assetSha256}>
        <strong>{gap.fileName}</strong> <span>{labels[gap.status]} · {gap.bytes.toLocaleString()} 字节</span>
        <details><summary>核对文件摘要</summary><code style={{overflowWrap:'anywhere'}}>{gap.assetSha256}</code></details>
        {gap.status==='missing'&&<button type="button" disabled={disabled||busy||!confirmed} aria-label={'找回 '+gap.fileName} onClick={()=>void run((ticket,owner)=>restore(gap,ticket,owner))}>选择原文件…</button>}
      </li>)}</ul>
    </>}
    {notice&&<p role="status">{notice}</p>}
  </section>;
}

import {useModalFocus} from '../ui/useModalFocus';
import type {AssetRecoveryApi} from '../../shared/asset-recovery-api';
import {AssetRecoverySection} from './AssetRecoverySection';
import {useEffect,useRef,useState} from 'react';
import type {VaultRecoveryApi,VaultRecoveryHealth,VaultHeadHealth} from '../../shared/vault-recovery-api';
import type {ResearchPackageApi,RestorePackageResult} from '../../shared/research-package-api';
import type {VerifiedRecoveryExportResult} from '../../shared/verified-recovery-api';
import {LocalReadTimeout,withLocalReadDeadline} from '../async/local-read-deadline';
const describe=(head:VaultHeadHealth)=>head.status==='valid'?`有效 · 修订 ${head.revision} · ${head.commitId}`:`不可完整读取 · ${head.code}`;
export function VaultRecoveryPanel({api,onClose,onRefresh}:{api:VaultRecoveryApi&ResearchPackageApi&Partial<AssetRecoveryApi>;onClose:()=>void;onRefresh?:()=>void|Promise<void>}){
 const [health,setHealth]=useState<VaultRecoveryHealth|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[restored,setRestored]=useState<Extract<RestorePackageResult,{status:'restored'}>|null>(null);
 const [relinkBusy,setRelinkBusy]=useState(false);
 const [checking,setChecking]=useState(false);
 const [healthConfirmed,setHealthConfirmed]=useState(false);
 const [recoveryConfirmed,setRecoveryConfirmed]=useState(false),[recoveryExport,setRecoveryExport]=useState<Extract<VerifiedRecoveryExportResult,{status:'exported'}>|null>(null);
 const locked=busy||relinkBusy;
 const assetApi=api.inspectAssetRecovery&&api.restoreMissingAsset?api as AssetRecoveryApi:null;
 const generation=useRef(0),dialog=useRef<HTMLElement>(null),currentApi=useRef(api);
 currentApi.current=api;
 const active=(ticket:number,owner:typeof api)=>ticket===generation.current&&owner===currentApi.current;
 useModalFocus(dialog,true,()=>{if(!locked)onClose();});
 async function inspect(){
  const ticket=++generation.current,owner=api;setBusy(true);setChecking(true);setHealthConfirmed(false);setRecoveryConfirmed(false);setMessage('');
  try{const next=await withLocalReadDeadline(()=>owner.readVaultRecovery());if(!active(ticket,owner))return false;setHealth(next);setHealthConfirmed(true);return true;}
  catch(error){if(active(ticket,owner))setMessage(error instanceof LocalReadTimeout?'健康检查超时，原项目未改动。可返回阅读或重新检查。':'健康检查暂未完成，原项目未改动。请稍后重试。');return false;}
  finally{if(active(ticket,owner)){setBusy(false);setChecking(false);}}
 }
 function stopInspection(){if(!checking||relinkBusy)return;generation.current++;setBusy(false);setChecking(false);setHealthConfirmed(false);setRecoveryConfirmed(false);setMessage('已停止等待本次检查，项目未改动。底层读取可能仍在收尾，可返回阅读或重新检查。');}
 useEffect(()=>{setHealth(null);setRestored(null);setRecoveryExport(null);setRelinkBusy(false);void inspect();return()=>{generation.current++;};},[api]);
 async function afterSourceRestored(){
  const owner=api,ticket=generation.current+1,refresh=onRefresh;
  const checked=await inspect();if(!active(ticket,owner))return;
  // A healthy result removes the missing-asset child. Keep its confirmed outcome
  // and any reading-refresh failure in this parent, which remains visible.
  setBusy(true);
  try{await refresh?.();if(active(ticket,owner))setMessage('原件补回已确认。'+(checked?'项目健康与工作台已重新核对。':'健康检查尚未完成，请重新检查；工作台已刷新。'));}
  catch{if(active(ticket,owner))setMessage('原件补回已确认。工作台刷新尚未完成，可返回阅读后刷新；补回结果保持。');throw new Error('Reading refresh pending');}
  finally{if(active(ticket,owner))setBusy(false);}
  if(!checked)throw new Error('Recovery health inspection pending');
 }
 async function restore(){if(busy)return;const ticket=++generation.current;setBusy(true);try{const result=await api.restoreResearchPackage();if(ticket!==generation.current)return;if(result.status==='restored'){setRestored(result);setMessage('研究包已恢复到新项目，原项目保持不变。请核对恢复的时间与内容。');}else if(result.status==='error')setMessage(result.message);else setMessage('已取消恢复，原项目未改动。');}catch{if(ticket===generation.current)setMessage('恢复结果未确认，请保留原项目并检查目标位置；不要覆盖原文件。');}finally{if(ticket===generation.current)setBusy(false);}}
 async function exportSelection(){
  if(locked||!healthConfirmed||health?.current.status!=='invalid'||!api.exportPartialRecovery)return;
  const owner=api,ticket=++generation.current;setBusy(true);setMessage('');
  try{const message=await owner.exportPartialRecovery!();if(active(ticket,owner))setMessage(message??'已取消选择。');}
  catch{if(active(ticket,owner))setMessage('未收到导出结果。请核对选择的目标位置，再重新检查项目。');}
  finally{if(active(ticket,owner))setBusy(false);}
 }
 async function exportRecovery(){
  if(locked||!healthConfirmed||!recoveryConfirmed||health?.status!=='recovered'||!health.available)return;
  const expected=health.available.commitId,ticket=++generation.current;setBusy(true);setMessage('正在准备上一完整提交的恢复副本；原目录保持。');
  try{const result=await api.exportVerifiedRecovery({expectedCommitId:expected,confirmed:true});if(ticket!==generation.current)return;
   if(result.status==='exported'){
    if(result.summary.commit_id!==expected||!/^[a-f0-9]{32}$/.test(result.export_id)||!/^[a-f0-9]{64}$/.test(result.sha256)||!Number.isSafeInteger(result.bytes)||result.bytes<1)throw Error('Wrong export receipt');
    setRecoveryExport(result);setMessage('已导出所选完整提交。可将这份副本恢复到全新项目，原目录和较新内容仍保留。');
   }else if(result.status==='error')setMessage(result.message+'（'+result.code+'）');else setMessage('已取消导出，原目录保持。');
  }catch{if(ticket===generation.current)setMessage('恢复副本导出回执未确认。请保留原目录并检查所选目标文件，不要覆盖原资料。');}finally{if(ticket===generation.current)setBusy(false);}
 }
 async function restoreExport(){
  if(locked||!recoveryExport)return;const own=recoveryExport,ticket=++generation.current;setBusy(true);setMessage('请选择新项目的父目录；不会覆盖原项目。');
  try{const result=await api.restoreVerifiedRecovery({export_id:own.export_id});if(ticket!==generation.current)return;
   if(result.status==='restored'){if(result.summary.commit_id!==own.summary.commit_id)throw Error('Wrong recovered commit');setRestored(result);setMessage('已从导出的完整提交恢复到新项目。请核对资料后打开，原受损目录仍保留。');}
   else if(result.status==='error')setMessage(result.message+'（'+result.code+'）');else setMessage('已取消新项目恢复，导出的研究包和原目录保持。');
  }catch{if(ticket===generation.current)setMessage('新项目恢复结果未确认，请核对选择的父目录；原目录和恢复包保持，不要覆盖它们。');}finally{if(ticket===generation.current)setBusy(false);}
 }
 async function open(){if(locked||!restored)return;const ticket=++generation.current,owner=api;setBusy(true);try{const result=await owner.openRestoredProject({restore_id:restored.restore_id});if(!active(ticket,owner))return;if(result.status==='error')setMessage(result.message);else if(result.status==='cancelled')setMessage('已取消切换，当前窗口与输入保留。');}catch{if(active(ticket,owner))setMessage('切换未确认，当前项目与输入保留。');}finally{if(active(ticket,owner))setBusy(false);}}
 return <div className="pb-agent-backdrop" data-native-overlay="true"><section ref={dialog} tabIndex={-1} className="pb-agent-dialog wb-research-dialog" role="dialog" aria-modal="true" aria-label="项目健康与恢复">
  <header><h2>项目健康与恢复</h2><button disabled={locked} onClick={onClose}>返回阅读</button></header>
  <div style={{padding:20,overflow:'auto',maxHeight:'70vh'}}>
   <p>这里检查正文提交及原件完整性。遗留写锁属于另一种故障，不会通过本入口解除写保护。</p>
   {busy&&<p role="status">正在处理，请保留当前窗口…</p>}{checking&&<button type="button" disabled={relinkBusy} onClick={stopInspection}>停止检查</button>}
   {health&&<><p role={health.status==='healthy'?'status':'alert'}>{health.message}</p><dl><dt>当前提交 HEAD</dt><dd>{describe(health.current)}</dd><dt>上一提交 HEAD.previous</dt><dd>{describe(health.previous)}</dd></dl>{health.available&&<p>可完整读取：修订 {health.available.revision}，{health.available.entities} 项记录，{health.available.assets} 份原件。此数量不包含未通过校验的较新内容，也不表示全部历史已恢复。</p>}</>}
   {health&&!healthConfirmed&&<p role="status">上方是上次检查结果，本次尚未确认；请重新检查后再选择恢复来源。</p>}
   {health?.status==='recovered'&&health.available&&typeof api.exportVerifiedRecovery==='function'&&<section aria-label="导出上一完整提交"><h3>从上一完整提交恢复到新项目</h3><p>可导出修订 {health.available.revision} 的已提交正文、原件及可验证历史。当前布局和显示设置、未提交草稿、外部任务现场及实验附件、网页会话与执行权限不随此副本恢复；它们仍留在原目录。</p><label><input type="checkbox" checked={recoveryConfirmed} disabled={locked||!healthConfirmed} onChange={e=>setRecoveryConfirmed(e.target.checked)}/>我理解：使用所示旧修订恢复，原目录保留，较新内容不会被假装已恢复。</label><div style={{marginTop:10}}><button type="button" disabled={locked||!healthConfirmed||!recoveryConfirmed} onClick={()=>void exportRecovery()}>导出上一完整提交的研究包…</button></div></section>}
   {recoveryExport&&<section aria-label="已导出的恢复副本"><h3>已导出修订 {recoveryExport.summary.revision}</h3><p>研究包：<code>{recoveryExport.file_path}</code></p><p>{recoveryExport.bytes} 字节 · SHA-256：<code>{recoveryExport.sha256}</code></p><button type="button" disabled={locked} onClick={()=>void restoreExport()}>将这份副本恢复到新项目…</button></section>}
   {health?.current.status==='invalid'&&api.exportPartialRecovery&&<section aria-label="逐项找回资料"><h3>逐项找回项目资料</h3><p>从受损修订中选择还能读取的笔记、原件、研究目标或比较矩阵，另存为 ZIP。清单会标出缺失的来源。</p><button type="button" disabled={locked||!healthConfirmed} onClick={()=>void exportSelection()}>选择要找回的资料…</button></section>}
   {assetApi&&health?.current.status==='invalid'&&<AssetRecoverySection api={assetApi} disabled={busy} onBusy={setRelinkBusy} onRestored={afterSourceRestored}/>}
   <p>已有研究包可以恢复到新项目。若原件已损坏或项目目录不能认证，请保留原目录。</p>
   <button disabled={locked} onClick={()=>void inspect()}>重新检查完整性</button>{' '}<button disabled={locked} onClick={()=>void restore()}>从已有研究包恢复到新项目…</button>
   {restored&&<><p>新项目位置：<code>{restored.project_path}</code></p><button disabled={locked} onClick={()=>void open()}>打开已恢复的新项目</button></>}
   {message&&<p role="status">{message}</p>}
  </div>
 </section></div>;
}

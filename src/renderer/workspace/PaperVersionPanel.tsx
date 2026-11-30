import{usePaperLabel}from'../reading/PaperDisplayContext';
import {useEffect,useRef,useState} from 'react';
import type {PaperAsset} from '../../shared/workspace-api';
import type {PaperVersionApi} from '../../shared/paper-version-api';
import './paper-version.css';
export function PaperVersionPanel({paper,papers,api,onSelect,onRefresh}:{paper:PaperAsset|null;papers:readonly PaperAsset[];api:PaperVersionApi;onSelect:(id:string)=>void;onRefresh:()=>void|Promise<void>}){
 const paperLabel=usePaperLabel();
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[failed,setFailed]=useState(false),pending=useRef(false),alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 if(!paper)return null;
 const versions=papers.filter(p=>p.paperId===paper.paperId);
 async function addVersion(){
  if(pending.current||!paper)return;
  pending.current=true;setBusy(true);setNotice('');setFailed(false);
  try{
   const result=await api.importPaperVersion({paperVersionId:paper.paperVersionId,expectedSha256:paper.sha256});
   if(result.status==='cancelled'){if(alive.current)setNotice('已取消选择，旧版本和原文件保持不变。');return;}
   if(result.status==='error'){if(alive.current){setFailed(true);setNotice(result.message);}return;}
   const text=result.status==='duplicate'?'此版本已在库中，没有新增副本。':'新版本已加入同一论文，旧窗口和引用保留。';
   try{await onRefresh();if(alive.current)setNotice(text);}
   catch{if(alive.current){setFailed(true);setNotice(text+' 列表刷新失败，请稍后重新打开资料列表。');}}
  }catch{if(alive.current){setFailed(true);setNotice('版本导入回执未确认。请核对资料列表后重试；旧版本与引用仍保留。');}}
  finally{pending.current=false;if(alive.current)setBusy(false);}
 }
 return <section className="paper-version-panel" aria-label="论文版本">
  <label>同一论文 · {versions.length} 个版本<select aria-label="同一论文的版本" value={paper.paperVersionId} disabled={busy} onChange={e=>onSelect(e.target.value)}>{versions.map(p=><option key={p.paperVersionId} value={p.paperVersionId}>{paperLabel(p.paperVersionId,p.fileName)} · {p.sha256.slice(0,8)}</option>)}</select></label>
  <button type="button" disabled={busy} onClick={()=>void addVersion()}>导入新 PDF 版本</button>
  <small>将所选 PDF 关联到当前论文，保留旧原件和全部旧引用。</small>
  {notice&&<p role={failed?'alert':'status'}>{notice}</p>}
 </section>;
}

import {useEffect,useRef,useState} from 'react';
import type {UiProblemReadResult} from '../../shared/ui-problem-api';
import {LocalReadTimeout,withLocalReadDeadline} from '../async/local-read-deadline';

export function UiProblemHistory(){
 const [result,setResult]=useState<UiProblemReadResult|null>(null),[attempt,setAttempt]=useState(0);
 const [readTimedOut,setReadTimedOut]=useState(false);
 const [exporting,setExporting]=useState(false),[exportStatus,setExportStatus]=useState('');
 const live=useRef(true),exportBusy=useRef(false);
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 async function exportDiagnostics(){
  const run=window.paperbusWorkspace?.exportUiProblems;if(!run||exportBusy.current)return;
  exportBusy.current=true;
  setExporting(true);setExportStatus('正在导出诊断…');
  try{const value=await run();if(live.current)setExportStatus(value.status==='exported'?'脱敏诊断已导出，可按需自行分享。':value.status==='cancelled'?'已取消导出。':'诊断未确认导出。'+value.code);}
  catch{if(live.current)setExportStatus('诊断未确认导出，请检查保存位置后重试。');}
  finally{exportBusy.current=false;if(live.current)setExporting(false);}
 }
 useEffect(()=>{let live=true;setResult(null);setReadTimedOut(false);
  const read=window.paperbusWorkspace?.readUiProblems;
  if(!read){setResult({status:'error',code:'UI_DIAGNOSTIC_UNAVAILABLE'});return;}
  void withLocalReadDeadline(()=>read()).then(value=>{if(live)setResult(value);}).catch(error=>{if(live){setReadTimedOut(error instanceof LocalReadTimeout);setResult({status:'error',code:'UI_DIAGNOSTIC_UNAVAILABLE'});}});
  return()=>{live=false;};
 },[attempt]);
 return <section aria-label="本地界面诊断"><h3>本地界面诊断</h3>
  <p>保留最近100条错误编号、时间、组件与异常类型，重开软件后可查看。未记录正文、文件路径、网址、账号或原始错误消息，也不会自动上传。</p>
  {!result?<p role="status">正在读取本地记录…</p>:result.status==='error'?<p role="status">{readTimedOut?'本地诊断读取超时，原记录保留，请重新读取诊断。':'本地诊断暂时无法读取，原记录保留。'}UI_DIAGNOSTIC_UNAVAILABLE</p>:<>
   <p>{result.entries.length?`最近 ${result.entries.length} 条记录`:'暂无已保存的界面异常记录'}</p>
   <label>需要反馈时，可自行选择并复制下面的摘要<textarea aria-label="本地诊断摘要" readOnly rows={7}
    value={JSON.stringify({format:'paperbus-ui-diagnostic-v1',entries:result.entries},null,2)}/></label>
  </>}
  <button type="button" onClick={()=>setAttempt(value=>value+1)}>重新读取诊断</button>
  {window.paperbusWorkspace?.exportUiProblems&&<button type="button" disabled={exporting||result?.status!=='ready'} onClick={()=>void exportDiagnostics()}>导出脱敏诊断…</button>}
  {exportStatus&&<p role="status">{exportStatus}</p>}
 </section>;
}

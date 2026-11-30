import {useEffect,useMemo,useRef,useState} from 'react';

/** Preview size never determines the bytes offered for explicit recovery. */
export function RecoveryDraftCopy({raw}:{raw:unknown}) {
  const text=useMemo(()=>{
    try{return JSON.stringify(raw,null,2)??String(raw);}
    catch{return String(raw);}
  },[raw]);
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[fallback,setFallback]=useState(false);
  const owner=useRef({text}),pending=useRef<object|null>(null),alive=useRef(true);
  // Invalidate synchronously on changed content, before effect cleanup runs.
  if(owner.current.text!==text){owner.current={text};pending.current=null;}
  useEffect(()=>{setBusy(false);setNotice('');setFallback(false);},[text]);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;pending.current=null;};},[]);
  async function copy(){
    if(pending.current)return;
    const source=owner.current,attempt={};pending.current=attempt;setBusy(true);setNotice('');
    const current=()=>alive.current&&owner.current===source&&pending.current===attempt;
    try{
      if(!navigator.clipboard?.writeText)throw Error('Clipboard unavailable');
      await navigator.clipboard.writeText(source.text);
      if(current())setNotice('完整原稿 JSON 已复制；未改动工作区原稿。');
    }catch{
      if(current()){setFallback(true);setNotice('复制未确认。可选择下方完整 JSON，使用系统复制快捷键；工作区原稿保持。');}
    }finally{
      if(current()){pending.current=null;setBusy(false);}
    }
  }
  return <>
    <pre className="pb-tc-code-block" data-testid="tensor-draft-raw">{text.slice(0,200000)}</pre>
    {text.length>200000&&<p>这里仅预览前 200000 个字符；复制包含完整 JSON（{text.length} 个字符）。</p>}
    <div className="pb-tc-actions" style={{justifyContent:'flex-start'}}>
      <button type="button" className="pb-tc-btn" disabled={busy} aria-busy={busy} onClick={()=>void copy()}>复制原稿 JSON</button>
      {busy&&<span role="status">正在等待复制结果…</span>}
    </div>
    {notice&&<p role="status">{notice}</p>}
    {fallback&&<label>完整原稿 JSON<textarea aria-label="完整原稿 JSON" value={text} readOnly rows={8} style={{width:'100%',boxSizing:'border-box'}}/></label>}
  </>;
}

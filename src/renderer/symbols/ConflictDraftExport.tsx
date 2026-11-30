import {useEffect,useRef,useState} from 'react';

/** Browser download requests have no durable-save receipt. Keep that fact
 * separate from explicit clipboard confirmation and the visible rescue copy. */
export function ConflictDraftExport({viewId,getDraft}:{viewId:string;getDraft:()=>unknown}){
 const [text,setText]=useState(''),[notice,setNotice]=useState(''),[copying,setCopying]=useState(false);
 const alive=useRef(true),busy=useRef(false);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 function download(){
  if(busy.current)return;let url='';
  try{
   const body=JSON.stringify(getDraft(),null,2);setText(body);setNotice('');
   url=URL.createObjectURL(new Blob([body],{type:'application/json'}));
   const anchor=document.createElement('a');anchor.href=url;anchor.download=`symbol-conflict-draft-${viewId}-${Date.now()}.json`;anchor.click();
   setNotice('已发起副本下载，请检查保存结果；确认前保留原输入。');
  }catch{setNotice('副本下载未确认。可选择下方 JSON，或主动复制；原输入保持。');}
  finally{if(url)URL.revokeObjectURL(url);}
 }
 async function copy(){
  if(busy.current||!text)return;busy.current=true;setCopying(true);
  try{if(!navigator.clipboard?.writeText)throw Error('Clipboard unavailable');await navigator.clipboard.writeText(text);if(alive.current)setNotice('副本 JSON 已复制，请在目标位置保存；原输入保持。');}
  catch{if(alive.current)setNotice('复制未确认，请选中下方 JSON 使用系统复制；原输入保持。');}
  finally{busy.current=false;if(alive.current)setCopying(false);}
 }
 return <section className="wb-symbol-draft-export nodrag nowheel nopan"><button type="button" disabled={copying} onClick={download}>导出冲突草稿副本</button>{notice&&<p role="status">{notice}</p>}{text&&<details open><summary>点击导出时的草稿副本</summary><textarea aria-label="冲突草稿副本 JSON" readOnly value={text} rows={6} onFocus={event=>event.currentTarget.select()} style={{width:'100%',boxSizing:'border-box'}}/><button type="button" disabled={copying} onClick={()=>void copy()}>{copying?'正在复制…':'复制副本 JSON'}</button></details>}</section>;
}

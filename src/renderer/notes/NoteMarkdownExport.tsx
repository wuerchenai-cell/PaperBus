import {useEffect,useRef,useState} from 'react';
import {ExportNoteResultSchema,type ExportNoteResult} from '../../shared/export-api';
type Props={noteId?:string;revision?:number;disabled?:boolean;onBusy?:(value:boolean)=>void};
export function NoteMarkdownExport(props:Props){
 return <MarkdownForNote key={props.noteId??''} {...props}/>;
}
function MarkdownForNote({noteId,revision,disabled=false,onBusy}:Props){
 const [pending,setPending]=useState(false);
 const [result,setResult]=useState<ExportNoteResult|null>(null);
 const alive=useRef(true),lock=useRef(false),busyCallback=useRef(onBusy);
 busyCallback.current=onBusy;
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;if(lock.current)busyCallback.current?.(false);};},[]);
 async function exportNote(){
  if(!noteId||disabled||lock.current)return;
  lock.current=true;setPending(true);setResult(null);busyCallback.current?.(true);
  const expectedRevision=typeof revision==='number'&&Number.isSafeInteger(revision)&&revision>0?revision:undefined;
  try{
   const raw=await window.paperbusWorkspace.exportNoteMarkdown({note_id:noteId,...(expectedRevision===undefined?{}:{expectedRevision})});
   if(!alive.current)return;
   const parsed=ExportNoteResultSchema.safeParse(raw);
   if(!parsed.success||parsed.data.status==='saved'&&(parsed.data.note_id!==noteId||expectedRevision!==undefined&&parsed.data.revision!==expectedRevision)){
    setResult({status:'error',code:'EXPORT_RECEIPT_MISMATCH',message:'导出回执身份、版本或文件信息不匹配，尚未确认成功。请核对目标文件后重试；笔记与草稿保持。'});return;
   }
   setResult(parsed.data);
  }catch{if(alive.current)setResult({status:'error',code:'EXPORT_UNCONFIRMED',message:'导出尚未确认，请保留笔记并重试。'});}
  finally{lock.current=false;if(alive.current){setPending(false);busyCallback.current?.(false);}}
 }
 return <div className="wb-note-export">
  <button type="button" disabled={!noteId||pending||disabled} onClick={()=>void exportNote()} data-testid="export-note-markdown">{pending?'正在另存…':'导出所选已提交笔记'}</button>
  <small>Markdown · 不包含未提交草稿</small>
  {result?.status==='saved'&&<div role="status" data-testid="note-export-result"><p>已导出正文 r{result.revision} · {result.bytes} 字节</p><small>{result.file_path}</small>{result.losses.length>0&&<details><summary>转换说明 {result.losses.length} 项</summary><ul>{result.losses.map((loss,i)=><li key={i}>{loss.message}</li>)}</ul></details>}</div>}
  {result?.status==='saved'&&revision!==undefined&&result.revision!==revision&&<p role="note">当前正文已到 r{revision}，当前修订尚未导出；上面回执仅对应 r{result.revision}。</p>}
  {result?.status==='cancelled'&&<p role="status">已取消，没有导出文件。</p>}
  {result?.status==='error'&&<p role="alert">{result.message}</p>}
 </div>;
}

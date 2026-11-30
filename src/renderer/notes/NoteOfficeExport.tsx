import{useState,useRef,useEffect}from'react';import {OfficeExportResultSchema,type OfficeExportResult,type OfficeExportFormat,type OfficeCitationStyle}from'../../shared/office-export-api';
type Props={noteId?:string;dirty?:boolean;revision?:number;disabled?:boolean;onBusy?:(value:boolean)=>void};
export function NoteOfficeExport({noteId,dirty,revision,disabled,onBusy}:Props){
 // A library selector can replace the note while a native picker or its reply
 // is pending. Give the replacement its own state, even for A -> B -> A.
 return <NoteOfficeExportForNote key={noteId??''} noteId={noteId} dirty={dirty} revision={revision} disabled={disabled} onBusy={onBusy}/>;
}
function NoteOfficeExportForNote({noteId,dirty,revision,disabled=false,onBusy}:Props){
 const[pending,setPending]=useState<OfficeExportFormat|null>(null),[result,setResult]=useState<OfficeExportResult|null>(null);const[style,setStyle]=useState<OfficeCitationStyle>('gbt7714-2015-numeric');
 const alive=useRef(true),lock=useRef(false),busyCallback=useRef(onBusy);busyCallback.current=onBusy;
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;if(lock.current)busyCallback.current?.(false);};},[]);
 async function run(format:OfficeExportFormat){
  if(!noteId||disabled||lock.current)return;
  lock.current=true;setPending(format);setResult(null);busyCallback.current?.(true);
  const expectedRevision=typeof revision==='number'&&Number.isSafeInteger(revision)&&revision>0?revision:undefined;
  try{
   const raw=await window.paperbusWorkspace.exportNoteOffice({note_id:noteId,format,citation_style:style,...(expectedRevision===undefined?{}:{expectedRevision})});
   if(!alive.current)return;
   const parsed=OfficeExportResultSchema.safeParse(raw);
   if(!parsed.success||parsed.data.status==='saved'&&(parsed.data.note_id!==noteId||parsed.data.format!==format||expectedRevision!==undefined&&parsed.data.revision!==expectedRevision)){
    setResult({status:'error',code:'EXPORT_RECEIPT_MISMATCH',message:'导出回执身份、版本或文件信息不匹配，尚未确认成功。请核对目标文件后重试；笔记和草稿保持。'});return;
   }
   setResult(parsed.data);
  }catch{if(alive.current)setResult({status:'error',code:'EXPORT_UNCONFIRMED',message:'导出尚未确认，请保留笔记并重试。'});}
  finally{lock.current=false;if(alive.current){setPending(null);busyCallback.current?.(false);}}
 }
 return<div className="wb-note-office-export" data-note-id={noteId}>
  <label>引用样式
   <select aria-label="引用样式" data-testid="office-citation-style" value={style} disabled={pending!==null||disabled} onChange={e=>setStyle(e.target.value as OfficeCitationStyle)}>
    <option value="gbt7714-2015-numeric">GB/T 7714-2015（顺序编码）</option>
    <option value="ieee">IEEE</option>
   </select>
  </label>
  <button type="button" disabled={!noteId||pending!==null||disabled} onClick={()=>void run('docx')} data-testid="export-note-docx">{pending==='docx'?'正在导出 Word…':'导出 Word（DOCX）'}</button>
  <button type="button" disabled={!noteId||pending!==null||disabled} onClick={()=>void run('pptx')} data-testid="export-note-pptx">{pending==='pptx'?'正在导出 PPT…':'导出演示（PPTX）'}</button>
  <small>仅导出已提交 revision；公式为可编辑 OMML</small>
  {dirty&&<p role="note">当前视图有未提交草稿，导出的是已提交正文，草稿不会被自动保存。</p>}
  {result?.status==='saved'&&<div role="status" data-testid="note-office-result"><p>已导出 {result.format.toUpperCase()} r{result.revision} · {result.bytes} 字节 · 公式 {result.formula_count} 个</p><small>{result.file_path}</small>{result.degraded.length>0&&<details><summary>降级说明 {result.degraded.length} 项</summary><ul>{result.degraded.map((d,i)=><li key={i}>{d.detail}</li>)}</ul></details>}{result.diagnostics.length>0&&<details><summary>诊断 {result.diagnostics.length} 项</summary><ul>{result.diagnostics.map((d,i)=><li key={i}>{d.code}: {d.detail}</li>)}</ul></details>}</div>}
  {result?.status==='saved'&&revision!==undefined&&result.revision!==revision&&<p role="note">当前正文已到 r{revision}，当前修订尚未导出；上面回执仅对应 r{result.revision}。</p>}
  {result?.status==='cancelled'&&<p role="status">已取消，没有导出文件。</p>}{result?.status==='error'&&<p role="alert">{result.message}</p>}
 </div>;
}

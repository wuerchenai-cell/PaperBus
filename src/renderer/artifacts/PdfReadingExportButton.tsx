import {useEffect,useRef,useState} from 'react';
import type {PaperAsset} from '../../shared/workspace-api';
import {PdfReadingExportResultSchema,type PdfReadingExportApi} from '../../shared/pdf-reading-export-api';

export function PdfReadingExportButton({paper,api,disabled=false,onBusy}:{paper:PaperAsset|null;api:PdfReadingExportApi;disabled?:boolean;onBusy?:(busy:boolean)=>void}){
 return <ReadingExportForSource key={JSON.stringify([paper?.paperVersionId,paper?.sha256])} paper={paper} api={api} disabled={disabled} onBusy={onBusy}/>;
}
function ReadingExportForSource({paper,api,disabled=false,onBusy}:{paper:PaperAsset|null;api:PdfReadingExportApi;disabled?:boolean;onBusy?:(busy:boolean)=>void}){
 const running=useRef(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState<{key:string;text:string}|null>(null);
 const alive=useRef(true),busyCallback=useRef(onBusy);busyCallback.current=onBusy;
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;if(running.current)busyCallback.current?.(false);};},[]);
 const key=paper?JSON.stringify([paper.paperVersionId,paper.sha256]):'',current=useRef(key);current.current=key;
 async function run(){
  if(!paper||disabled||running.current)return;
  const source=key;running.current=true;setBusy(true);busyCallback.current?.(true);setNotice(null);
  try{
   const parsed=PdfReadingExportResultSchema.safeParse(await api.exportReadingPdf({paperVersionId:paper.paperVersionId,assetSha256:paper.sha256}));
   if(!alive.current||current.current!==source)return;
   if(!parsed.success||parsed.data.status==='saved'&&(parsed.data.paper_version_id!==paper.paperVersionId||parsed.data.asset_sha256!==paper.sha256))throw Error('PDF导出回执来源或文件信息不匹配，请核对目标文件后重试；原文和摘录保持。');
   const result=parsed.data;
   const text=result.status==='saved'?`已另存 ${result.excerpts} 条摘录、${result.annotations} 处标记（其中个人批注 ${result.personal_annotations??0} 条）。${result.reading_copy?'输出为 PDF 阅读副本。':''}原文件与库内记录保持。`:result.status==='cancelled'?'已取消，原文与摘录保持。':result.message+'（'+result.code+'）';
   setNotice({key:source,text});
  }catch(error){if(alive.current&&current.current===source)setNotice({key:source,text:error instanceof Error&&error.message.includes('回执')?error.message:'导出回执尚未确认，请核对目标文件后重试；原文和摘录保持。'});}
  finally{running.current=false;if(alive.current){setBusy(false);busyCallback.current?.(false);}}
 }
 return <section aria-label="导出阅读批注"><button type="button" disabled={disabled||busy||!paper} onClick={()=>void run()}>{busy?'正在准备带批注 PDF…':'导出带批注的 PDF'}</button><p>将本篇已保存的摘录和个人批注一起导出，保留高亮、下划线、评论、标签和来源信息。另存新 PDF，不包含未提交草稿或 AI 回答。</p>{notice?.key===key&&<p role="status">{notice.text}</p>}</section>;
}

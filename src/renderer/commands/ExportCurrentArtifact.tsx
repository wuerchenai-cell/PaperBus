import {PdfReadingExportButton} from '../artifacts/PdfReadingExportButton';
import{useState,useRef,useEffect}from'react';import type{ToolViewInstance}from'../../shared/workspace';import type{PaperAsset}from'../../shared/workspace-api';import{NoteMarkdownExport}from'../notes/NoteMarkdownExport';import{NoteOfficeExport}from'../notes/NoteOfficeExport';import type{HtmlMetadata}from'../../shared/html-artifact-api';import type{ExportHtmlResult}from'../../shared/html-export-api';import type{ComparisonExportResult}from'../../shared/comparison-export-api';
import {OriginalSourceExportResultSchema} from '../../shared/source-api';import {useModalFocus} from '../ui/useModalFocus';
import {ExportHtmlResultSchema} from '../../shared/html-export-api';
import {ComparisonExportResultSchema} from '../../shared/comparison-export-api';
type Props={view:ToolViewInstance;papers:readonly PaperAsset[];title:string;noteRevision?:number;onClose:()=>void;onHtml:(html:HtmlMetadata)=>Promise<ExportHtmlResult>;onCompare:(id:string)=>Promise<ComparisonExportResult>};
export function ExportCurrentArtifact(props:Props){
 const version=props.view.resource_refs.find(ref=>ref.entity_type==='paper_version'),paper=props.papers.find(item=>item.paperVersionId===version?.entity_id);
 const identity=JSON.stringify([props.view.view_id,props.view.tool_type,props.view.resource_refs,paper?.sha256,paper?.source]);
 return <ExportForSource key={identity} {...props}/>;
}
function ExportForSource({view,papers,title,noteRevision,onClose,onHtml,onCompare}:Props){
 const[busy,setBusy]=useState(false),[message,setMessage]=useState(''),dialog=useRef<HTMLElement>(null),alive=useRef(true),lock=useRef(false),childBusy=useRef(false);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const close=()=>{if(!lock.current&&!childBusy.current)onClose();};useModalFocus(dialog,true,close);
 const onChildBusy=(value:boolean)=>{childBusy.current=value;setBusy(value);};
 const readingRef=view.tool_type==='pdf'?view.resource_refs.find(ref=>ref.entity_type==='paper_version'):null,readingPaper=papers.find(paper=>paper.paperVersionId===readingRef?.entity_id&&paper.sha256===readingRef?.asset_sha256)??null;
 async function exportOriginal(){
  if(lock.current||childBusy.current)return;lock.current=true;setBusy(true);setMessage('');
  try{
   const binding=view.resource_refs.find(r=>r.entity_type==='paper_version'),paper=papers.find(p=>p.paperVersionId===binding?.entity_id);
   if(!paper||paper.sha256!==binding?.asset_sha256||paper.source?.status==='unavailable')throw Error('原件身份暂不可核对，请检查当前来源。');
   const source=paper.source,expectedSha256=source?.status==='ready'?source.sha256:paper.sha256;
   const parsed=OriginalSourceExportResultSchema.safeParse(await window.paperbusWorkspace.exportOriginalSource({paperVersionId:paper.paperVersionId,expectedSha256}));
   if(!alive.current)return;
   if(!parsed.success||parsed.data.status==='saved'&&(parsed.data.sha256!==expectedSha256||source?.status==='ready'&&parsed.data.bytes!==source.byteSize))throw Error('原件导出回执身份或大小不匹配，尚未确认成功；请核对目标文件后重试。');
   const result=parsed.data;setMessage(result.status==='saved'?'已按原始字节导出文件。':result.status==='cancelled'?'已取消导出。':result.message);
  }catch(error){if(alive.current)setMessage(error instanceof Error?error.message:'原件导出未确认，请核对当前来源后重试，原文件保留。');}
  finally{lock.current=false;if(alive.current)setBusy(false);}
 }
 async function run(){
  if(lock.current||childBusy.current)return;lock.current=true;setBusy(true);setMessage('');
  try{
   let result:ExportHtmlResult|ComparisonExportResult;
   if(view.tool_type==='html'){
    const paper=view.resource_refs.find(r=>r.entity_type==='paper_version'),html=view.resource_refs.find(r=>r.entity_type==='paper_html');
    if(!paper?.asset_sha256||!html)throw Error('No exact source');
    const found=await window.paperbusWorkspace.listPaperHtml({paperVersionId:paper.entity_id,assetSha256:paper.asset_sha256});
    if(!alive.current)return;
    if(found.status!=='ready')throw Error('No current source');
    const item=found.artifacts.find(h=>h.id===html.entity_id&&h.revision===html.revision);if(!item)throw Error('Changed source');
    const parsed=ExportHtmlResultSchema.safeParse(await onHtml(item));
    if(!alive.current)return;
    if(!parsed.success||parsed.data.status==='saved'&&(parsed.data.html_id!==html.entity_id||parsed.data.html_revision!==html.revision||parsed.data.paper_version_id!==paper.entity_id||parsed.data.asset_sha256!==paper.asset_sha256))throw Error('交互HTML导出回执身份或版本不匹配，尚未确认成功；请核对目标文件。');
    result=parsed.data;
   }else{
    const parsed=ComparisonExportResultSchema.safeParse(await onCompare(view.view_id));
    if(!alive.current)return;
    if(!parsed.success)throw Error('比较导出回执文件或修订信息不匹配，尚未确认成功；请核对目标文件。');
    result=parsed.data;
   }
   if(alive.current)setMessage(result.status==='saved'?'成果已导出，原件与已有编辑保留。':result.status==='cancelled'?'已取消导出。':result.message);
  }catch(error){if(alive.current)setMessage(error instanceof Error&&error.message.includes('回执')?error.message:'导出回执尚未确认，原成果保留；请在原视图核对后重试。');}
  finally{lock.current=false;if(alive.current)setBusy(false);}
 }
 const noteId=view.resource_refs.find(r=>r.entity_type==='note')?.entity_id;
 return <div className="pb-agent-backdrop" data-native-overlay="true"><section ref={dialog} tabIndex={-1} className="pb-agent-dialog" role="dialog" aria-modal="true" aria-label="导出当前成果"><header><h2>导出当前成果</h2><button type="button" disabled={busy} onClick={close}>关闭</button></header><p>视图：{title}。仅导出已提交正文；未提交草稿保留，不会自动覆盖。</p>{view.tool_type==='note'?<><NoteMarkdownExport noteId={noteId} revision={noteRevision} disabled={busy} onBusy={onChildBusy}/><NoteOfficeExport noteId={noteId} revision={noteRevision} disabled={busy} onBusy={onChildBusy}/></>:['html','compare'].includes(view.tool_type)?<button type="button" disabled={busy} onClick={()=>void run()}>{view.tool_type==='html'?'导出交互HTML':'导出当前比较'}</button>:<button type="button" disabled={busy} onClick={()=>void exportOriginal()}>按原始字节导出原件</button>}{readingPaper&&<PdfReadingExportButton paper={readingPaper} api={window.paperbusWorkspace} disabled={busy} onBusy={onChildBusy}/>}<p role="status">{message}</p></section></div>;
}

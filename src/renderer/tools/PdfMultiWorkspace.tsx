import {useEffect,useState} from 'react';
import type {PaperAsset} from '../../shared/workspace-api';
import type {ToolViewInstance,ViewCommand,WorkspaceDocument} from '../../shared/workspace';
import {applyViewCommand} from '../../domain/workspace/runtime';
import {PdfTool} from './PdfTool';
import './pdf-multi-workspace.css';

function pdfView(asset:PaperAsset,order:number):ToolViewInstance {
 return {view_id:'view_'+crypto.randomUUID().replaceAll('-',''),tool_type:'pdf',tool_version:'1.0.0',state_version:1,z_order:order,rect:{x:0,y:order*460,width:640,height:440},resource_refs:[{entity_id:asset.paperVersionId,entity_type:'paper_version',binding:'fixed',revision:1,paper_version_id:asset.paperVersionId,asset_sha256:asset.sha256}],local_state:{page_index:0,pdf_scale:1,scroll_left:0,scroll_top:0,mode:'original'}};
}
export function PdfMultiWorkspace({papers}:{papers:readonly PaperAsset[]}){
 const [doc,setDoc]=useState<WorkspaceDocument>({workspace_id:'ws_pdf_multiview',schema_version:1,revision:1,view_instances:[],viewport:{x:0,y:0,zoom:1},dock_layout:null,presentation:'docked'});
 const [paperId,setPaperId]=useState(''),[axis,setAxis]=useState<'vertical'|'horizontal'>('vertical');
 const selected=papers.find(p=>p.paperVersionId===paperId)??papers[0];
 const command=(action:ViewCommand)=>setDoc(current=>applyViewCommand(current,action));
 useEffect(()=>{if(papers.length&&doc.view_instances.length===0&&doc.revision===1){setDoc(current=>current.revision===1?applyViewCommand(current,{type:'OpenResourceView',view:pdfView(papers[0],0)}):current);}},[papers,doc.view_instances.length,doc.revision]);
 return <section className="cw-pdf-workspace" aria-label="PDF 多视图工作台">
  <header><div><h1>文献对照</h1><p>同一份原件，多个独立阅读位置</p></div><div className="cw-pdf-actions">
   <select aria-label="添加视图的文献" value={selected?.paperVersionId??''} onChange={e=>setPaperId(e.target.value)}>{papers.map(p=><option value={p.paperVersionId} key={p.paperVersionId}>{p.fileName}</option>)}</select>
   <button type="button" disabled={!selected} onClick={()=>selected&&command({type:'OpenResourceView',view:pdfView(selected,doc.view_instances.length)})}>再开一个视图</button>
   <button type="button" onClick={()=>setAxis(a=>a==='vertical'?'horizontal':'vertical')}>{axis==='vertical'?'左右对照':'上下对照'}</button>
  </div></header>
  {!doc.view_instances.length&&<div className="cw-pdf-empty">先导入一份 PDF，再打开独立阅读视图。</div>}
  <div className="cw-pdf-grid" data-axis={axis} data-testid="pdf-multi-grid">{doc.view_instances.map((view,index)=>{
   const asset=papers.find(p=>p.paperVersionId===view.resource_refs[0]?.entity_id)??null;
   return <article key={view.view_id} className="cw-pdf-instance" data-pdf-instance={view.view_id}><div className="cw-pdf-instance-heading"><span>视图 {index+1} · {asset?.fileName??'原件不可用'}</span><button type="button" aria-label={`关闭 ${view.view_id}`} onClick={()=>command({type:'RemoveView',view_id:view.view_id})}>关闭视图</button></div><PdfTool view={view} asset={asset} onCommand={command}/></article>;
  })}</div>
 </section>;
}

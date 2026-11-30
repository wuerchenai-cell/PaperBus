import {useEffect,useState} from 'react';
import './third-party-notices.css';
interface NoticeDocument {file:string;bytes:number;sha256:string;text:string}
interface NoticeEntry {ecosystem:string;name:string;version:string;declaredLicense:string;origins:string[];documents:NoticeDocument[];review:string;distributionFiles?:{file:string;bytes:number;sha256:string}[]}
interface NoticeCatalog {format:string;generatedAt:string;entries:NoticeEntry[]}
const loadBundledNotices=()=>import('../../shared/thirdparty-notices.json').then(module=>module.default);

function checkedCatalog(value:unknown):NoticeCatalog {
 const data=value as NoticeCatalog;
 if(data?.format!=='paperbus-third-party-notices-v1'||!Array.isArray(data.entries)||data.entries.length>1000)throw Error('NOTICE_FORMAT');
 for(const row of data.entries){
  if(typeof row.name!=='string'||typeof row.version!=='string'||!Array.isArray(row.documents))throw Error('NOTICE_ENTRY');
  for(const doc of row.documents)if(typeof doc.text!=='string'||typeof doc.file!=='string'||!doc.sha256.match(/^[a-f0-9]{64}$/))throw Error('NOTICE_DOCUMENT');
 }
 return data;
}

export function ThirdPartyNotices({load=loadBundledNotices}:{load?:()=>Promise<unknown>}){
 const [open,setOpen]=useState(false),[attempt,setAttempt]=useState(0),[catalog,setCatalog]=useState<NoticeCatalog|null>(null),[error,setError]=useState(false);
 const [query,setQuery]=useState(''),[selectedKey,setSelectedKey]=useState(''),[documentIndex,setDocumentIndex]=useState(0);
 useEffect(()=>{if(!open)return;let live=true;setError(false);
  void Promise.resolve().then(load).then(checkedCatalog).then(value=>{if(live)setCatalog(value);}).catch(()=>{if(live)setError(true);});
  return()=>{live=false;};
 },[open,attempt,load]);
 const key=(row:NoticeEntry)=>row.ecosystem+':'+row.name+'@'+row.version;
 const matches=catalog?.entries.filter(row=>(row.name+' '+row.version+' '+row.ecosystem).toLowerCase().includes(query.trim().toLowerCase()))??[];
 const selected=matches.find(row=>key(row)===selectedKey)??matches[0],document=selected?.documents[documentIndex]??selected?.documents[0];
 return <section className="pb-thirdparty" aria-label="组件与开源声明"><h3>组件与开源声明</h3>
  <button type="button" onClick={()=>setOpen(value=>!value)}>{open?'收起第三方声明':'查看第三方声明'}</button>
  {open&&<>
   <p>此处展示随包组件的版本、许可证正文与来源摘要。声明在本机读取，不会自动联网。</p>
   {error?<p role="status">组件声明暂时无法读取。<button type="button" onClick={()=>setAttempt(value=>value+1)}>重新读取声明</button></p>:!catalog?<p role="status">正在读取组件声明…</p>:<>
    <small>共 {catalog.entries.length} 项组件记录；采集时间 {catalog.generatedAt}。</small>
    <label>查找组件<input aria-label="查找组件" value={query} onChange={event=>{setQuery(event.target.value);setDocumentIndex(0);}} placeholder="名称或版本"/></label>
    {!matches.length?<p role="status">没有匹配的组件。</p>:<>
     <label>组件<select aria-label="组件" value={key(selected)} onChange={event=>{setSelectedKey(event.target.value);setDocumentIndex(0);}}>
      {matches.map(row=><option key={key(row)} value={key(row)}>{row.name} · {row.version} · {row.ecosystem}</option>)}
     </select></label>
     <p>包内标注：{selected.declaredLicense}</p>
     {selected.review==='metadata-license-conflict'&&<p role="status">元数据与随包许可正文存在差异，请同时保留并核对两者。</p>}
     {selected.review==='model-rights-unverified'&&<p role="status">模型权重的独立授权仍待核实，不能仅凭推理代码的许可证推断。</p>}
     {selected.documents.length>1&&<label>声明文件<select aria-label="声明文件" value={String(Math.max(0,selected.documents.indexOf(document)))} onChange={event=>setDocumentIndex(Number(event.target.value))}>
      {selected.documents.map((doc,index)=><option key={doc.file+doc.sha256} value={index}>{doc.file}</option>)}
     </select></label>}
     {document&&<><small>{document.file} · {document.bytes} B · SHA256 {document.sha256}</small>
      <textarea aria-label="许可证正文" readOnly rows={10} value={document.text}/></>}
     {selected.distributionFiles?.map(file=><p key={file.file}>完整发行声明保存在软件目录的 {file.file}（{file.bytes} B，SHA256 {file.sha256}）。</p>)}
     {!document&&!selected.distributionFiles?.length&&selected.review!=='model-rights-unverified'&&<p role="status">已登记包内标注，尚未找到独立许可证正文。</p>}
    </>}
   </>}
  </>}
 </section>;
}

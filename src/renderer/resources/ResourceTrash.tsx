import{StorageCleanupPanel}from'./StorageCleanupPanel';import type{StorageCleanupApi}from'../../shared/storage-cleanup-api';
import{useEffect,useRef,useState}from'react';import type{ResourceReferenceApi,ReferenceResource}from'../../shared/resource-reference-api';import type{ResourceLifecycleSession}from'./ResourceLifecycleSession';import{ResourceLifecycleControls}from'./ResourceLifecycleControls';
import{LocalReadTimeout,withLocalReadDeadline}from'../async/local-read-deadline';
export function ResourceTrash({api,session,onChanged,onCleanupBusy}:{api:ResourceReferenceApi&Partial<StorageCleanupApi>;onCleanupBusy?:(busy:boolean,owner:string)=>void;session:ResourceLifecycleSession;onChanged:()=>Promise<void>}){
 const[items,setItems]=useState<ReferenceResource[]>([]),[error,setError]=useState(''),[selected,setSelected]=useState<ReferenceResource|null>(null),[busy,setBusy]=useState(false);
 const request=useRef(0),mounted=useRef(false),connection=useRef({api,session});
 connection.current={api,session};
 async function refresh(){
  if(!mounted.current||connection.current.api!==api||connection.current.session!==session)return;
  const ticket=++request.current;
  const current=()=>mounted.current&&ticket===request.current&&connection.current.api===api&&connection.current.session===session;
  setBusy(true);setError('');
  try{
   const result=await withLocalReadDeadline(()=>api.listReferenceResources());
   if(!current())return;
   if(result.status!=='ready'){setError(result.message);return;}
   setItems(result.resources.filter(resource=>resource.lifecycle==='deleted'));
  }catch(error){
   if(current())setError(error instanceof LocalReadTimeout
    ?'回收站读取超时，原资料与上次列表保留；请点击刷新回收站重试。'
    :'回收站暂未读取，请重试，原资料与上次列表保留。');
  }finally{if(current())setBusy(false);}
 }
 useEffect(()=>{
  mounted.current=true;setItems([]);setSelected(null);setError('');void refresh();
  return()=>{mounted.current=false;request.current++;};
 },[api,session]);
 return<section className="pb-resource-trash" aria-label="回收站"><header><h3>回收站</h3><button type="button" disabled={busy} onClick={()=>void refresh()}>刷新回收站</button></header><p>资料可还原；原始文件和历史仍保留。移入回收站不会立即释放磁盘空间。</p>
  <details><summary>空间占用与永久清除</summary><dl>
   <dt>本次软回收</dt><dd>仅改变资料状态，保留原件、正文和历史，不清空对象库。</dd>
   <dt>可安全释放空间</dt><dd>请先评估无引用文件；不会将回收条目大小相加当作可释放字节。受规范资料、共享关系或历史保护的字节仍保留。</dd>
   <dt>仍需保留的内容</dt><dd>共享原件、证据引用、未提交草稿、待确认任务及有效历史均可能需要这些字节。</dd>
  </dl><StorageCleanupPanel api={api} onBusy={onCleanupBusy}/><p>外部原PDF、原目录和备份不属于这里的删除范围。需要释放磁盘时，不要手动清空项目的 assets 或 objects 目录，否则可能同时损坏其他论文。</p></details>
  {error&&<p role="alert">{error}</p>}{!busy&&!error&&items.length>0&&<p>{items.length} 条已回收资料记录；多条记录可能共享同一份原件。</p>}{!items.length&&!busy&&!error&&<p>回收站是空的。</p>}<ul>{items.map(item=><li key={item.id}><button type="button" onClick={()=>{if(session.reset())setSelected(item);}}>{item.title} · 还原</button></li>)}</ul>{selected&&<ResourceLifecycleControls resource={selected} session={session} onApplied={async()=>{await refresh();await onChanged();}}/>}</section>;
}

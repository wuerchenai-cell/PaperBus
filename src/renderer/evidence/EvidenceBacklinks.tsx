import React,{useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import type {EvidenceRecord} from '../../shared/evidence-api';
import type {ResourceReferenceApi,ResourceUse,ResourceUsesResult} from '../../shared/resource-reference-api';
import './evidence-backlinks.css';
type Ready=Extract<ResourceUsesResult,{status:'ready'}>;
const categoryName={canonical:'资料正文',view:'工作区视图',draft:'未提交草稿',recovery:'恢复记录',external_task:'外部任务'};
/** Read the existing structural reference graph. Never infer a link from prose,
 * a paragraph index, a filename or a matching-looking title. */
type Props={entry:EvidenceRecord;api:Pick<ResourceReferenceApi,'inspectResourceUses'>;onClose:()=>void;onOpenNote:(noteId:string)=>unknown|Promise<unknown>};
export function EvidenceBacklinks(props:Props){
 const identity=useMemo(()=>crypto.randomUUID(),[props.entry.id,props.entry.revision,props.entry.anchor.paper_version_id,props.entry.anchor.asset_sha256,props.api]);
 return <EvidenceBacklinksSession key={identity} {...props}/>;
}
function EvidenceBacklinksSession({entry,api,onClose,onOpenNote}:Props){
 const [rawResult,setResult]=useState<Ready|null>(null),[pending,setPending]=useState(true),[error,setError]=useState(''),[opening,setOpening]=useState(false),[refresh,setRefresh]=useState(0);
 const result=rawResult?.resource.id===entry.id&&rawResult.resource.revision===entry.revision?rawResult:null;
 const epoch=useRef(0),dialog=useRef<HTMLElement>(null),openLock=useRef(false);
 useEffect(()=>{const previous=document.activeElement as HTMLElement|null;dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();return()=>{if(previous?.isConnected)previous.focus();};},[]);
 useEffect(()=>{const ticket=++epoch.current;setPending(true);setResult(null);setError('');void(async()=>{try{const value=await api.inspectResourceUses({resourceId:entry.id});if(epoch.current!==ticket)return;if(value.status!=='ready')throw Error(value.message);if(value.resource.id!==entry.id||value.resource.type!=='evidence'||value.resource.revision!==entry.revision)throw Error('摘录修订已变化，请关闭后重新选择这段原文。');setResult(value);}catch(e){if(epoch.current===ticket)setError(e instanceof Error?e.message:'引用位置读取失败，请重试。');}finally{if(epoch.current===ticket)setPending(false);}})();return()=>{++epoch.current;};},[api,entry.id,entry.revision,refresh]);
 const notes=result?Array.from(new Map(result.uses.filter(u=>u.category==='canonical'&&u.ownerType==='note'&&u.ownerState==='active').map(u=>[u.ownerId,u])).values()):[];
 const other=result?.uses.filter(u=>!(u.category==='canonical'&&u.ownerType==='note'&&u.ownerState==='active'))??[];
 async function open(use:ResourceUse){if(openLock.current)return;const ticket=epoch.current;openLock.current=true;setOpening(true);setError('');try{if(await onOpenNote(use.ownerId)===false)throw Error('笔记打开未确认，引用位置保留，请重试。');}catch(e){if(ticket===epoch.current)setError(e instanceof Error?e.message:'笔记尚未打开，请保留当前内容后重试。');}finally{openLock.current=false;if(ticket===epoch.current)setOpening(false);}}
 function close(){onClose();}
 return createPortal(<div className="pb-backlinks-backdrop" data-native-overlay="true"><section className="pb-backlinks-dialog" ref={dialog} role="dialog" aria-modal="true" aria-label="原文的引用位置" onKeyDown={event=>{event.stopPropagation();if(event.key==='Escape'&&!event.nativeEvent.isComposing&&event.nativeEvent.keyCode!==229){event.preventDefault();close();}if(event.key==='Tab'){const focusable=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),[href]'));const first=focusable[0],last=focusable.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}}}>
  <header><div><h2>这段原文的引用位置</h2><small>原文第 {entry.anchor.page_index+1} 页 · 稳定摘录引用</small></div><button type="button" aria-label="关闭引用位置" title="关闭" onClick={close}>×</button></header>
  <blockquote>{entry.anchor.quote||'框选的原文区域'}</blockquote>
  <div className="pb-backlinks-body">{pending&&<p role="status">正在检查引用位置…</p>}{error&&<p role="alert">{error}</p>}
   {result&&<><h3>{result.complete?'当前引用':'已查到的引用'} · {notes.length} 份笔记</h3>{!result.complete&&<p className="pb-backlinks-warning" role="status">检查不完整；下面只列已确认的位置，不能据此排除其他引用。</p>}
    {notes.length?<ul className="pb-backlinks-notes">{notes.map(note=><li key={note.ownerId}><button type="button" disabled={opening} onClick={()=>void open(note)}><strong>{note.ownerTitle||'未命名笔记'}</strong><span>打开笔记 ↗</span></button></li>)}</ul>:<p>{result.complete?'当前没有笔记正文引用这条摘录。':'已检查范围内暂未发现笔记正文引用。'}</p>}
    {other.length>0&&<details><summary>其他使用记录 · {other.length} 项</summary><ul>{other.map((use,i)=><li key={i}><strong>{use.ownerTitle||'未命名记录'}</strong><span>{categoryName[use.category]}{use.ownerState==='deleted'?' · 已回收':use.ownerState==='archived'?' · 已归档':''}{use.frozen?' · 冻结来源':''}</span></li>)}</ul></details>}
    <details><summary>检查范围与时间</summary><p>资料库修订 {result.revision} · {new Date(result.observedAt).toLocaleString('zh-CN')}</p><p>{result.scopeNote}</p>{result.coverage.filter(c=>c.status==='incomplete').map(c=><p key={c.source}>{c.reason||'部分记录未完成检查'}</p>)}</details>
    <p className="pb-backlinks-hint">按摘录身份查找，不依赖笔记段落位置。未提交草稿与旧冻结记录不计入上面的正文笔记数。</p>
   </>}
  </div><footer><button type="button" disabled={pending||opening} onClick={()=>setRefresh(n=>n+1)}>重新检查</button><button type="button" onClick={close}>关闭</button></footer>
 </section></div>,document.body);
}

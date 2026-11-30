import {useMemo,useRef,useState} from 'react';
import {BIBLIOGRAPHY_TEXT_LIMIT,parseBibliographyText,type BibliographyImportEntry,type BibliographyTextFormat} from '../../shared/bibliography-interchange';
import type {BibliographyForm} from '../../shared/bibliography-recovery-api';
import type {BibliographyEditor} from './BibliographyEditor';
import {LocalReadTimeout,withLocalReadDeadline} from '../async/local-read-deadline';

const labels:Record<keyof BibliographyForm,string>={title:'书目题名',authors:'书目作者',year:'出版年份',venue:'期刊或会议',doi:'DOI',referenceType:'文献类型',volume:'卷号',issue:'期号',pages:'页码或文章号',publisher:'出版者',publisherPlace:'出版地',url:'文献网址',accessedDate:'访问日期',citationKey:'引用键'};
type Buffer={text:string;format:BibliographyTextFormat;entries:BibliographyImportEntry[];selected:number;fields:(keyof BibliographyForm)[];generation:number;message:string;loading:boolean};
const empty=():Buffer=>({text:'',format:'bibtex',entries:[],selected:0,fields:[],generation:-1,message:'',loading:false});

/** State is local per paper. Reading a file does not grant filesystem paths or
 * write canonical metadata; applying a preview goes through the editor session. */
type Props={paperId:string;session:BibliographyEditor;disabled:boolean};
export function BibliographyImportPanel(props:Props){
 const ownerKey=useMemo(()=>crypto.randomUUID(),[props.session]);
 return <BibliographyImportBody key={ownerKey} {...props}/>;
}
function BibliographyImportBody({paperId,session,disabled}:Props){
 const [buffers,setBuffers]=useState<Record<string,Buffer>>({}),owner=useRef(paperId),job=useRef(0),fileJobs=useRef(new Map<string,number>());owner.current=paperId;
 const state=buffers[paperId]??empty(),draft=session.entry(paperId)?.draft;
 const patch=(value:Partial<Buffer>,id=paperId)=>setBuffers(all=>({...all,[id]:{...(all[id]??empty()),...value}}));
 function invalidate(value:Partial<Buffer>){fileJobs.current.delete(paperId);job.current++;patch({...value,entries:[],fields:[],message:'',loading:false});}
 function preview(){if(disabled||state.loading)return;try{const entries=parseBibliographyText(state.text,state.format),fields=Object.keys(entries[0].patch) as(keyof BibliographyForm)[];patch({entries,selected:0,fields,generation:session.entry(paperId)?.generation??-1,message:''});}catch(error){const code=error instanceof Error&&/^BIB_IMPORT_[A-Z_]+$/.test(error.message)?error.message:'BIB_IMPORT_INVALID_FIELD';patch({entries:[],fields:[],message:'未填入任何字段。书目格式或已知字段无法安全解析（'+code+'）。请核对格式；宏、串联和无法识别的日期需先展开或修正。'});}}
 async function file(file:File|undefined){if(!file||disabled)return;const token=++job.current,id=paperId;fileJobs.current.set(id,token);patch({loading:true,message:'正在读取所选文件…',entries:[],fields:[]});try{
  if(file.size>BIBLIOGRAPHY_TEXT_LIMIT||!(/\.(bib|ris)$/i.test(file.name)))throw Error('BIB_IMPORT_FILE');
  const bytes=await withLocalReadDeadline(()=>file.arrayBuffer());if(bytes.byteLength>BIBLIOGRAPHY_TEXT_LIMIT)throw Error('BIB_IMPORT_SIZE_LIMIT');const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  if(fileJobs.current.get(id)!==token||owner.current!==id)return;patch({text,format:/\.ris$/i.test(file.name)?'ris':'bibtex',loading:false,message:'文件已读取，请预览条目。原文件保持原位。'},id);
 }catch(error){if(fileJobs.current.get(id)===token&&owner.current===id)patch({message:error instanceof LocalReadTimeout?'文件读取超时，已有文本保留；可以重新选择本地书目文件。':'文件未读取：请选择不超过256 KiB的UTF-8 .bib/.ris文件。已有文本保留。'},id);}finally{if(fileJobs.current.get(id)===token){fileJobs.current.delete(id);patch({loading:false},id);}}}
 const selected=state.entries[state.selected];
 function apply(){if(disabled||!selected||state.loading)return;const values=Object.fromEntries(state.fields.map(key=>[key,selected.patch[key]]));if(session.applyImport(paperId,values,state.generation)){patch({entries:[],fields:[],message:'已填入勾选字段，尚未正式保存。原文件与未勾选字段保持。'});}else patch({message:'表单已变化或当前状态不可合并，未填入。请处理冲突/组合输入，再重新预览。'});}
 return <details className="wb-bibliography-import"><summary>导入 BibTeX / RIS 书目</summary>
  <p>选本篇对应的一条，再勾选字段填入表单。不自动匹配或提交，不读取附件/链接。原文PDF不变。</p>
  <label>本地书目文件<input type="file" aria-label="本地书目文件" accept=".bib,.ris" disabled={disabled||state.loading} onChange={e=>{const selected=e.currentTarget.files?.[0];e.currentTarget.value='';void file(selected);}}/></label>
  <label>文本格式<select aria-label="书目文本格式" disabled={disabled||state.loading} value={state.format} onChange={e=>invalidate({format:e.target.value as BibliographyTextFormat})}><option value="bibtex">BibTeX (.bib)</option><option value="ris">RIS (.ris)</option></select></label>
  <label>待预览书目文本<textarea aria-label="待预览书目文本" rows={5} maxLength={BIBLIOGRAPHY_TEXT_LIMIT} disabled={disabled||state.loading} value={state.text} onChange={e=>invalidate({text:e.target.value})}/></label>
  <small>最多256 KiB、100条；预览文本只保留在当前窗口内。填入表单后沿用书目恢复稿与正式保存。</small>
  <button type="button" disabled={disabled||state.loading||!state.text.trim()} onClick={preview}>预览书目条目</button>
  {selected&&<section aria-label="书目导入字段预览"><label>选择要填入的书目条目<select aria-label="选择要填入的书目条目" disabled={disabled} value={state.selected} onChange={e=>{const selected=Number(e.target.value);patch({selected,fields:Object.keys(state.entries[selected].patch) as(keyof BibliographyForm)[],message:''});}}>{state.entries.map((entry,i)=><option key={i} value={i}>{i+1}. {entry.patch.title??'未提供题名'} · {entry.key}</option>)}</select></label>
   <p>只填勾选的已提供字段。原文件缺少的字段不会清空已有值；请确认它确实属于当前论文。</p>
   {(Object.keys(selected.patch) as(keyof BibliographyForm)[]).map(key=><label className="wb-bib-field-preview" key={key}><span><input type="checkbox" aria-label={'导入字段：'+labels[key]} checked={state.fields.includes(key)} disabled={disabled} onChange={e=>patch({fields:e.target.checked?[...state.fields,key]:state.fields.filter(k=>k!==key)})}/>{labels[key]}</span><span><small>当前本地输入</small><pre>{draft?.[key]||'空'}</pre><small>本条提供</small><pre>{selected.patch[key]}</pre></span></label>)}
   {selected.warnings.length>0&&<ul aria-label="未导入内容与核对提醒">{selected.warnings.map((warning,i)=><li key={i}>{warning}</li>)}</ul>}
   <button type="button" disabled={disabled||!state.fields.length} onClick={apply}>将勾选字段填入本地表单</button>
  </section>}
  {state.message&&<p role={state.message.startsWith('未填入')?'alert':'status'}>{state.message}</p>}
 </details>;
}

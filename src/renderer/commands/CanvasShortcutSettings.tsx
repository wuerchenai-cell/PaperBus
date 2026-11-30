import {ShortcutReference} from './ShortcutReference';
import{useEffect,useId,useRef,useState}from'react';import{CanvasShortcutsSchema,canvasShortcutKeyProblem,DEFAULT_CANVAS_SHORTCUTS,type CanvasShortcuts}from'../../shared/canvas-shortcuts';
const fields = [
 ['all','适应全部窗口'], ['selected','适应所选窗口'],
 ['focus','聚焦所选窗口'], ['duplicate','再开独立视图'],
] as const;

function shortcutIssue(draft:CanvasShortcuts,id:keyof CanvasShortcuts):string {
 const value = draft[id], problem = canvasShortcutKeyProblem(value);
 if (problem?.kind === 'format') return '请填大写字母、Enter 或类似 Ctrl+Shift+G 的组合。';
 if (problem?.kind === 'reserved') return value + ' 已保留给' + problem.action + '。';
 const other = fields.find(([field]) => field !== id && draft[field] === value);
 return other ? value + ' 与「' + other[1] + '」重复。' : '';
}
export function CanvasShortcutSettings({value,onSave,onClose}:{value?:CanvasShortcuts;onSave:(map:CanvasShortcuts)=>Promise<boolean>;onClose:()=>void}){
 const initial=useRef({...DEFAULT_CANVAS_SHORTCUTS,...value}).current,[draft,setDraft]=useState<CanvasShortcuts>(initial),[message,setMessage]=useState(''),[discard,setDiscard]=useState<number|null>(null),[busy,setBusy]=useState(false),working=useRef(false),root=useRef<HTMLElement>(null);
 const fieldPrefix=useId(),[showIssues,setShowIssues]=useState(false);
 const generation=useRef(0),composing=useRef(false),submitted=useRef<CanvasShortcuts|null>(null),live=useRef(true);
 const dirty=JSON.stringify(draft)!==JSON.stringify(initial),latest={...DEFAULT_CANVAS_SHORTCUTS,...value};
 const baselineChanged=JSON.stringify(latest)!==JSON.stringify(initial)&&JSON.stringify(latest)!==JSON.stringify(submitted.current);
 const discardVisible=discard!==null&&discard===generation.current&&!busy;
 useEffect(()=>{live.current=true;const opener=document.activeElement as HTMLElement|null;root.current?.querySelector<HTMLInputElement>('input')?.focus();return()=>{live.current=false;if(opener?.isConnected)opener.focus();};},[]);
 useEffect(()=>{if(discardVisible)root.current?.querySelector<HTMLElement>('[aria-label="未保存快捷键"] button')?.focus();},[discardVisible]);
 function keepEditing(){setDiscard(null);root.current?.querySelector<HTMLInputElement>('input')?.focus();}
 function edit(next:CanvasShortcuts){if(working.current)return;generation.current++;setDraft(next);setDiscard(null);setMessage('');}
 function close(){if(working.current||composing.current)return;if(dirty){setDiscard(generation.current);setMessage('快捷键尚未保存。继续编辑，或明确放弃修改。');}else onClose();}
 function discardAndClose(){if(working.current||composing.current||discard===null||discard!==generation.current)return;generation.current++;setDiscard(null);onClose();}
 async function save(){
  if(working.current)return;
  if(composing.current){setMessage('请先完成当前输入，再保存快捷键。');return;}
  if(baselineChanged){setDiscard(null);setMessage('快捷键已在其他位置更新，本地输入保留；请先核对当前快捷键，再重新编辑。');return;}
  const parsed=CanvasShortcutsSchema.safeParse(draft);
  if(!parsed.success){setShowIssues(true);setMessage('请按输入框下方的提示修改快捷键。');return;}
  working.current=true;setBusy(true);setDiscard(null);setMessage('正在保存快捷键…');submitted.current=parsed.data;
  try{const saved=await onSave(parsed.data);if(!live.current)return;if(saved)onClose();else setMessage('快捷键保存尚未确认，输入保留；请重试保存。');}
  catch{if(live.current)setMessage('快捷键保存回执未确认，输入保留。');}
  finally{working.current=false;if(live.current)setBusy(false);}
 }
 return<div className="pb-agent-backdrop"><section ref={root} className="pb-agent-dialog" role="dialog" aria-modal="true" aria-label="画布快捷键设置" aria-busy={busy} onCompositionStartCapture={()=>{composing.current=true;}} onCompositionEndCapture={()=>{composing.current=false;}} onKeyDown={event=>{if(composing.current||event.nativeEvent.isComposing||event.keyCode===229)return;if(event.key==='Escape'){event.preventDefault();event.stopPropagation();if(discardVisible)keepEditing();else close();}if(event.key==='Tab'){const scope=root.current!.querySelector<HTMLElement>('[aria-label="未保存快捷键"]')??root.current!;const nodes=[...scope.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)')];if(!nodes.length)return;const i=nodes.indexOf(document.activeElement as HTMLElement);if(event.shiftKey&&i<=0){event.preventDefault();nodes.at(-1)?.focus();}else if(!event.shiftKey&&i===nodes.length-1){event.preventDefault();nodes[0].focus();}}}}><header><h2>画布快捷键设置</h2><button type="button" disabled={busy} onClick={close}>关闭</button></header><p>仅在空白画布、标题或边框聚焦时生效；正文编辑、网页、输入法组字和弹窗不受影响。Ctrl+S、Ctrl+Z、Delete等标准动作保持原规则。</p><ShortcutReference value={value}/><div className="pb-canvas-shortcut-fields">{fields.map(([id,label]) => {
  const issue = showIssues ? shortcutIssue(draft,id) : '';
  const noticeId = fieldPrefix + '-' + id;
  return <label key={id}>
   <span>{label}</span>
   <input aria-label={label+'快捷键'} aria-invalid={Boolean(issue)} aria-describedby={issue?noticeId:undefined}
    value={draft[id]} maxLength={32} disabled={busy} onChange={event=>edit({...draft,[id]:event.target.value})}/>
   {issue && <small id={noticeId}>{issue}</small>}
  </label>;
 })}</div><p>示例：K、F、Enter、Ctrl+D、Ctrl+Shift+G。重复或保留的组合不能保存。</p><div className="pb-toolbar"><button type="button" disabled={busy} onClick={()=>edit({...DEFAULT_CANVAS_SHORTCUTS})}>恢复默认（保存后生效）</button><button type="button" disabled={busy} onClick={()=>void save()}>保存快捷键</button></div>{message&&<p role="status">{message}</p>}{discardVisible&&<div role="group" aria-label="未保存快捷键"><button type="button" onClick={keepEditing}>继续编辑</button><button type="button" onClick={discardAndClose}>放弃修改并关闭</button></div>}</section></div>;
}

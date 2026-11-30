import React,{useEffect,useMemo,useRef,useState} from 'react';import {createPortal} from 'react-dom';import type {Editor} from '@tiptap/core';import {NodeSelection} from '@tiptap/pm/state';import katex from 'katex';import {ReadingImage} from '../reading/ReadingImage';import {ReadingFormula} from '../reading/ReadingMath';import type {FormulaOcrApi,FormulaOcrResult} from '../../shared/formula-ocr-api';import './formula-recognition.css';
type Props={editor:Editor;position:number;assetId:string;sha256:string;api:FormulaOcrApi&{readAsset?:(id:string)=>Promise<Uint8Array>};onPending:(value:boolean)=>void;onNotice:(message:string)=>void;onClose:()=>void};
export function FormulaRecognitionDialog(props:Props){
 // A picture belongs to one editor and source. New callbacks alone do not
 // restart work; changing its owner retires the old recognizer and dialog.
 const identity=useMemo(()=>crypto.randomUUID(),[props.editor,props.position,props.assetId,props.sha256,props.api]);
 return <FormulaRecognitionSession key={identity} {...props}/>;
}
function FormulaRecognitionSession(props:Props){
 const callbacks=useRef(props);callbacks.current=props;const captured=useRef(props.editor.state.doc),requestId=useRef('focr_'+crypto.randomUUID().replaceAll('-','')),alive=useRef(true),retired=useRef(false),running=useRef<Promise<void>|null>(null),cancelLock=useRef(false),dialog=useRef<HTMLElement>(null);
 const[result,setResult]=useState<Extract<FormulaOcrResult,{status:'recognized'}>|null>(null),[text,setText]=useState(''),[busy,setBusy]=useState(true),[cancelling,setCancelling]=useState(false),[notice,setNotice]=useState(''),[composing,setComposing]=useState(false);
 const completed=useRef<Extract<FormulaOcrResult,{status:'recognized'}>|null>(null);
 useEffect(()=>{
  let active=true,started=false;
  alive.current=true;
  callbacks.current.onPending(true);
  dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
  const request={requestId:requestId.current,assetId:props.assetId,assetSha256:props.sha256};
  // A StrictMode setup cleaned up before this microtask never starts the request.
  running.current=Promise.resolve().then(async()=>{
   if(!active||retired.current)return;
   started=true;
   try{
    const r=await props.api.recognizeFormula(request);
    if(!active)return;
    if(r.status!=='recognized')throw Error(r.message);
    if(r.requestId!==request.requestId||r.assetId!==request.assetId||r.assetSha256!==request.assetSha256||
     r.verification!=='unreviewed'||typeof r.latex!=='string'||r.latex.length>20000||typeof r.engine!=='string'||r.engine.length>200)
     throw Error('识别回执不匹配，未修改正文。');
    // Cancellation may fail while the recognizer completes. Keep only a
    // validated, same-source candidate until that decision has resolved.
    completed.current=r;
    if(!retired.current){setResult(r);setText(r.latex);}
   }catch(e){
    if(active&&!retired.current)setNotice(e instanceof Error?e.message:'识别尚未成功，原图与正文保持。');
   }finally{
    started=false;
    if(active)setBusy(false);
   }
  });
  return()=>{
   active=false;alive.current=false;
   if(started&&!cancelLock.current){
    try{void Promise.resolve(props.api.cancelFormulaRecognition({requestId:request.requestId})).catch(()=>{});}
    catch{/* Window teardown keeps the original image. */}
   }
   callbacks.current.onPending(false);
  };
 },[]);
 const error=useMemo(()=>{if(!text.trim())return'请先核对并填写公式。';try{katex.renderToString(text,{throwOnError:true,trust:false,strict:'ignore',maxExpand:500,maxSize:20});return'';}catch{return'公式暂不能排版，请校正 TeX 后再插入；原图保持。';}},[text]);
 async function cancel(){
  if(!alive.current||cancelLock.current)return;
  cancelLock.current=true;retired.current=true;setCancelling(true);
  try{
   await props.api.cancelFormulaRecognition({requestId:requestId.current});
   if(!alive.current)return;
   await running.current;
   if(!alive.current)return;
   callbacks.current.onNotice('已退出公式识别，原图与笔记正文保持。');
   callbacks.current.onClose();
  }catch{
   if(!alive.current)return;
   retired.current=false;
   // Do not reset an already edited candidate to the recognizer's raw text.
   if(!result&&completed.current){setResult(completed.current);setText(completed.current.latex);}
   setNotice('取消请求未确认，请重试取消；原图和正文保持。');
  }finally{cancelLock.current=false;if(alive.current)setCancelling(false);}
 }
 function insert(){const p=callbacks.current;if(!result||busy||cancelling||composing||error)return;if(p.editor.isDestroyed||!p.editor.isEditable||!p.editor.state.doc.eq(captured.current)){setNotice('笔记正文在识别期间发生变化，未按旧位置插入。请保留候选公式，重新选择原图后再试。');return;}const image=p.editor.state.doc.nodeAt(p.position);if(image?.type.name!=='assetImage'||image.attrs.asset_id!==p.assetId||image.attrs.asset_sha256!==p.sha256){setNotice('原图位置已变化，未修改正文。');return;}const type=p.editor.schema.nodes.inlineMath;if(!type){setNotice('当前编辑器尚未提供公式能力，候选和原图保持。');return;}p.editor.view.focus();const at=p.position+image.nodeSize,tr=p.editor.state.tr.insert(at,type.create({latex:text,source_asset_id:p.assetId,source_asset_sha256:p.sha256,recognizer:result.engine,recognition_verification:'unreviewed'}));tr.setSelection(NodeSelection.create(tr.doc,at));p.editor.view.dispatch(tr.scrollIntoView());p.onNotice('已插入可编辑公式并保留原图和出处，识别结果仍待你核对。');p.onClose();}
 return createPortal(<div className="pb-formula-recognition-backdrop" data-native-overlay="true"><section className="pb-formula-recognition" role="dialog" aria-modal="true" aria-label="图片识别公式" ref={dialog} onKeyDown={event=>{event.stopPropagation();if(event.key==='Escape'&&!composing&&!event.nativeEvent.isComposing&&event.nativeEvent.keyCode!==229){event.preventDefault();void cancel();}if(event.key==='Tab'){const items=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),textarea:not(:disabled)')),first=items[0],last=items.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}}}>
  <header><div><h2>图片识别为公式</h2><p>原图对照 → 校正 → 插入。全程本地处理，原图保留。</p></div><button type="button" aria-label="取消公式识别" disabled={cancelling} onClick={()=>void cancel()}>×</button></header>
  <div className="pb-formula-recognition-body"><figure><figcaption>识别原图</figcaption><ReadingImage assetId={props.assetId} sha256={props.sha256} readAsset={props.api.readAsset}/></figure><section aria-label="公式识别结果">{busy?<p role="status">正在本地识别单个公式…</p>:result&&<><label>校正公式<textarea aria-label="校正识别公式" rows={4} value={text} maxLength={20000} spellCheck={false} onCompositionStart={()=>setComposing(true)} onCompositionEnd={()=>setComposing(false)} onChange={event=>setText(event.target.value)}/></label><div className="pb-formula-preview" aria-label="公式预览"><ReadingFormula source={text} display/></div><small>图片识别 · 待核对{result.engine?' · '+result.engine:''}</small>{error&&<p role="status">{error}</p>}</>}{notice&&<p role="alert">{notice}</p>}</section></div>
  <footer><button type="button" disabled={cancelling} onClick={()=>void cancel()}>{cancelling?'正在取消…':'返回笔记'}</button><button type="button" disabled={busy||cancelling||!result||Boolean(error)||composing} onClick={insert}>插入校正后的公式</button></footer>
 </section></div>,document.body);
}

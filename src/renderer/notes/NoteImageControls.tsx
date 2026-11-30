import React,{useEffect,useRef,useState} from 'react';import type {Editor} from '@tiptap/core';import {NodeSelection} from '@tiptap/pm/state';import {noteImageAttributes,validNoteImageAsset,type NoteImageApi} from '../../shared/note-image-api';import {ImageProcessingDialog} from './ImageProcessingDialog';import './note-image-controls.css';
export type NoteImageImporter=(files:File[])=>boolean;
import type {FormulaOcrApi} from '../../shared/formula-ocr-api';import {FormulaRecognitionDialog} from './FormulaRecognitionDialog';
type Props={editor:Editor|null;disabled?:boolean;composing?:boolean;api?:NoteImageApi&Partial<FormulaOcrApi>&{readAsset?:(id:string)=>Promise<Uint8Array>};onNotice:(text:string)=>void;onPending:(pending:boolean)=>void;onImporter:(importer:NoteImageImporter|null)=>void};
export function NoteImageControls(props:Props){
 const{editor,disabled=false,composing=false,api}=props,callbacks=useRef(props);callbacks.current=props;
 const[formulaCandidate,setFormulaImage]=useState<{editor:Editor;position:number;assetId:string;sha256:string}|null>(null);
 const formulaImage=formulaCandidate?.editor===editor?formulaCandidate:null;
 const[pending,setPending]=useState(false),[retryFile,setRetryFile]=useState<File|null>(null),[,refresh]=useState(0),epoch=useRef(0),lock=useRef(false),alive=useRef(true),cancelRequest=useRef<(()=>void)|null>(null),input=useRef<HTMLInputElement>(null),button=useRef<HTMLButtonElement>(null),importer=useRef<NoteImageImporter>(()=>false);
 useEffect(()=>{alive.current=true;setFormulaImage(null);callbacks.current.onImporter(files=>importer.current(files));return()=>{alive.current=false;++epoch.current;cancelRequest.current?.();if(lock.current){lock.current=false;callbacks.current.onPending(false);}callbacks.current.onImporter(null);};},[editor]);
 useEffect(()=>{if(!editor)return;const changed=()=>refresh(n=>n+1);editor.on('transaction',changed);return()=>{editor.off('transaction',changed);};},[editor]);
 const blocked=disabled||!editor?.isEditable||Boolean(formulaImage),selection=editor?.state.selection,selected=selection instanceof NodeSelection&&selection.node.type.name==='assetImage'?{node:selection.node,pos:selection.from}:null;
 function finishBusy(){lock.current=false;setPending(false);callbacks.current.onPending(false);}
 function cancel(){++epoch.current;cancelRequest.current?.();finishBusy();callbacks.current.onNotice('已取消图片插入，原文件与笔记正文保持。若图片已经入库，重试会复用相同内容。');button.current?.focus();}
 async function insert(file:File){
  if(!editor||blocked||composing||lock.current)return;
  if(!api?.writeAsset){callbacks.current.onNotice('当前宿主没有提供图片写入能力，原文件与正文保留。');return;}
  if(file.size>20*1024*1024||file.size<1){callbacks.current.onNotice('图片需为不超过20MB的 PNG/JPEG，未读取或改动正文。');return;}
  const token=++epoch.current,doc=editor.state.doc,bookmark=editor.state.selection.getBookmark();lock.current=true;setPending(true);setRetryFile(file);callbacks.current.onPending(true);
  let abort!:(error:Error)=>void;const interrupted=new Promise<never>((_,reject)=>{abort=reject;}),stop=()=>abort(Error('图片插入已取消'));cancelRequest.current=stop;
  const timeout=setTimeout(()=>abort(Error('图片写入等待超时，原文件与正文保留；请明确重试。')),15000);
  try{
   const result=await Promise.race([(async()=>{const bytes=new Uint8Array(await file.arrayBuffer());return api.writeAsset({bytes});})(),interrupted]);
   if(token!==epoch.current||!alive.current)return;
   if(result.status!=='saved')throw Error(result.message);
   if(!validNoteImageAsset(result))throw Error('图片回执身份或尺寸不匹配，未插入正文。');
   if(editor.isDestroyed||!editor.isEditable||!editor.state.doc.eq(doc))throw Error('图片已入库，但笔记正文在处理期间发生变化；未按旧位置插入。请在合适位置明确重试。');
   const attrs=noteImageAttributes(result),node=editor.schema.nodes.assetImage?.create(attrs);if(!node)throw Error('图片节点未启用，未修改正文。');
   editor.view.focus();const tr=editor.state.tr.setSelection(bookmark.resolve(editor.state.doc)).replaceSelectionWith(node);
   const pos=tr.selection instanceof NodeSelection?tr.selection.from:tr.selection.from-1;if(tr.doc.nodeAt(pos)?.type.name==='assetImage')tr.setSelection(NodeSelection.create(tr.doc,pos));editor.view.dispatch(tr.scrollIntoView());
   setRetryFile(null);callbacks.current.onNotice('已插入本地图片，进入本笔记草稿；正文提交状态请看笔记。');
  }catch(error){if(token===epoch.current&&alive.current)callbacks.current.onNotice(error instanceof Error?error.message:'图片未插入，原文件与正文保留，请重试。');}
  finally{clearTimeout(timeout);if(cancelRequest.current===stop)cancelRequest.current=null;if(token===epoch.current&&alive.current)finishBusy();}
 }
 importer.current=files=>{if(!files.length||!files.some(f=>/^image\/(png|jpeg)$/.test(f.type)||/\.(png|jpe?g)$/i.test(f.name)))return false;if(files.length!==1){callbacks.current.onNotice('请一次插入一张图片；本次未自动舍弃其他文件。');return true;}if(blocked||composing||lock.current){callbacks.current.onNotice('请完成当前输入或图片处理后再插入，原文件与正文保持。');return true;}void insert(files[0]);return true;};
 function change(attributes:Record<string,string>){if(!editor||!selected||blocked||pending)return;const tr=editor.state.tr.setNodeMarkup(selected.pos,selected.node.type,{...selected.node.attrs,...attributes});tr.setSelection(NodeSelection.create(tr.doc,selected.pos));editor.view.dispatch(tr);}
 function width(value:number){if(!selected||!Number.isFinite(value)||value<=0||value>20000)return;const old=Number(selected.node.attrs.width),height=Number(selected.node.attrs.height);if(old>0&&height>0&&height*value/old>20000){callbacks.current.onNotice('为保留图片比例，显示长边不能超过20000像素；当前尺寸保持。');return;}change({width:String(value),...(old>0&&height>0?{height:String(Math.max(.1,Math.round(height*value/old*10)/10))}:{})});}
 return <><button ref={button} type="button" title={api?.writeAsset?'插入图片，也可直接粘贴或拖入 PNG/JPEG':'当前宿主未提供图片写入'} disabled={blocked||composing||pending||!api?.writeAsset} onMouseDown={event=>event.preventDefault()} onClick={()=>input.current?.click()}>插入图片</button>
  <input ref={input} hidden type="file" accept="image/png,image/jpeg" aria-label="选择笔记图片" disabled={blocked||composing||pending} onChange={event=>{const files=Array.from(event.currentTarget.files??[]);event.currentTarget.value='';importer.current(files);}}/>
  {retryFile&&!pending&&<button type="button" disabled={blocked||composing} onMouseDown={event=>event.preventDefault()} onClick={()=>void insert(retryFile)}>重试图片</button>}
  {selected&&<div className="note-image-properties"><label>宽度<input aria-label="图片显示宽度" type="number" min={.1} max={20000} step={.1} value={selected.node.attrs.width??600} disabled={blocked||pending} onChange={event=>width(Number(event.target.value))}/><span>px</span></label><input type="range" aria-label="连续调节图片宽度" min={24} max={Math.max(1600,Number(selected.node.attrs.width)||600)} step={.1} value={Number(selected.node.attrs.width)||600} disabled={blocked||pending} onChange={event=>width(Number(event.target.value))}/><button type="button" disabled={blocked||pending} onMouseDown={event=>event.preventDefault()} onClick={()=>width(editor?.view.dom.clientWidth||600)}>适合笔记宽度</button><label className="note-image-caption">图注<input aria-label="图片图注" maxLength={500} value={selected.node.attrs.caption??''} disabled={blocked||pending} onChange={event=>change({caption:event.target.value})}/></label></div>}
  {pending&&<ImageProcessingDialog onCancel={cancel}/>}
  {selected&&typeof api?.recognizeFormula==='function'&&typeof api?.cancelFormulaRecognition==='function'&&<button type="button" aria-label="将所选图片识别为公式" disabled={blocked||composing||pending} onMouseDown={event=>event.preventDefault()} onClick={()=>{if(editor)setFormulaImage({editor,position:selected.pos,assetId:selected.node.attrs.asset_id,sha256:selected.node.attrs.asset_sha256});}}>识别为公式</button>}
  {formulaImage&&editor&&api&&<FormulaRecognitionDialog {...formulaImage} editor={editor} api={api as FormulaOcrApi&{readAsset?:(id:string)=>Promise<Uint8Array>}} onPending={value=>callbacks.current.onPending(value)} onNotice={value=>callbacks.current.onNotice(value)} onClose={()=>setFormulaImage(null)}/>}
 </>;
}

/**
 * CW07 NoteTool —— 可挂进自由画布的真实笔记工具（Tiptap 编辑器 + CAS 提交）。
 *
 * 与旧 NoteEditor 的区别（也是本任务的验收重点）：
 *   1. 每个 view 一个 NoteViewSession：光标/滚动/选区/焦点/组合态互相独立；
 *   2. 提交使用**锁定的 base_revision**，不再取 props 上的最新 revision
 *      （旧实现会把另一视图刚提交的正文覆盖掉）；
 *   3. 提交期间继续输入不会被清空（DraftLayer 的 generation 校验）；
 *   4. IME 组合期间不接受外部 setContent、不自动提交、不迁移焦点；
 *   5. 正文权威仍只有一个：提交经 CW02 NoteCommitAdapter → 现有 saveNote。
 *
 * 接线方式（对应 renderTool(view)）：
 *   <NoteTool view={view} note={authority} session={sessionFor(view.view_id)} />
 * 其中 authority 由父级从现有 WorkspaceSnapshot 里取，session 由父级按 view_id 缓存。
 */
import {NoteConnectionsDialog} from '../notes/NoteConnectionsDialog';
import type {NoteConnectionItem} from '../../shared/note-connections-api';
import{NativeReading}from'../reading/NativeReading';
import {FormulaControls} from '../notes/FormulaControls';
import {NoteOriginBar} from '../notes/NoteOriginBar';
import {PackageReadingSources} from '../notes/PackageReadingSources';
import {useNoteAutoCommit} from '../notes/useNoteAutoCommit';
import {NoteHistoryPanel} from '../notes/NoteHistoryPanel';
import {NoteImageControls,type NoteImageImporter} from '../notes/NoteImageControls';
import {createNoteExtensions} from '../notes/note-extensions';
import {hasProtectedNoteContent,isEditableNoteTree} from '../../domain/notes/node-registry';
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";

import type {Editor} from '@tiptap/core';

import './note-tool.css';
import{ManualAnswerSource}from'../ai/ManualAnswerSource';
import{NoteOfficeExport}from'../notes/NoteOfficeExport';

import type { SaveNoteResult,SaveNoteInput } from "../../shared/workspace-api";
import type { VersionedBody } from "../../shared/workspace";
import type { Selection } from "../notes/NoteViewSession";
import type { ToolViewInstance } from "../../shared/workspace";
import {
  bodyToProseMirror,
  bodyPlainText,
  proseMirrorToBody,
  type ProseMirrorNode,
} from "../../domain/notes/NoteService";
import { NoteViewSession, type NoteAuthority, type NoteViewSessionOptions } from "../notes/NoteViewSession";

const EMPTY_DOC: ProseMirrorNode = { type: "doc", content: [{ type: "paragraph" }] };

export interface NoteToolProps {
  /** 画布视图实例（CW02 契约）。view.local_state 里的 selection/scroll 归本视图独有。 */
  view: ToolViewInstance;
  /** 权威快照；revision 可能随别的视图提交而前进。 */
  note: NoteAuthority;
  /** 每个 view_id 一份，由父级缓存（本组件不创建，避免重挂载丢基准）。 */
  session: NoteViewSession;
  /** 局部状态回写（光标/滚动），真实接线走 ViewCommand，不碰正文。 */
  onLocalState?: (patch: { selection?: Selection | null; scrollTop?: number;readingFontSize?:number;readingMode?:'read'|'edit' }) => void;
  /** 冲突时导出本地副本，交给上层决定是否新建成独立笔记。 */
  onExportConflictCopy?: (copy: {
    noteId: string;
    viewId: string;
    baseRevision: number;
    body: VersionedBody;
    title: string;
  }) => void;
  /** 只读视图（例如画布上同一笔记的第二个预览）。 */
  readOnly?: boolean;
  readOnlyReason?: string;
  /** A user discard must first preserve a durable, recoverable copy. */
  onRecycleDraft?:()=>Promise<boolean>;
  /** 把 live editor 交给宿主（插入引用/公式时需要，不新开正文模型）。 */
  onReady?: (editor: Editor,actions:{enterEditMode:()=>boolean}) => void | (()=>void);
  onOpenEvidence?: (id:string)=>void;
  onOpenOriginal?:(paperVersionId:string,pageIndex?:number,assetSha256?:string)=>void;
  onOpenRelated?:(view:ToolViewInstance)=>void;
  /** 本地编辑落内存后回调：宿主在此把草稿送入磁盘日志并 flush。 */
  onDraftChanged?: () => void;
  /** 提交前捕获（草稿身份 + 已确认 generation）；必须用 session 锁定 base。 */
  beforeCommit?: () => unknown | Promise<unknown>;
  /** 提交后回调：回执匹配时清理磁盘草稿，否则保留。 */
  afterCommit?: (outcome: unknown, capture: unknown) => void;
  onCanonicalRestored?:()=>Promise<void>;
  beforeHistoryRestore?:(request:SaveNoteInput,targetRevision:number)=>Promise<unknown>;
  afterHistoryRestore?:(request:SaveNoteInput,result:SaveNoteResult,capture:unknown)=>Promise<boolean>;
}

function toEditorDoc(body: VersionedBody | null | undefined): ProseMirrorNode {
  if (!body) return EMPTY_DOC;
  const adapted=bodyToProseMirror(body);
  if(adapted.losses.length||!isEditableNoteTree(adapted.value))return{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:bodyPlainText(body)||'[此结构仅支持只读预览]'}]}]};
  return adapted.value;
}
const sessionIdentities = new WeakMap<NoteViewSession, number>();
let nextSessionIdentity = 0;

/** Async controls and the live editor belong to a session, not equal text.
 * Ordinary authority/revision updates keep the same session and editor. */
export function NoteTool(props: NoteToolProps) {
  let identity = sessionIdentities.get(props.session);
  if (identity === undefined) {
    identity = ++nextSessionIdentity;
    sessionIdentities.set(props.session, identity);
  }
  return <SessionNoteTool key={identity + '/' + props.view.view_id} {...props} />;
}

function SessionNoteTool(props: NoteToolProps) {
  const { view, note, session, onLocalState, onExportConflictCopy, readOnly, onReady, onDraftChanged, beforeCommit, afterCommit } = props;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      session.endComposition();
      session.setFocus(false);
    };
  }, [session]);
  const composingRef = useRef(false);
  const syncedSession = useRef<NoteViewSession|null>(null);
  const scrollHost = useRef<HTMLDivElement>(null);
  const syncedRef = useRef<string>("");
  const[reading,setReading]=useState(()=>{const local=view.local_state as Record<string,unknown>;return local.note_presentation?local.note_presentation==='read':view.resource_refs.some(r=>r.entity_type==='paper_artifact');});
  const [notice, setNotice] = useState("");
  const [connectionsOpen,setConnectionsOpen]=useState(false),connectionBusy=useRef(false),connectionAlive=useRef(true),connectionOwner=useRef('');connectionOwner.current=note.noteId+'/'+view.view_id;
  useEffect(()=>{connectionAlive.current=true;return()=>{connectionAlive.current=false;};},[]);
  const [busy, setBusy] = useState(false);
  const [historyOpen,setHistoryOpen]=useState(false),[historyPending,setHistoryPending]=useState(()=>session.isApplyingHistory);
  const historyRetryBusy=useRef(false);
  const [imagePending,setImagePending]=useState(false),imageImporter=useRef<NoteImageImporter|null>(null);
  const [tick, setTick] = useState(0);

  const rerender = useCallback(() => setTick((n) => n + 1), []);
  useEffect(()=>session.subscribeHistoryRestore(()=>{
    setHistoryPending(session.isApplyingHistory);
    rerender();
  }),[session,rerender]);
  const openEvidence=useRef(props.onOpenEvidence);openEvidence.current=props.onOpenEvidence;
  const openConnectionRef=useRef<(id:string)=>void>(()=>{});
  const extensions=useMemo(()=>createNoteExtensions(id=>openEvidence.current?.(id),files=>imageImporter.current?.(files)??false,id=>openConnectionRef.current(id)),[]);
  const adaptation=bodyToProseMirror(session.displayBody);
  const protectedBody=adaptation.losses.length>0||!isEditableNoteTree(adaptation.value)||hasProtectedNoteContent(session.displayBody.root);
  const [discarding,setDiscarding]=useState(false),discardLock=useRef(false);
  const effectiveReadOnly=Boolean(readOnly||protectedBody||discarding);
  const protection=useRef(effectiveReadOnly);protection.current=effectiveReadOnly||reading;
  const enterEditMode=useRef<()=>boolean>(()=>false);enterEditMode.current=()=>{if(effectiveReadOnly||session.isComposing||session.isPreparingAttachment||session.currentStatus==='submitting'||busy||historyPending)return false;if(reading){setReading(false);onLocalState?.({readingMode:'edit'});}return true;};

  const editor = useEditor({
    extensions,
    content: toEditorDoc(session.displayBody),
    editorProps: {
      attributes: {
        class: "note-surface",
        "aria-label": `笔记正文（视图 ${view.view_id}）`,
        spellcheck: "false",
        "data-view-id": view.view_id,
      },
    },
    onUpdate: ({ editor: current }) => {
      if(protection.current)return;
      const converted = proseMirrorToBody(current.getJSON() as unknown as ProseMirrorNode);
      if(converted.losses.length){setNotice('当前内容含不支持的格式，未覆盖原正文。');return;}
      const accepted = session.edit({
        body: converted.value,
        selection: selectionOf(current),
      });
      if (!accepted) {
        setNotice("该视图未获得焦点，输入已忽略");
        return;
      }
      // A previous explicit save result must not override the current dirty
      // session message after another edit (including after Markdown export).
      setNotice("");
      onLocalState?.({ selection: selectionOf(current) });
      onDraftChanged?.();
      rerender();
    },
  });

  // Restoring a selected draft replaces the session while retaining this DOM
  // editor. Adopt that session's draft, rather than re-applying canonical props.
  useEffect(()=>{
    if(!editor||composingRef.current||syncedSession.current===session)return;
    editor.commands.setContent(toEditorDoc(session.displayBody) as never,{emitUpdate:false});
    syncedRef.current=JSON.stringify(session.displayBody.root);
    syncedSession.current=session;
    const local=view.local_state as {selection?:Selection|null;scroll_top?:number};
    const position=session.inspect();
    const selection=position.selection??local.selection;
    if(selection){const max=editor.state.doc.content.size;editor.commands.setTextSelection({from:Math.max(0,Math.min(max,selection.from)),to:Math.max(0,Math.min(max,selection.to))});}
    if(scrollHost.current)scrollHost.current.scrollTop=position.scrollTop||Number(local.scroll_top)||0;
  },[editor,session,tick]);

  /* 焦点：只有焦点视图能接收编辑；失焦不清草稿 */
  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom.closest('.note-tool')??editor.view.dom;
    const onFocus = () => {
      session.setFocus(true);
      rerender();
    };
    const onBlur = (event:Event) => {
      const next=(event as FocusEvent).relatedTarget;if(next instanceof Node&&dom.contains(next))return;
      session.setFocus(false);
      rerender();
    };
    dom.addEventListener("focusin", onFocus);
    dom.addEventListener("focusout", onBlur);
    return () => {
      dom.removeEventListener("focusin", onFocus);
      dom.removeEventListener("focusout", onBlur);
    };
  }, [editor, session, rerender]);

  /* IME：组合期间不替换内容、不提交、不迁移焦点 */
  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom.closest('.note-tool')??editor.view.dom;
    const onStart = () => {
      composingRef.current = true;
      session.beginComposition();
      rerender();
    };
    const onEnd = () => {
      composingRef.current = false;
      session.endComposition();
      rerender();
    };
    dom.addEventListener("compositionstart", onStart);
    dom.addEventListener("compositionend", onEnd);
    return () => {
      dom.removeEventListener("compositionstart", onStart);
      dom.removeEventListener("compositionend", onEnd);
    };
  }, [editor, session, rerender]);

  /* 权威推进 → 交给 session 判定；只有"无脏稿"才允许覆盖编辑器 */
  useEffect(() => {
    const outcome = session.adoptAuthority(note);
    const key = JSON.stringify(note.body?.root ?? null);
    if (!editor) return;
    if (composingRef.current) return; // 组合中一律不动
    if (outcome.followed && key !== syncedRef.current) {
      editor.commands.setContent(toEditorDoc(note.body) as never, { emitUpdate: false });
      syncedRef.current = key;
    }
    rerender();
  }, [editor, note, session, rerender]);

  /* 只读态跟随 session（冲突/提交中不改可编辑性，交给用户继续看） */
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!effectiveReadOnly&&!reading, false);
  }, [editor, effectiveReadOnly,reading]);

  // Advertise readiness after restoring the session, installing focus/IME
  // listeners and applying read-only protection. Hosts may insert immediately.
  useEffect(() => {
    if (editor) return onReady?.(editor,{enterEditMode:()=>enterEditMode.current()});
  }, [editor,onReady]);

  const status = session.currentStatus;
  const dirty = session.isDirty;
  const conflicting = status === "conflict";

  const handleSave = useCallback(async () => {
    if (busy || effectiveReadOnly) return;
    if(session.isPreparingAttachment){setNotice('图片正在处理，请等待完成或取消后再提交正文。');return;}
    if(composingRef.current){setNotice('输入法组合中，暂不提交；请完成组词后再保存。');return;}
    setBusy(true);
    setNotice("");
    try {
      // Saving is an explicit action on this view's captured draft. Moving focus
      // from the editor to its own toolbar must not cancel that action.
      let capture: unknown;
      try {
        capture = await beforeCommit?.();
      } catch {
        if (alive.current) setNotice("草稿保存准备未确认，当前内容保留，正文尚未提交。请重试草稿保存后再保存正文。");
        return;
      }
      // The preparation did not submit anything. A departed session keeps its
      // draft, rather than starting a hidden save after the user has switched.
      if (!alive.current) return;
      const outcome = await session.submit();
      afterCommit?.(outcome, capture);
      if (alive.current) setNotice(outcome.message ?? "");
    } finally {
      if (alive.current) {
        setBusy(false);
        rerender();
      }
    }
  }, [busy, session, effectiveReadOnly, rerender, beforeCommit, afterCommit]);
  useNoteAutoCommit(session,busy||effectiveReadOnly||imagePending||historyOpen||historyPending,handleSave,setNotice);
  const nativeCommandBusy=useRef(false);
  useEffect(()=>window.paperbusNativeNote?.onCommand?.(event=>{
    if(event.noteId!==session.noteId||event.viewId!==view.view_id)return;
    if(nativeCommandBusy.current||busy||historyPending||session.currentStatus==='submitting'||document.body.inert){setNotice('当前笔记操作仍在确认，请稍后重试菜单操作。');return;}
    if(composingRef.current||session.isComposing){setNotice('请先结束输入法组词，再操作笔记菜单。');return;}
    if(session.isPreparingAttachment){setNotice('图片或公式正在处理，请完成或取消后再操作笔记菜单。');return;}
    if(event.command==='save'){
      if(effectiveReadOnly){setNotice('此笔记当前只读，未提交修改；原正文保持。');return;}
      if(!session.isDirty){setNotice('本视图没有待提交的正文修改。');return;}
      nativeCommandBusy.current=true;
      void handleSave().catch(()=>setNotice('菜单保存回执未确认，草稿保留，请用原窗口重试。')).finally(()=>{nativeCommandBusy.current=false;});
      return;
    }
    if(event.command==='toggle-reading'){setReading(value=>!value);onLocalState?.({readingMode:reading?'edit':'read'});return;}
    if(event.command==='history'){
      if(typeof window.paperbusWorkspace?.listNoteHistory!=='function'||typeof window.paperbusWorkspace?.readNoteHistory!=='function'){setNotice('当前窗口没有版本历史服务，请回主工作台查看。');return;}
      setHistoryOpen(true);return;
    }
    if(effectiveReadOnly||reading||!editor){setNotice('请先切换到可编辑正文，再撤销或重做笔记编辑。');return;}
    editor.view.focus();const applied=event.command==='undo'?editor.commands.undo():event.command==='redo'?editor.commands.redo():false;
    if(!applied)setNotice('当前没有可'+(event.command==='undo'?'撤销':'重做')+'的笔记编辑。');
  }),[editor,session,view.view_id,busy,historyPending,effectiveReadOnly,reading,handleSave,onLocalState]);

  const handleDiscard = useCallback(async () => {
    if(discardLock.current||busy||effectiveReadOnly)return;
    if(session.isPreparingAttachment){setNotice('图片正在处理，请先完成或取消图片插入。');return;}
    if(composingRef.current){setNotice('请先完成输入法组词，再决定是否放弃草稿。');return;}
    if(!props.onRecycleDraft){const message='当前宿主没有可恢复的草稿回收能力，原稿保留；请先保存或另存。';session.pauseAutoCommit(message);setNotice(message);return;}
    const generation=session.inspect().generation;
    discardLock.current=true;setDiscarding(true);session.setPreparingAttachment(true);setNotice('正在保留草稿并确认回收…');
    try{
      if(!await props.onRecycleDraft())throw Error('草稿回收尚未确认，原输入保留。');
      if(session.inspect().generation!==generation||session.isComposing)throw Error('原稿已保留在回收站，期间的新输入仍保留，请先核对。');
      session.discardDraft();
      if(editor&&!editor.isDestroyed){editor.commands.setContent(toEditorDoc(session.displayBody) as never,{emitUpdate:false});syncedRef.current=JSON.stringify(session.displayBody.root);}
      if(alive.current){setNotice('已移入草稿回收站，可从待恢复草稿入口还原；已提交正文保持。');rerender();}
    }catch(error){const message='草稿回收尚未确认：'+(error instanceof Error?error.message:'写盘失败。')+' 当前稿保留，自动正文提交已暂停，请核对保存状态。';session.pauseAutoCommit(message);if(alive.current)setNotice(message);}
    finally{
      session.setPreparingAttachment(false);discardLock.current=false;if(alive.current){setDiscarding(false);rerender();}
    }
  }, [session,editor,rerender,busy,effectiveReadOnly,props.onRecycleDraft]);

  async function confirmDepartedHistory():Promise<void>{
    if(historyRetryBusy.current||busy||session.isComposing||!session.hasHistoryRestoreRetry)return;
    historyRetryBusy.current=true;setBusy(true);
    try{
      await session.retryHistoryRestore();
      if(!alive.current)return;
      if(session.isApplyingHistory){
        setNotice('历史恢复回执仍未确认；保留同一请求，请核对后再次明确重试。');
      }else{
        if(editor&&!editor.isDestroyed&&!session.isDirty&&!session.isComposing){
          editor.commands.setContent(toEditorDoc(session.displayBody) as never,{emitUpdate:false});
          syncedRef.current=JSON.stringify(session.displayBody.root);
        }
        setNotice('原历史恢复请求已结束确认，请核对当前正文与修订；原有历史继续保留。');
      }
    }catch{if(alive.current)setNotice('历史恢复回执仍未确认；原稿与同一恢复请求保留，请重试。');}
    finally{historyRetryBusy.current=false;if(alive.current){setBusy(false);setHistoryPending(session.isApplyingHistory);rerender();}}
  }

  const handleExportCopy = useCallback(() => {
    const copy = session.exportConflictCopy();
    if (!copy) {
      setNotice("没有可导出的本地稿");
      return;
    }
    onExportConflictCopy?.(copy);
    setNotice(onExportConflictCopy?"已请求另存本地副本，请查看保存结果。":"当前宿主未提供副本保存入口，草稿保持。");
  }, [session, onExportConflictCopy]);

  const badge = useMemo(() => {
    if(historyPending)return{text:'历史恢复待确认…',tone:'busy'};
    if(imagePending)return{text:'图片准备中…',tone:'busy'};
    if (status === "saved") return { text: "已保存", tone: "ok" };
    if (status === "conflict") return { text: `冲突 · base rev ${session.base}`, tone: "warn" };
    if (status === "error") return { text: "保存失败 · 草稿保留", tone: "err" };
    if (status === "submitting") return { text: "提交中…", tone: "busy" };
    if (dirty) return { text: `未提交 · base rev ${session.base}`, tone: "warn" };
    return { text: `rev ${session.base}`, tone: "idle" };
  }, [status, dirty, session.base,imagePending,historyPending]);

  async function openConnection(id:string){
    if(connectionBusy.current)throw Error('已有笔记窗口请求尚未确认，请先检查已有窗口。');
    if(session.isComposing||session.isPreparingAttachment||session.currentStatus==='submitting')throw Error('请先完成当前输入或保存确认，再打开关联笔记。');
    const owner=connectionOwner.current,api=window.paperbusWorkspace;if(!api?.openNoteConnection)throw Error('当前窗口尚未接入笔记连接，请回主工作台查看。');
    connectionBusy.current=true;try{const result=await api.openNoteConnection({noteId:note.noteId,targetId:id});if(!connectionAlive.current||connectionOwner.current!==owner)return;if(result.status!=='opened'||result.noteId!==id)throw Error(result.status==='error'?result.message:'关联窗口回执不匹配，请先核对已有窗口。');}finally{connectionBusy.current=false;}
  }
  openConnectionRef.current=id=>{void openConnection(id).catch(error=>setNotice(error instanceof Error?error.message:'关联打开未确认，当前稿保持。'));};
  function insertConnection(target:NoteConnectionItem){
    const owner=connectionOwner.current;setConnectionsOpen(false);
    setTimeout(()=>{if(!connectionAlive.current||connectionOwner.current!==owner||!editor||editor.isDestroyed||document.body.inert)return;
      if(!enterEditMode.current()||session.isComposing||editor.view.composing){setNotice('当前笔记暂不可插入，原稿保持；请结束输入或保存确认后重试。');return;}
      editor.view.focus();const ok=editor.commands.insertContent([{type:'text',text:target.title,marks:[{type:'link',attrs:{href:'paperbus-note:'+target.id}}]},{type:'text',text:' '}]);
      setNotice(ok?'已插入笔记连接；请按保存状态确认提交。关联列表只显示已提交连接。':'连接未插入，原稿保持，请选择光标位置后重试。');
    },0);
  }
  return (
    <div className="note-tool" data-view-id={view.view_id} data-dirty={dirty ? "true" : "false"}>
      {connectionsOpen&&<NoteConnectionsDialog noteId={note.noteId} api={window.paperbusWorkspace} canInsert={!effectiveReadOnly&&!busy&&!imagePending&&!historyPending&&!composingRef.current} onInsert={insertConnection} onOpen={openConnection} onClose={()=>setConnectionsOpen(false)}/>}
      <header className="note-tool-bar"><button type="button" disabled={busy||imagePending} aria-pressed={reading} onClick={()=>{if(composingRef.current){setNotice('请先结束输入法组合，再切换阅读与编辑。');return;}setReading(v=>!v);onLocalState?.({readingMode:reading?'edit':'read'});}}>{reading?'编辑正文':'阅读排版'}</button>
        {props.onOpenOriginal&&view.resource_refs.some(r=>r.paper_version_id)&&<button type="button" aria-label="查看原文" title={view.resource_refs.find(r=>r.paper_version_id)?.asset_sha256?'查看绑定的原文':'该旧成果未记录原件摘要，打开后请核对原件'} onClick={()=>{const source=view.resource_refs.find(r=>r.paper_version_id);if(source?.paper_version_id)props.onOpenOriginal?.(source.paper_version_id,undefined,source.asset_sha256);}}>查看原文{!view.resource_refs.find(r=>r.paper_version_id)?.asset_sha256&&<small style={{marginInlineStart:4}}>原件待核对</small>}</button>}
        {props.onOpenRelated&&view.resource_refs.some(r=>r.paper_version_id&&r.asset_sha256)&&<button type="button" onClick={()=>props.onOpenRelated?.(view)}>相关讲解</button>}
        {typeof window.paperbusWorkspace?.listNoteConnections==='function'&&<button type="button" disabled={busy||imagePending||historyPending} onClick={()=>setConnectionsOpen(true)}>关联笔记</button>}
        <span className="note-tool-title" title={note.title}>
          {note.title}
        </span>
        <span className={`note-tool-badge note-tool-badge--${badge.tone}`} data-testid="note-status">
          {badge.text}
        </span>
        <span className="note-tool-spacer" />
        {typeof window.paperbusWorkspace?.listNoteHistory==='function'&&typeof window.paperbusWorkspace?.readNoteHistory==='function'&&<button type="button" aria-label="笔记版本历史" title="预览或恢复笔记历史修订" disabled={busy||imagePending||historyPending} onClick={()=>setHistoryOpen(true)}>历史</button>}
        {!historyOpen&&session.hasHistoryRestoreRetry&&<button type="button" disabled={busy||session.isComposing} onClick={()=>void confirmDepartedHistory()}>重试确认历史恢复</button>}
        {note.manualAnswerAvailable&&<ManualAnswerSource noteId={note.noteId} api={window.paperbusWorkspace}/>}
        {conflicting && (
          <button type="button" onClick={handleExportCopy} data-testid="note-export-copy">
            导出本地副本
          </button>
        )}
        {dirty && (
          <button type="button" disabled={busy||discarding||effectiveReadOnly} onClick={()=>void handleDiscard()} data-testid="note-discard">
            {discarding?'正在确认回收…':session.currentStatus==='error'&&notice.includes('草稿回收')?'重试确认回收':'移入草稿回收站'}
          </button>
        )}
        <button
          type="button"
          onMouseDown={event=>event.preventDefault()}
          onClick={handleSave}
          disabled={busy || imagePending || !dirty || effectiveReadOnly}
          data-testid="note-save"
        >
          {busy ? "保存中…" : "保存"}
        </button>
      </header>
      <NoteOriginBar origin={note.origin} body={session.displayBody}/>
      {(()=>{const artifact=view.resource_refs.find(r=>r.entity_type==='paper_artifact'&&r.paper_version_id&&r.asset_sha256);return note.origin?.kind==='external'&&artifact&&props.onOpenOriginal&&typeof window.paperbusWorkspace?.resolveLibraryResource==='function'&&typeof window.paperbusWorkspace?.getProjectContext==='function'?<PackageReadingSources key={[artifact.entity_id,artifact.revision,note.noteId,artifact.paper_version_id,artifact.asset_sha256].join('/')} api={window.paperbusWorkspace} artifactId={artifact.entity_id} revision={artifact.revision} noteId={note.noteId} paperVersionId={artifact.paper_version_id!} assetSha256={artifact.asset_sha256!} onOpen={props.onOpenOriginal}/>:null;})()}
      {historyOpen&&<NoteHistoryPanel noteId={session.noteId} api={window.paperbusWorkspace} beforeRestore={props.beforeHistoryRestore} afterRestore={props.afterHistoryRestore} expectedRevision={()=>session.base} restoreBlocker={()=>session.isDirty?'先保存或保留当前草稿，再恢复历史；未提交内容不会被覆盖。':session.isComposing?'请先结束输入法组合。':effectiveReadOnly?'当前笔记受只读保护，不能恢复覆盖。':imagePending||busy?'请先完成当前笔记操作。':null} onPending={value=>{session.setApplyingHistory(value);if(alive.current)setHistoryPending(value);}} onRetryAvailable={retry=>session.setHistoryRestoreRetry(retry)} onRestored={async restored=>{if(session.isDirty||session.isComposing)throw Error('当前草稿已变化，保留恢复请求，请先核对本地稿。');session.adoptAuthority({noteId:restored.id,title:restored.title,revision:restored.revision,body:restored.body});if(editor&&!editor.isDestroyed)editor.commands.setContent(toEditorDoc(session.displayBody) as never,{emitUpdate:false});if(alive.current){syncedRef.current=JSON.stringify(session.displayBody.root);rerender();}await props.onCanonicalRestored?.();}} onClose={()=>setHistoryOpen(false)}/>}
      {!reading&&<FormulaControls editor={editor} composing={composingRef.current} disabled={busy||effectiveReadOnly||imagePending} onNotice={setNotice}><NoteImageControls editor={editor} composing={composingRef.current} disabled={busy||effectiveReadOnly} api={window.paperbusWorkspace} onNotice={setNotice} onPending={value=>{session.setPreparingAttachment(value);setImagePending(value);}} onImporter={value=>{imageImporter.current=value;}}/></FormulaControls>}
      <div className="note-tool-body" data-testid="note-body" ref={scrollHost} onScroll={event=>{const scrollTop=event.currentTarget.scrollTop;session.setViewport({scrollTop});onLocalState?.({scrollTop});}}>
        {reading&&<NativeReading fontSize={Number((view.local_state as Record<string,unknown>).reading_font_size??16)} onFontSize={value=>onLocalState?.({readingFontSize:value})} readAsset={window.paperbusWorkspace?.readAsset} body={session.displayBody} onEvidence={props.onOpenEvidence} onNoteLink={id=>openConnectionRef.current(id)}/>}<div hidden={reading}><EditorContent editor={editor} /></div>
      </div>
      <details className="note-tool-office" data-testid="note-office-actions">
        <summary>导出已提交正文</summary>
        <NoteOfficeExport noteId={note.noteId} dirty={dirty} revision={note.revision}/>
      </details>

      {(props.readOnlyReason || notice || session.message || protectedBody) && (
        <footer className="note-tool-note" data-testid="note-notice">
          {props.readOnlyReason || notice || session.message || '此笔记含暂不支持的结构，当前只读；原正文完整保留。'}
        </footer>
      )}
      <span hidden data-testid="note-session-state">
        {JSON.stringify(session.inspect())}
      </span>
      <span hidden data-testid="note-render-tick">
        {tick}
      </span>
    </div>
  );
}

function selectionOf(editor: {
  state: { selection: { from: number; to: number } };
}): Selection | null {
  const { from, to } = editor.state.selection;
  if (typeof from !== "number" || typeof to !== "number") return null;
  return { from: Math.min(from, to), to: Math.max(from, to) };
}

/** 供父级构造 session 的便捷工厂（保持依赖注入，便于测试）。 */
export function createNoteSession(input: NoteViewSessionOptions): NoteViewSession {
  return new NoteViewSession(input);
}

export type { SaveNoteResult };

/// <reference types="vite/client" />
/**
 * UI-03 — PaperBus 主工作台接线层。
 *
 * 本文件只保留"业务状态 + 受限 API 调用"，布局外观全部交给 workspace/WorkspaceShell。
 * 既有能力逐条保留：系统原生 PDF 导入、文献/笔记选择、四模式容器、网页/笔记伴读切换、
 * 连续可调双区布局（LayoutShell）、以及未保存编辑的切换保护。
 *
 * 刻意不改的边界：
 * 1. BrowserPanel 以无 props 方式挂载。父级传入内联 onStateChange 会因依赖链抖动形成
 *    close/open 循环（已由独立复审实测），本任务不引入该回调。
 * 2. 不新增搜索、统计、AI 分析等后端并不存在的入口。
 * 3. 不直接访问文件系统：所有读写仍经 window.paperbusWorkspace 受限 API。
 */
import {CanonicalReadOnlyNotice} from './recovery/CanonicalReadOnlyNotice';
import { useEffect, useRef, useState, type ComponentType } from "react";
import {LocalReadTimeout,withLocalReadDeadline} from './async/local-read-deadline';
import type {
  ReaderView,
  ReadingMode,
  WorkspaceSnapshot,
} from "../shared/workspace-api";
import type { VersionedBody } from "../shared/domain";
import {
  WorkspaceShell,
  type CompanionTab,
  type WorkspaceView,
} from "./workspace/WorkspaceShell";
import { NewNoteEmpty, NewProjectEmpty } from "./workspace/EmptyState";
import "./workspace.css";
import {ImportQueue} from './tools/ImportQueue';
import './tools/pdf-multi-workspace.css';
import {ResearchWorkbench} from './workbench/ResearchWorkbench';

const modules = import.meta.glob(
  "./{reader/PdfReader,reader/ReaderContainer,notes/NoteEditor,browser/BrowserPanel}.tsx",
  { eager: true },
);
function find(file: string, name: string): ComponentType<any> | null {
  return (
    (modules[file] as Record<string, ComponentType<any>> | undefined)?.[name] ||
    null
  );
}
const PdfReader = find("./reader/PdfReader.tsx", "PdfReader"),
  ReaderContainer = find("./reader/ReaderContainer.tsx", "ReaderContainer");
const NoteEditor = find("./notes/NoteEditor.tsx", "NoteEditor"),
  BrowserPanel = find("./browser/BrowserPanel.tsx", "BrowserPanel");
const waiting = (name: string) => (
  <div className="module-wait" role="status">
    {name}尚未完成接入，当前不宣称可用。
  </div>
);
const emptyBody = (): VersionedBody => ({
  ast_format: "paperbus_ast_v1",
  ast_revision: 1,
  root: {
    node_type: "doc",
    children: [{ node_type: "paragraph", children: [] }],
  },
});

export function App() {
  const [showMulti,setShowMulti]=useState(true);
  // Hidden legacy tools must not decode PDFs or create a second editor on
  // startup. Once explicitly visited, retain their instances and unsent input.
  const [legacyVisited,setLegacyVisited]=useState(false);
  // Tool recovery needs the authoritative first snapshot, not the empty loading placeholder.
  // Later refreshes keep the mounted tools and their unsent local input alive.
  const [snapshotReady, setSnapshotReady] = useState(false);
  const [initialReadError, setInitialReadError] = useState('');
  const snapshotRead=useRef({epoch:0,mounted:true,ready:false});
  const ratioEdited=useRef(false);
  const [data, setData] = useState<WorkspaceSnapshot>({
    revision: 1,
    notes: [],
    papers: [],
    recovered: false,
  });
  const [paperId, setPaperId] = useState(""),
    [noteId, setNoteId] = useState("");
  const [mode, setMode] = useState<ReadingMode>("original");
  const [companionTab, setCompanionTab] = useState<CompanionTab>("notes");
  const [view, setView] = useState<WorkspaceView>("reading");
  const [readerView, setReaderView] = useState<ReaderView>({
    pageIndex: 0,
    zoom: 1,
  });
  const [ratio, setRatio] = useState<number | null>(null);
  const [message, setMessage] = useState("正在读取本地工作区…"),
    [busy, setBusy] = useState(false),
    [noteBusy, setNoteBusy] = useState(false),
    [dirty, setDirty] = useState(false);
  const paper = data.papers.find((p) => p.paperVersionId === paperId) || null,
    note = data.notes.find((n) => n.id === noteId) || null;

  async function refresh() {
    if(!snapshotRead.current.mounted)throw Error('Workspace reader is no longer mounted');
    const epoch=++snapshotRead.current.epoch;
    try {
    const next = await withLocalReadDeadline(()=>window.paperbusWorkspace.snapshot());
    if(!snapshotRead.current.mounted||epoch!==snapshotRead.current.epoch)throw Error('Workspace read was superseded');
    setData(next);
    snapshotRead.current.ready=true;
    setSnapshotReady(true);
    setInitialReadError('');
    setPaperId((id) => id || next.papers[0]?.paperVersionId || "");
    setNoteId((id) => id || next.notes[0]?.id || "");
    return next;
    } catch (error) {
      if(snapshotRead.current.mounted&&epoch===snapshotRead.current.epoch&&!snapshotRead.current.ready)setInitialReadError(error instanceof LocalReadTimeout
        ?'工作区读取超时，原文件未改动。请重试读取工作区。'
        :'工作区读取失败，原文件未改动。请检查访问权限后重试。');
      throw error;
    }
  }

  useEffect(() => {
    let current=true;
    snapshotRead.current.mounted=true;
    const initialEpoch=snapshotRead.current.epoch+1;
    Promise.all([refresh(), window.paperbusWorkspace.loadLayout()])
      .then(([next, layout]) => {
        if(!current||initialEpoch!==snapshotRead.current.epoch)return;
        if(!ratioEdited.current)setRatio(layout.ratio);
        setMessage(
          next.recovered
            ? "已读取上一完整提交，请检查恢复状态后再写入。"
            : "文献与笔记保存在本机。",
        );
      })
      .catch(() => {if(current&&initialEpoch===snapshotRead.current.epoch)setMessage("工作区读取失败，请保留原文件并检查访问权限。");});
    return()=>{current=false;snapshotRead.current.mounted=false;snapshotRead.current.epoch++;};
  }, []);

  /* 网页原生视图只在真正可见时显示；文献库视图下必须让位，避免盖住列表。 */
  useEffect(() => {
    if (BrowserPanel)
      window.paperbusWorkspace
        .browser({
          action: "overlay",
          overlay: showMulti || view !== "reading" || companionTab !== "browser",
        })
        .catch(() => undefined);
  }, [view, companionTab,showMulti]);

  async function importPdf() {
    setBusy(true);
    try {
      const r = await window.paperbusWorkspace.importPdf();
      if (r.status === "imported" && r.paper) {
        try{await refresh();}catch{setMessage('文献已导入，但资料列表尚未刷新。请刷新或重开项目核对，不要重复导入。');return;}
        setPaperId(r.paper.paperVersionId);
        setReaderView({ pageIndex: 0, zoom: 1 });
        setView("reading");
        setMessage(`已导入 ${r.paper.fileName}，共 ${r.paper.pageCount} 页。`);
      } else
        setMessage(
          r.status === "cancelled"
            ? "已取消导入。"
            : r.message || "导入失败，原文件未修改。",
        );
    } catch {
      setMessage("导入失败，原文件未修改。");
    } finally {
      setBusy(false);
    }
  }

  const maySwitch = () =>
    !dirty || window.confirm("当前笔记有未保存内容，确认放弃这些编辑并切换？");

  function selectPaper(nextPaperId: string) {
    setPaperId(nextPaperId);
    setReaderView({ pageIndex: 0, zoom: 1 });
    setView("reading");
  }

  function selectNote(nextNoteId: string) {
    if (nextNoteId !== noteId && !maySwitch()) return;
    setNoteId(nextNoteId);
    setDirty(false);
    setCompanionTab("notes");
    setView("reading");
  }

  async function newNote() {
    if (!maySwitch()) return;
    setNoteBusy(true);
    try {
      const r = await window.paperbusWorkspace.saveNote({
        title: "未命名笔记",
        body: emptyBody(),
        expectedRevision: 0,
        idempotencyKey: "new_" + crypto.randomUUID().replaceAll("-", ""),
      });
      if (r.status === "saved" && r.note) {
        try{await refresh();}catch{setMessage('已创建独立笔记，但列表尚未刷新。请刷新或重开项目核对，不要重复创建。');return;}
        setNoteId(r.note.id);
        setDirty(false);
        setCompanionTab("notes");
        setView("reading");
        setMessage("已创建独立笔记。");
      } else setMessage(r.message || "创建失败。");
    } catch {
      setMessage("创建失败，原始数据未修改。");
    } finally {
      setNoteBusy(false);
    }
  }

  async function saveNote(body: VersionedBody, expectedRevision: number) {
    if (!note) return { status: "error" as const, message: "请先选择笔记。" };
    const r = await window.paperbusWorkspace.saveNote({
      noteId: note.id,
      title: note.title,
      body,
      expectedRevision,
      idempotencyKey: "save_" + crypto.randomUUID().replaceAll("-", ""),
    });
    if (r.status === "saved") {
      try{await refresh();setMessage("已保存。");}
      catch{setMessage('笔记已保存，但列表尚未刷新。保存回执保留，请刷新或重开项目核对。');}
    } else setMessage(r.message || "保存失败，编辑仍保留。");
    return r;
  }

  function changeRatio(value: number) {
    ratioEdited.current=true;
    setRatio(value);
    window.paperbusWorkspace
      .saveLayout({ ratio: value })
      .catch(() => setMessage("布局保存失败，正文不受影响。"));
  }

  const original = paper ? (
    PdfReader ? (
      <PdfReader asset={paper} view={readerView} onViewChange={setReaderView} />
    ) : (
      waiting("PDF阅读组件")
    )
  ) : (
    <NewProjectEmpty busy={busy} onImportPdf={importPdf} />
  );

  const reading = ReaderContainer ? (
    <ReaderContainer mode={mode} onModeChange={setMode} original={original} />
  ) : (
    <>
      {waiting("四模式容器")}
      {original}
    </>
  );

  const notesPane = note ? (
    NoteEditor ? (
      <NoteEditor note={note} readOnly={Boolean(data.compatibility?.readOnly)} onSave={saveNote} onDirtyChange={setDirty} />
    ) : (
      waiting("独立笔记编辑器")
    )
  ) : (
    <NewNoteEmpty busy={noteBusy} onNewNote={newNote} />
  );

  const browserPane = !showMulti && view === 'reading' && companionTab === 'browser'
    ? (BrowserPanel ? <BrowserPanel /> : waiting("真实内嵌网页")) : null;

  return (<div className="cw06-desktop"><CanonicalReadOnlyNotice compatibility={data.compatibility}/>{!showMulti&&<div className="cw06-topbar"><ImportQueue onComplete={()=>{void refresh().catch(()=>setMessage('资料列表尚未刷新，请核对导入回执后重试读取，不要重复导入。'));}}/><button type="button" onClick={()=>setShowMulti(true)}>返回自由画布</button></div>}<div className="cw06-content" hidden={!showMulti}>{snapshotReady?<ResearchWorkbench active={showMulti} recovered={data.recovered} papers={data.papers} onRefresh={async()=>{await refresh();}} onReturn={()=>{setLegacyVisited(true);setShowMulti(false);}}/>:<div className="module-wait" role="status" data-testid="workspace-initial-load"><p>{initialReadError||'正在读取本地工作区…'}</p>{initialReadError&&<button type="button" onClick={()=>{setInitialReadError('');void refresh().catch(()=>undefined);}}>重试读取工作区</button>}</div>}</div><div className="cw06-content" hidden={showMulti}>{legacyVisited&&
    <WorkspaceShell
      papers={data.papers}
      notes={data.notes}
      activePaperId={paperId}
      activeNoteId={noteId}
      view={view}
      onViewChange={setView}
      companionTab={companionTab}
      onCompanionTabChange={setCompanionTab}
      busy={busy}
      noteBusy={noteBusy}
      dirty={dirty}
      recovered={data.recovered}
      message={message}
      ratio={ratio}
      onRatioChange={changeRatio}
      onImportPdf={importPdf}
      onSelectPaper={selectPaper}
      onSelectNote={selectNote}
      onNewNote={newNote}
      reading={reading}
      notesPane={notesPane}
      browserPane={browserPane}
    />}</div></div>
  );
}

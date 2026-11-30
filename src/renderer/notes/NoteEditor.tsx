/**
 * PAR-B — Standalone note editor.
 *
 * Rule that shapes this component: ProseMirror is the in-memory editing
 * representation only. Everything that leaves this component is converted to
 * `paperbus_ast_v1` (`node_type` / `children`) and PB-005 stays authoritative.
 *
 * Two invariants are enforced here and covered by real component tests:
 *  1. An external refresh of the *same* note must never clear unsaved text or the caret.
 *  2. An in-flight IME composition must never be replaced or truncated.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";

import {createNoteExtensions} from './note-extensions';
import {FormulaControls} from './FormulaControls';
import {NoteImageControls,type NoteImageImporter} from './NoteImageControls';
import {hasProtectedNoteContent,isEditableNoteTree} from '../../domain/notes/node-registry';

import type { VersionedBody } from "../../shared/domain";
import type { NoteRecord, SaveNoteResult } from "../../shared/workspace-api";
import {
  bodyToProseMirror,
  createEmptyBody,
  proseMirrorToBody,
  type AdaptationLoss,
  type ProseMirrorNode,
} from "../../domain/notes/NoteService";
import "./notes.css";

export interface NoteEditorProps {
  readOnly?:boolean;
  note: NoteRecord | null;
  onSave: (body: VersionedBody, expectedRevision: number) => Promise<SaveNoteResult>;
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Hands the live editor to the host. Needed by later wiring that must insert
   * content programmatically (citations, formulas) without a second body model.
   */
  onReady?: (editor: Editor) => void;
}

const EMPTY_DOC: ProseMirrorNode = { type: "doc", content: [{ type: "paragraph" }] };

function rootKey(body: VersionedBody | null | undefined): string {
  return body ? JSON.stringify(body.root) : "";
}

function toEditorDoc(body: VersionedBody | null | undefined): ProseMirrorNode {
  if (!body) return EMPTY_DOC;
  return bodyToProseMirror(body).value;
}

export function NoteEditor({ note, onSave, onDirtyChange, onReady, readOnly=false }: NoteEditorProps) {
  const composingRef = useRef(false);
  const dirtyRef = useRef(false);
  const loadedNoteIdRef = useRef<string | null>(null);
  const syncedRootRef = useRef<string>("");
  const [composing, setComposing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState("");
  const [status, setStatus] = useState<"idle" | "saving">("idle");
  const [imagePending,setImagePending]=useState(false),imageImporter=useRef<NoteImageImporter|null>(null);
  const [losses, setLosses] = useState<AdaptationLoss[]>([]);
  const protectedStructure = useMemo(() => {
    if(!note)return false;
    const adapted=bodyToProseMirror(note.body);
    return hasProtectedNoteContent(note.body.root)||adapted.losses.length>0||!isEditableNoteTree(adapted.value);
  }, [note]);
  const protectedBody=readOnly||protectedStructure;
  const extensions=useMemo(()=>createNoteExtensions(()=>setNotice('请在自由画布的笔记视图中点击来源引用，原正文保持。'),files=>imageImporter.current?.(files)??false),[]);

  const markDirty = useCallback(
    (value: boolean) => {
      if (dirtyRef.current === value) return;
      dirtyRef.current = value;
      setDirty(value);
      onDirtyChange?.(value);
    },
    [onDirtyChange],
  );

  const setComposingState = useCallback((value: boolean) => {
    composingRef.current = value;
    setComposing(value);
  }, []);

  const editor = useEditor({
    extensions,
    content: toEditorDoc(note?.body),
    editorProps: {
      attributes: {
        class: "note-surface",
        "aria-label": "笔记正文",
        spellcheck: "false",
      },
    },
    onUpdate: () => {
      markDirty(true);
    },
  });

  useEffect(() => { editor?.setEditable(!protectedBody, false); }, [editor, protectedBody]);


  /* One-time baseline marker so the first sync does not look like a note switch. */
  useEffect(() => {
    if (!editor) return;
    loadedNoteIdRef.current = note?.id ?? null;
    syncedRootRef.current = rootKey(note?.body);
    onReady?.(editor);
    // deliberately runs once per editor instance; later syncs use the effect below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  /* External -> editor sync. Never destructive while the user owns the text. */
  useEffect(() => {
    if (!editor) return;
    const incomingId = note?.id ?? null;
    const incomingKey = rootKey(note?.body);

    if (loadedNoteIdRef.current !== incomingId) {
      editor.commands.setContent(toEditorDoc(note?.body) as never, { emitUpdate: false });
      loadedNoteIdRef.current = incomingId;
      syncedRootRef.current = incomingKey;
      markDirty(false);
      setLosses([]);
      setNotice("");
      setStatus("idle");
      return;
    }
    if (composingRef.current) return; // never truncate an IME composition
    if (dirtyRef.current) return; // never discard unsaved user input
    if (incomingKey === syncedRootRef.current) return; // nothing actually changed
    editor.commands.setContent(toEditorDoc(note?.body) as never, { emitUpdate: false });
    syncedRootRef.current = incomingKey;
  }, [editor, note, note?.id, note?.body, markDirty]);

  const handleSave = useCallback(async () => {
    if (!editor || !note) return;
    if(imagePending){setNotice('图片正在处理，请完成或取消插入后再保存。');return;}
    if (protectedBody) {
      setNotice(readOnly?'当前项目规范正文只读，已有内容与本地稿保持，未提交。':'此正文含当前编辑器无法无损编辑的内容，暂不允许保存，原始正文已保留。');
      return;
    }
    if (composingRef.current) {
      setNotice("输入法组词进行中，已暂缓保存以避免截断当前输入。");
      return;
    }
    const converted = proseMirrorToBody(
      editor.getJSON() as unknown as ProseMirrorNode,
      (note.body?.ast_revision ?? 0) + 1,
    );
    setLosses(converted.losses);
    if (converted.losses.length) {
      setNotice('当前格式无法无损保存，本地输入已保留，请先处理下方提示。');
      return;
    }
    const submittedRoot = JSON.stringify(editor.getJSON());
    setStatus("saving");
    let result: SaveNoteResult;
    try {
      result = await onSave(converted.value, note.revision);
    } catch (error) {
      setStatus("idle");
      markDirty(true);
      setNotice(
        `保存失败，本地输入已保留：${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    setStatus("idle");
    if (result?.status === "saved") {
      if (JSON.stringify(editor.getJSON()) !== submittedRoot) {
        markDirty(true);
        setNotice('上一版本已保存，保存期间的新输入仍保留，请再次保存。');
        return;
      }
      markDirty(false);
      syncedRootRef.current = rootKey(result.note?.body ?? converted.value);
      if (result.note?.body) {
        const sync = bodyToProseMirror(result.note.body);
        setLosses((prev) => (sync.losses.length ? sync.losses : prev));
      }
      setNotice(
        converted.losses.length
          ? `已保存；有 ${converted.losses.length} 项格式无法按 PB-005 存储，已在下方列出。`
          : "已保存。",
      );
      return;
    }
    /* conflict and error both keep the user's text in the editor */
    markDirty(true);
    setNotice(
      result?.status === "conflict"
        ? `修订冲突：服务器上已有更新（${result.message ?? "revision 不匹配"}）。本地输入已保留，未覆盖任何一方。`
        : `保存失败，本地输入已保留：${result?.message ?? "未知错误"}`,
    );
  }, [editor, note, onSave, markDirty, protectedBody,imagePending,readOnly]);

  const run = useCallback(
    (kind: "bold" | "italic" | "h2" | "bulletList" | "blockquote") => {
      if (!editor || protectedBody || composingRef.current || imagePending || status==='saving') return;
      const chain = editor.chain().focus();
      if (kind === "bold") chain.toggleBold().run();
      else if (kind === "italic") chain.toggleItalic().run();
      else if (kind === "h2") chain.toggleHeading({ level: 2 }).run();
      else if (kind === "bulletList") chain.toggleBulletList().run();
      else chain.toggleBlockquote().run();
    },
    [editor,protectedBody,imagePending,status],
  );

  if (!note) {
    return (
      <div className="note-editor is-empty" data-testid="note-editor" data-composing="false">
        <div className="note-empty" role="status" data-testid="note-editor-empty">
          <h2>尚未选择笔记</h2>
          <p>独立笔记可在左侧「独立笔记」中新建；本题不自动生成任何正文。</p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="note-editor"
      data-testid="note-editor"
      data-dirty={dirty ? "true" : "false"}
      data-composing={composing ? "true" : "false"}
      data-losses={losses.length}
      data-readonly={protectedBody ? "true" : "false"}
      onCompositionStart={() => setComposingState(true)}
      onCompositionEnd={() => {
        setComposingState(false);
        if (!editor) return;
        const current = proseMirrorToBody(editor.getJSON() as unknown as ProseMirrorNode, 1).value;
        if (rootKey(current) !== syncedRootRef.current) markDirty(true);
      }}
    >
      <header className="note-head">
        <div>
          <h2 data-testid="note-editor-title">{note.title}</h2>
          <p className="note-meta">
            修订 {note.revision} · AST r{note.body?.ast_revision ?? "?"} ·{" "}
            {note.note_scope === "standalone" ? "独立笔记" : note.note_scope}
          </p>
        </div>
        <button
          type="button"
          className="primary"
          onClick={handleSave}
          disabled={status === "saving" || imagePending || protectedBody}
          aria-busy={status === "saving"}
          data-testid="note-editor-save"
        >
          {status === "saving" ? "正在保存…" : dirty ? "保存（有未保存编辑）" : "保存"}
        </button>
      </header>

      <div className="note-toolbar" role="toolbar" aria-label="笔记格式">
        <button type="button" disabled={protectedBody} onClick={() => run("bold")} aria-label="加粗">
          B
        </button>
        <button type="button" disabled={protectedBody} onClick={() => run("italic")} aria-label="斜体">
          I
        </button>
        <button type="button" disabled={protectedBody} onClick={() => run("h2")} aria-label="二级标题">
          H2
        </button>
        <button type="button" disabled={protectedBody} onClick={() => run("bulletList")} aria-label="项目符号列表">
          •
        </button>
        <button type="button" disabled={protectedBody} onClick={() => run("blockquote")} aria-label="引用">
          ❝
        </button>
      </div>

      <FormulaControls editor={editor} composing={composing} disabled={status==='saving'||protectedBody||imagePending} onNotice={setNotice}><NoteImageControls editor={editor} composing={composing} disabled={status==='saving'||protectedBody} api={window.paperbusWorkspace} onNotice={setNotice} onPending={value=>{setImagePending(value);onDirtyChange?.(value||dirtyRef.current);}} onImporter={value=>{imageImporter.current=value;}}/></FormulaControls>
      <div className="note-body" data-testid="note-editor-host">
        <EditorContent editor={editor} />
      </div>

      <p className="note-status" role="status" data-testid="note-editor-status">
        {notice || (readOnly ? '当前项目规范正文只读，已有内容和本地编辑保持。' : protectedBody ? '此正文含当前编辑器无法无损编辑的内容，只读保护中，原始正文已保留。' : dirty ? "当前有未保存编辑。" : "已与本地工作区同步。")}
      </p>
      {losses.length > 0 && (
        <ul className="note-losses" data-testid="note-editor-losses">
          {losses.map((loss, i) => (
            <li key={`${loss.code}-${i}`}>
              <code>{loss.code}</code> {loss.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default NoteEditor;

/** Kept for callers that need the empty body shape without importing the domain module. */
export const emptyNoteBody = createEmptyBody;

export type { Editor };

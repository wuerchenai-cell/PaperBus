/**
 * PAR-B — Analysis editor for the skim / deep reading modes.
 *
 * It reuses NoteEditor on purpose: there is exactly one body authority per note
 * and exactly one editable surface per analysis. `body` is never accumulated in
 * a second place, and the produced payload is always `paperbus_ast_v1`.
 *
 * When no analysis note exists yet, this renders an honest empty state instead
 * of an editor, because an empty editor would imply a document was created.
 */
import type { NoteRecord, SaveNoteResult } from "../../shared/workspace-api";
import type { VersionedBody } from "../../shared/domain";
import { NoteEditor } from "../notes/NoteEditor";

export interface AnalysisEditorProps {
  /** Which analysis slot this editor belongs to. */
  mode: "skim" | "deep";
  /** Controlled source of truth. `null` means "no analysis added yet". */
  note: NoteRecord | null;
  onSave: (body: VersionedBody, expectedRevision: number) => Promise<SaveNoteResult>;
  onDirtyChange?: (dirty: boolean) => void;
}

const LABEL: Record<AnalysisEditorProps["mode"], string> = {
  skim: "粗读分析",
  deep: "精读分析",
};

export function AnalysisEditor({ mode, note, onSave, onDirtyChange }: AnalysisEditorProps) {
  return (
    <div className="analysis-editor" data-testid="analysis-editor" data-mode={mode}>
      <header className="analysis-head">
        <h3>{LABEL[mode]}</h3>
        <p>落盘格式 paperbus_ast_v1（PB-005 权威）</p>
      </header>
      <div className="analysis-body">
        {note ? (
          <NoteEditor note={note} onSave={onSave} onDirtyChange={onDirtyChange} />
        ) : (
          <div className="analysis-empty" role="status" data-testid="analysis-editor-empty">
            {LABEL[mode]}尚未添加。PaperBus 不会伪造生成结果或提供假按钮；请先创建该模式的笔记。
          </div>
        )}
      </div>
    </div>
  );
}

export default AnalysisEditor;

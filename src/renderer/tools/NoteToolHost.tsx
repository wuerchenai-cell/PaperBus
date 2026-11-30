/**
 * NoteToolHost —— 把 NoteSessionRegistry 包成 `renderTool` 可直接用的渲染函数。
 *
 * 用法（挂进现有 WorkbenchCanvas，不新建工作台）：
 *
 *   const registry = new NoteSessionRegistry({ service: workspaceService });
 *   const renderNote = makeRenderNoteTool({
 *     registry,
 *     authorityOf: (view) => noteAuthorityFor(view.resource_refs[0].entity_id),
 *     onLocalState: (view, patch) =>
 *       onCommand({
 *         type: "UpdateViewState",
 *         view_id: view.view_id,
 *         local_state: { ...mergeUnknown(view.local_state), ...patch },
 *       }),
 *   });
 *   // <WorkbenchCanvas renderTool={(view) =>
 *   //    view.tool_type === "note" ? renderNote(view) : otherRenderers[view.tool_type](view) : null} />
 *
 * 该组件不持有正文权威、不写存储；只做 view → session → NoteTool 的接线。
 */
import type { ReactNode } from "react";
import type { ToolViewInstance, VersionedBody } from "../../shared/workspace";
import type { Selection } from "../notes/NoteViewSession";
import type { NoteAuthority } from "../notes/NoteViewSession";
import type { NoteSessionRegistry } from "../notes/NoteSessionRegistry";
import { NoteTool } from "./NoteTool";

export interface ConflictCopy {
  noteId: string;
  viewId: string;
  baseRevision: number;
  body: VersionedBody;
  title: string;
}

export interface RenderNoteToolOptions {
  registry: NoteSessionRegistry;
  /** 由 view 解析出该笔记的权威快照（父级从 WorkspaceSnapshot 取）。 */
  authorityOf: (view: ToolViewInstance) => NoteAuthority;
  /** 局部状态回写：调用方负责合并 local_state 的未知字段。 */
  onLocalState?: (view: ToolViewInstance, patch: { selection?: Selection | null; scrollTop?: number }) => void;
  /** 冲突副本出口：调用方走现有新建笔记命令，组件不生成 entity。 */
  onExportConflictCopy?: (view: ToolViewInstance, copy: ConflictCopy) => void;
  readOnly?: boolean;
}

export function makeRenderNoteTool(options: RenderNoteToolOptions) {
  return function renderNoteTool(view: ToolViewInstance): ReactNode {
    const authority = options.authorityOf(view);
    const session = options.registry.sessionFor(view.view_id, authority);
    return (
      <NoteTool
        key={view.view_id}
        view={view}
        note={authority}
        session={session}
        readOnly={options.readOnly}
        onLocalState={(patch) => options.onLocalState?.(view, patch)}
        onExportConflictCopy={(copy) => options.onExportConflictCopy?.(view, copy)}
      />
    );
  };
}

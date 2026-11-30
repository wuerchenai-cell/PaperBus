/**
 * UI-03 工作台空态。
 *
 * 只描述已经存在的动作（系统原生文件对话框导入、新建空白笔记）。
 * 拖拽导入、文本层检测、元数据提取等未实现能力一律标为规划中且不提供可点击入口，
 * 空态不得出现虚构文献、统计数字或"AI 分析"字样。
 */
import { Button } from '../ui';

export interface NewProjectEmptyProps {
  busy: boolean;
  onImportPdf: () => void;
}

export function NewProjectEmpty({ busy, onImportPdf }: NewProjectEmptyProps) {
  return (
    <div className="ws-empty" data-testid="empty-new-project">
      <div className="ws-empty-card">
        <span className="ws-empty-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 3h8l4 4v14H6z" />
            <path d="M14 3v4h4" />
            <path d="M9 12h6M9 16h4" />
          </svg>
        </span>
        <h2 className="ws-empty-title">导入第一篇 PDF 文献</h2>
        <p className="ws-empty-body">
          从本机选择 PDF 文件；导入后可在原文、粗读、精读与画布四种模式之间切换，并在右侧记笔记。
        </p>
        <p className="ws-empty-note">
          拖拽导入尚未实现（规划中）。文件复制到本机受限目录，原文件不会被改动。
        </p>
        <Button variant="primary" loading={busy} onClick={onImportPdf}>
          {busy ? '正在导入…' : '导入本地 PDF'}
        </Button>
      </div>
    </div>
  );
}

export interface NewNoteEmptyProps {
  busy: boolean;
  onNewNote: () => void;
}

export function NewNoteEmpty({ busy, onNewNote }: NewNoteEmptyProps) {
  return (
    <div className="ws-empty" data-testid="empty-new-note">
      <div className="ws-empty-card">
        <span className="ws-empty-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 4h14v16H5z" />
            <path d="M9 9h6M9 13h6M9 17h3" />
          </svg>
        </span>
        <h2 className="ws-empty-title">开始创建独立笔记</h2>
        <p className="ws-empty-body">
          独立笔记不绑定文献，可跨文献自由书写；切换到网页或其它阅读模式时正文保持驻留。
        </p>
        <p className="ws-empty-note">笔记保存在本机受限目录，保存需要点击保存按钮，没有自动保存计时器。</p>
        <Button variant="secondary" loading={busy} onClick={onNewNote}>
          {busy ? '正在创建…' : '新建空白笔记'}
        </Button>
      </div>
    </div>
  );
}

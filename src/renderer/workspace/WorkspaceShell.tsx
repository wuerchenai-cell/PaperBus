/**
 * UI-03 主工作台外壳（WorkspaceShell）。
 *
 * 边界：本组件只负责"工作台的形状"——紧凑导航、当前对象层级、文献列表入口、
 * 空态、面板页头、状态栏与双区布局的组合，不持有任何业务状态、不直接调用
 * window.paperbusWorkspace。导入 / 选择 / 新建 / 保存 / 布局比例等动作全部由
 * App.tsx 传入，沿用既有受限 API，不另造保存或 IPC 协议。
 *
 * 正文保护：文献库视图与双区视图同时挂载，只用 hidden 切换可见性，
 * 因此切换导航不会卸载或重建阅读正文、笔记编辑器与网页面板实例。
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { NoteRecord, PaperAsset } from '../../shared/workspace-api';
import { AppearanceControls, ReadingPreferences } from '../settings';
import { IconButton, Status, Tabs, type TabItem } from '../ui';
import { LayoutShell } from '../layout/LayoutShell';
import { PaperLibrary } from './PaperLibrary';
import {ProjectIdentity} from './ProjectIdentity';
import '../workspace.css';

export type WorkspaceView = 'library' | 'reading';
export type CompanionTab = 'notes' | 'browser';

export interface WorkspaceShellProps {
  papers: readonly PaperAsset[];
  notes: readonly NoteRecord[];
  activePaperId: string;
  activeNoteId: string;
  view: WorkspaceView;
  onViewChange: (view: WorkspaceView) => void;
  companionTab: CompanionTab;
  onCompanionTabChange: (tab: CompanionTab) => void;
  busy: boolean;
  /** 新建笔记的进行中状态：只用于禁用入口，不改变保存链路 */
  noteBusy: boolean;
  dirty: boolean;
  recovered: boolean;
  message: string;
  /** null 表示布局比例尚未从本机读回 */
  ratio: number | null;
  onRatioChange: (ratio: number) => void;
  onImportPdf: () => void;
  onSelectPaper: (paperVersionId: string) => void;
  onSelectNote: (noteId: string) => void;
  /** 新建独立笔记：动作与脏态保护都在 App，本组件只提供始终可见的入口 */
  onNewNote: () => void;
  reading: ReactNode;
  notesPane: ReactNode;
  browserPane: ReactNode;
}

const SIDEBAR_LIST_LIMIT = 3;

export function WorkspaceShell({
  papers,
  notes,
  activePaperId,
  activeNoteId,
  view,
  onViewChange,
  companionTab,
  onCompanionTabChange,
  busy,
  noteBusy,
  dirty,
  recovered,
  message,
  ratio,
  onRatioChange,
  onImportPdf,
  onSelectPaper,
  onSelectNote,
  onNewNote,
  reading,
  notesPane,
  browserPane,
}: WorkspaceShellProps) {
  const [collapsed, setCollapsed] = useState(false);
  const headingId = useId();

  const paper = papers.find((item) => item.paperVersionId === activePaperId) ?? null;
  /* 文献另有"文献库"这一完整视图，侧栏可以做摘要；笔记没有第二个入口，
     侧栏就是唯一可达路径，因此必须完整呈现，不做任何数量截断。 */
  const listedPapers = papers.slice(0, SIDEBAR_LIST_LIMIT);
  const listedNotes = notes;

  /* 当前笔记可能排在一屏之外：切到它之后把它滚进视野，避免"选中了却看不见"。 */
  const activeNoteRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    activeNoteRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [activeNoteId]);

  const navItems: Array<{ id: WorkspaceView | CompanionTab; label: string; meta: string | null }> = [
    { id: 'library', label: '全部文献', meta: String(papers.length) },
    { id: 'notes', label: '独立笔记', meta: String(notes.length) },
    { id: 'browser', label: '学术网页', meta: null },
  ];
  const activeNav: string = view === 'library' ? 'library' : companionTab;

  function openCompanion(tab: CompanionTab) {
    if (view !== 'reading') onViewChange('reading');
    if (companionTab !== tab) onCompanionTabChange(tab);
  }

  const storage = recovered
    ? { tone: 'warning' as const, text: '已恢复上一完整提交' }
    : dirty
      ? { tone: 'warning' as const, text: '有未保存编辑' }
      : busy
        ? { tone: 'neutral' as const, text: '正在导入…' }
        : { tone: 'success' as const, text: '本地存储已就绪' };

  const companionTabs: TabItem[] = [
    { id: 'notes', label: '独立笔记', content: notesPane },
    { id: 'browser', label: '学术网页', content: browserPane },
  ];

  return (
    <div className="ws-shell" data-testid="workspace-shell">
      <aside className="ws-sidebar" data-collapsed={collapsed ? 'true' : 'false'} aria-label="工作区导航">
        <div className="ws-brand">
          <span className="ws-brand-mark" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M4 6h16M4 12h11M4 18h16" />
            </svg>
          </span>
          <span className="ws-brand-text">
            <strong>PaperBus</strong>
            <small>本地研究工作台</small>
          </span>
          <IconButton
            className="ws-collapse"
            variant="quiet"
            label={collapsed ? '展开导航' : '折叠导航'}
            onClick={() => setCollapsed((value) => !value)}
          >
            {collapsed ? '»' : '«'}
          </IconButton>
        </div>

        <div className="ws-space">
          <span className="ws-dot" aria-hidden="true" />
          <span className="ws-nav-label">默认空间 · 本地</span>
        </div>

        <nav className="ws-nav" aria-labelledby={headingId}>
          <h2 id={headingId} className="ws-nav-heading">
            导航目录
          </h2>
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className="ws-nav-item"
              aria-current={activeNav === item.id ? 'page' : undefined}
              title={item.label}
              onClick={() => {
                if (item.id === 'library') onViewChange('library');
                else openCompanion(item.id as CompanionTab);
              }}
            >
              <span className="ws-nav-label">{item.label}</span>
              {item.meta !== null && <span className="ws-nav-count">{item.meta}</span>}
            </button>
          ))}
        </nav>

        <div className="ws-sections">
          <section className="ws-section" aria-labelledby={`${headingId}-papers`}>
            <h2 id={`${headingId}-papers`} className="ws-section-heading">
              <span className="ws-nav-label">文献</span>
              {papers.length > 0 && <span className="ws-nav-count">{papers.length}</span>}
            </h2>
            {listedPapers.length === 0 ? (
              <p className="ws-section-empty">尚未导入文献。</p>
            ) : (
              <ul className="ws-item-list">
                {listedPapers.map((item) => {
                  const active = item.paperVersionId === activePaperId;
                  return (
                    <li key={item.paperVersionId}>
                      <button
                        type="button"
                        className="ws-item"
                        data-active={active ? 'true' : 'false'}
                        aria-current={active ? 'true' : undefined}
                        title={item.fileName}
                        onClick={() => onSelectPaper(item.paperVersionId)}
                      >
                        <span className="ws-item-mark" aria-hidden="true">
                          PDF
                        </span>
                        <span className="ws-item-body">
                          <span className="ws-item-title">{item.fileName}</span>
                          <span className="ws-item-meta">{item.pageCount} 页 · 本地 PDF</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {papers.length > SIDEBAR_LIST_LIMIT && (
              <button type="button" className="ws-section-more" onClick={() => onViewChange('library')}>
                在文献库中查看全部 {papers.length} 篇
              </button>
            )}
          </section>

          <section className="ws-section" aria-labelledby={`${headingId}-notes`}>
            <div className="ws-section-head">
              <h2 id={`${headingId}-notes`} className="ws-section-heading">
                <span className="ws-nav-label">笔记</span>
                {notes.length > 0 && <span className="ws-nav-count">{notes.length}</span>}
              </h2>
              {/* 新建入口在笔记区常驻：首篇之后、文献库/阅读切换后都仍可点。
                  脏态拦截与创建动作都在 App，避免把保存链路复制一份到这里。 */}
              <button
                type="button"
                className="ws-section-action"
                aria-label="新建独立笔记"
                title="新建独立笔记"
                disabled={noteBusy}
                onClick={onNewNote}
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </button>
            </div>
            {listedNotes.length === 0 ? (
              <p className="ws-section-empty">尚未创建笔记。</p>
            ) : (
              <ul
                className="ws-item-list ws-item-list--scroll"
                data-note-list=""
                aria-label={`全部笔记（共 ${notes.length} 份，可滚动）`}
                tabIndex={0}
              >
                {listedNotes.map((item) => {
                  const active = item.id === activeNoteId;
                  return (
                    <li
                      key={item.id}
                      data-note-item={item.id}
                      ref={active ? activeNoteRef : undefined}
                    >
                      <button
                        type="button"
                        className="ws-item"
                        data-active={active ? 'true' : 'false'}
                        aria-current={active ? 'true' : undefined}
                        title={item.title}
                        onClick={() => onSelectNote(item.id)}
                      >
                        <span className="ws-item-mark ws-item-mark--note" aria-hidden="true">
                          N
                        </span>
                        <span className="ws-item-body">
                          <span className="ws-item-title">{item.title}</span>
                          <span className="ws-item-meta">
                            {item.note_scope === 'standalone' ? '独立笔记' : `笔记 · ${item.note_scope}`}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        <details className="ws-reading-prefs">
          <summary className="ws-nav-label">阅读设置</summary>
          <ReadingPreferences />
        </details>

        <footer className="ws-sidebar-footer">
          <span className="ws-nav-label">文献与笔记保存在本机受限目录</span>
        </footer>
      </aside>

      <div className="ws-main">
        <header className="ws-topbar">
          <nav className="ws-crumbs" aria-label="当前位置">
            <ol>
              <li>
                <button type="button" className="ws-crumb-link" onClick={() => onViewChange('library')}>
                  <ProjectIdentity/>
                </button>
              </li>
              <li aria-hidden="true" className="ws-crumb-sep">
                /
              </li>
              <li>
                <span className="ws-crumb-current" aria-current="page">
                  {view === 'library' ? '文献库' : paper?.fileName || '阅读工作台'}
                </span>
              </li>
            </ol>
          </nav>
          <div className="ws-topbar-actions">
            <Status tone={storage.tone}>{storage.text}</Status>
            <AppearanceControls />
          </div>
        </header>

        <div className="ws-body">
          <div className="ws-view" hidden={view !== 'library'}>
            <PaperLibrary
              papers={papers}
              activePaperId={activePaperId}
              busy={busy}
              onOpenPaper={(paperVersionId) => {
                onSelectPaper(paperVersionId);
                onViewChange('reading');
              }}
              onImportPdf={onImportPdf}
            />
          </div>

          <div className="ws-view ws-view--dual" hidden={view !== 'reading'}>
            {ratio === null ? (
              <p className="ws-layout-pending" role="status">
                正在恢复本机保存的布局比例…
              </p>
            ) : (
              <LayoutShell
                left={
                  <div className="ws-pane">
                    <div className="ws-pane-head">
                      <span className="ws-pane-title">文献阅读区</span>
                      {paper ? (
                        <span className="ws-pane-subject" title={paper.fileName}>
                          {paper.fileName}
                        </span>
                      ) : (
                        <span className="ws-pane-subject ws-muted">未选择文献</span>
                      )}
                    </div>
                    <div className="ws-pane-body">{reading}</div>
                  </div>
                }
                right={
                  <div className="ws-pane ws-pane--companion">
                    <Tabs
                      className="ws-tabs"
                      items={companionTabs}
                      value={companionTab}
                      onChange={(id) => onCompanionTabChange(id as CompanionTab)}
                      label="伴读区"
                    />
                  </div>
                }
                initialRatio={ratio}
                onRatioChange={onRatioChange}
              />
            )}
          </div>
        </div>

        <footer className="ws-statusbar">
          <span className="ws-status-message" role="status" aria-live="polite" title={message}>
            {message}
          </span>
          <span className="ws-status-meta">
            文献 {papers.length} · 笔记 {notes.length} · 本地受限目录
          </span>
        </footer>
      </div>
    </div>
  );
}

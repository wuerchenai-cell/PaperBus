/**
 * UI-03 文献列表（文献库视图）。
 *
 * 数据来源只有 WorkspaceSnapshot.papers 的真实字段：fileName、pageCount、
 * paperVersionId。PaperAsset 没有作者、年份、期刊、标签等字段，因此列表
 * 不显示这些列；搜索与高级过滤在本版本无实现，控件置灰并显式标注规划中，
 * 不作为可点击的假功能。
 */
import type { PaperAsset } from '../../shared/workspace-api';
import { Button, Status } from '../ui';
import { NewProjectEmpty } from './EmptyState';

export interface PaperLibraryProps {
  papers: readonly PaperAsset[];
  activePaperId: string;
  busy: boolean;
  onOpenPaper: (paperVersionId: string) => void;
  onImportPdf: () => void;
}

export function PaperLibrary({ papers, activePaperId, busy, onOpenPaper, onImportPdf }: PaperLibraryProps) {
  return (
    <section className="ws-library" aria-labelledby="ws-library-title" data-testid="paper-library">
      <header className="ws-library-head">
        <div className="ws-library-heading">
          <h2 id="ws-library-title">全部文献</h2>
          <p>
            本地导入的 PDF 共 {papers.length} 篇。当前版本只提供原生 PDF 绘制、分页与缩放，
            作者/年份提取与全文检索仍属规划。
          </p>
        </div>
        <div className="ws-library-actions">
          <div className="ws-planned-field">
            <input
              type="search"
              className="ws-search"
              disabled
              aria-disabled="true"
              aria-label="搜索与高级过滤（规划中，本版本不可用）"
              placeholder="搜索与高级过滤（规划中）"
            />
            <span className="ws-planned-tag">规划中</span>
          </div>
          <Button variant="secondary" loading={busy} onClick={onImportPdf}>
            {busy ? '正在导入…' : '导入 PDF'}
          </Button>
        </div>
      </header>

      {papers.length === 0 ? (
        <NewProjectEmpty busy={busy} onImportPdf={onImportPdf} />
      ) : (
        <div className="ws-table-wrap">
          <table className="ws-table">
            <caption className="ws-sr-only">本地文献列表，共 {papers.length} 篇</caption>
            <thead>
              <tr>
                <th scope="col">文献题名与文件名</th>
                <th scope="col" className="ws-col-pages">页数</th>
                <th scope="col" className="ws-col-state">状态</th>
                <th scope="col" className="ws-col-action">操作</th>
              </tr>
            </thead>
            <tbody>
              {papers.map((paper) => {
                const active = paper.paperVersionId === activePaperId;
                return (
                  <tr key={paper.paperVersionId} data-active={active ? 'true' : 'false'}>
                    <th scope="row" className="ws-cell-title">
                      <span className="ws-title-text" title={paper.fileName}>
                        {paper.fileName}
                      </span>
                      <span className="ws-title-meta">本地 PDF · 未提取作者与年份</span>
                    </th>
                    <td className="ws-col-pages">{paper.pageCount} 页</td>
                    <td className="ws-col-state">
                      <Status tone="success">已就绪</Status>
                    </td>
                    <td className="ws-col-action">
                      <Button
                        variant={active ? 'secondary' : 'primary'}
                        aria-label={`${active ? '继续阅读' : '进入阅读'}：${paper.fileName}`}
                        onClick={() => onOpenPaper(paper.paperVersionId)}
                      >
                        {active ? '继续阅读' : '进入阅读'}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

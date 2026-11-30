import React, { useState, useEffect, useRef, useCallback } from "react";
import * as pdfjsLib from "pdfjs-dist";
import type { PaperAsset, ReaderView } from "../../shared/workspace-api";
import "./pdf-reader.css";

// 配置本地 Worker，避免远端网络请求或跨域问题
if (typeof window !== "undefined" && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
  try {
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/build/pdf.worker.min.mjs",
      import.meta.url
    ).toString();
  } catch {
    // 降级为默认/内联
  }
}

export interface PdfReaderProps {
  asset: PaperAsset | null;
  view: ReaderView;
  onViewChange: (view: ReaderView) => void;
}

/**
 * PdfReader
 * 基于 PDF.js 本地 Worker 的真实 PDF 阅读器组件：
 * 1. 真实渲染一页内容至 HTML5 Canvas
 * 2. 真实页数、缩放比例控制与边界夹取
 * 3. 错误状态（读取失败、格式损坏、解密失败）清晰反馈
 * 4. 彻底的异步取消与资源释放，杜绝组件卸载后状态泄露
 */
export const PdfReader: React.FC<PdfReaderProps> = ({
  asset,
  view,
  onViewChange,
}) => {
  const [doc, setDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const renderTaskRef = useRef<any>(null);
  const isMountedRef = useRef<boolean>(true);

  // 1. 文档生命周期加载
  useEffect(() => {
    isMountedRef.current = true;
    if (!asset?.assetId) {
      setDoc(null);
      setNumPages(0);
      setError(null);
      setLoading(false);
      return;
    }

    let isCurrent = true;
    setLoading(true);
    setError(null);

    async function loadPdf() {
      try {
        if (!window.paperbusWorkspace?.readAsset) {
          throw new Error("工作区未就绪或缺少 readAsset 接口");
        }
        const data = await window.paperbusWorkspace.readAsset(asset!.assetId);
        if (!isCurrent) return;

        const loadingTask = pdfjsLib.getDocument({
          data,
          isEvalSupported: false,
        });

        const loadedDoc = await loadingTask.promise;
        if (!isCurrent) {
          loadedDoc.destroy();
          return;
        }

        setDoc(loadedDoc);
        setNumPages(loadedDoc.numPages);
        setLoading(false);
      } catch (err: any) {
        if (!isCurrent) return;
        setDoc(null);
        setNumPages(0);
        setLoading(false);
        setError("无法解析 PDF 文献: " + (err?.message || String(err)));
      }
    }

    loadPdf();

    return () => {
      isCurrent = false;
      isMountedRef.current = false;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        renderTaskRef.current = null;
      }
    };
  }, [asset?.assetId]);

  // 2. 渲染指定页面到 Canvas
  const renderPage = useCallback(async () => {
    if (!doc || !canvasRef.current) return;

    if (renderTaskRef.current) {
      try {
        renderTaskRef.current.cancel();
      } catch {
        // ignore
      }
      renderTaskRef.current = null;
    }

    const currentPageIndex = view.pageIndex ?? 0;
    const pageNumber = Math.max(1, Math.min(doc.numPages, currentPageIndex + 1));
    const currentZoom = view.zoom || 1.0;

    try {
      const page = await doc.getPage(pageNumber);
      if (!isMountedRef.current) return;

      const viewport = page.getViewport({ scale: currentZoom });
      const canvas = canvasRef.current;
      if (!canvas) return;

      const context = canvas.getContext("2d");
      if (!context) {
        // 在无真实 2D context 环境（如纯 jsdom）下安全退出
        return;
      }

      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);

      const renderContext = {
        canvasContext: context,
        viewport,
      };

      const task = page.render(renderContext);
      renderTaskRef.current = task;

      await task.promise;
      renderTaskRef.current = null;
    } catch (err: any) {
      if (err?.name === "RenderingCancelledException") {
        // 渲染取消属于预期正常切换，忽略
        return;
      }
      if (isMountedRef.current) {
        setError("页面渲染异常: " + (err?.message || String(err)));
      }
    }
  }, [doc, view.pageIndex, view.zoom]);

  useEffect(() => {
    renderPage();
  }, [renderPage]);

  // 3. 翻页与缩放控制
  const handlePrevPage = () => {
    if (view.pageIndex > 0) {
      onViewChange({
        pageIndex: view.pageIndex - 1,
        zoom: view.zoom || 1.0,
      });
    }
  };

  const handleNextPage = () => {
    const total = numPages || asset?.pageCount || 1;
    if (view.pageIndex < total - 1) {
      onViewChange({
        pageIndex: view.pageIndex + 1,
        zoom: view.zoom || 1.0,
      });
    }
  };

  const handleZoomIn = () => {
    const nextZoom = Math.min(3.0, Math.round(((view.zoom || 1.0) + 0.25) * 100) / 100);
    onViewChange({
      pageIndex: view.pageIndex,
      zoom: nextZoom,
    });
  };

  const handleZoomOut = () => {
    const nextZoom = Math.max(0.5, Math.round(((view.zoom || 1.0) - 0.25) * 100) / 100);
    onViewChange({
      pageIndex: view.pageIndex,
      zoom: nextZoom,
    });
  };

  const handleZoomReset = () => {
    onViewChange({
      pageIndex: view.pageIndex,
      zoom: 1.0,
    });
  };

  // 空状态处理
  if (!asset) {
    return (
      <div className="pdf-reader-empty" data-testid="pdf-reader-empty">
        <p>尚未选择文献，请从左侧列表选择或导入 PDF。</p>
      </div>
    );
  }

  const totalPages = numPages || asset.pageCount || 1;
  const currentPageDisplay = Math.min(totalPages, (view.pageIndex ?? 0) + 1);
  const zoomPercent = Math.round((view.zoom || 1.0) * 100);

  return (
    <div className="pdf-reader-root" data-testid="pdf-reader-root">
      <div className="pdf-reader-toolbar" role="toolbar" aria-label="PDF 阅读控制条">
        <div className="pdf-toolbar-group">
          <button
            type="button"
            className="pdf-toolbar-btn"
            onClick={handlePrevPage}
            disabled={view.pageIndex <= 0 || loading}
            aria-label="上一页"
          >
            &larr; 上一页
          </button>
          <span className="pdf-page-indicator" aria-live="polite">
            第 {currentPageDisplay} 页 / 共 {totalPages} 页
          </span>
          <button
            type="button"
            className="pdf-toolbar-btn"
            onClick={handleNextPage}
            disabled={view.pageIndex >= totalPages - 1 || loading}
            aria-label="下一页"
          >
            下一页 &rarr;
          </button>
        </div>

        <div className="pdf-toolbar-group">
          <button
            type="button"
            className="pdf-toolbar-btn"
            onClick={handleZoomOut}
            disabled={(view.zoom || 1.0) <= 0.5 || loading}
            aria-label="缩小"
          >
            -
          </button>
          <span className="pdf-zoom-indicator">{zoomPercent}%</span>
          <button
            type="button"
            className="pdf-toolbar-btn"
            onClick={handleZoomIn}
            disabled={(view.zoom || 1.0) >= 3.0 || loading}
            aria-label="放大"
          >
            +
          </button>
          <button
            type="button"
            className="pdf-toolbar-btn"
            onClick={handleZoomReset}
            disabled={loading}
            aria-label="重置缩放"
          >
            100%
          </button>
        </div>
      </div>

      {error && (
        <div className="pdf-status-banner" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="pdf-toolbar-btn"
            onClick={() => setError(null)}
          >
            关闭
          </button>
        </div>
      )}

      <div className="pdf-canvas-container" data-testid="pdf-canvas-container">
        {loading && (
          <div className="pdf-loading-spinner" role="status">
            正在载入 PDF 文档…
          </div>
        )}
        <canvas
          ref={canvasRef}
          className="pdf-page-canvas"
          data-testid="pdf-page-canvas"
        />
      </div>
    </div>
  );
};

import React, { useState, useEffect, useRef, useCallback } from "react";
import type { BrowserRequest, BrowserState } from "../../shared/workspace-api";
import "./browser.css";

export interface BrowserPanelProps {
  initialUrl?: string;
  onStateChange?: (state: BrowserState) => void;
}

const DEFAULT_HOME_URL = "about:blank";

/**
 * BrowserPanel
 * 渲染层内嵌网页控制面板（UI-04 企业级改版）：
 * 1. 采用 --pb-* 设计令牌，支持浅色/深色主题自适应
 * 2. 彻底解决父级内联回调变化导致的 close-open 恶性循环 (P1-1 修复)
 * 3. 具备异步终态监听（onBrowserState）及版本守卫，防止旧请求晚到覆盖新状态
 * 4. 40px 高度紧凑企业级导航栏，支持前进/后退/刷新及快捷输入
 * 5. 严格保留原生几何矩形 ResizeObserver 上报及组件卸载释放
 */
export const BrowserPanel: React.FC<BrowserPanelProps> = ({
  initialUrl = DEFAULT_HOME_URL,
  onStateChange,
}) => {
  const [urlInput, setUrlInput] = useState(initialUrl);
  const [state, setState] = useState<BrowserState>({
    visible: true,
    url: initialUrl,
    title: "",
    loading: false,
    error: null,
  });

  const slotRef = useRef<HTMLDivElement>(null);
  const isMountedRef = useRef(true);
  const stateEventVersion = useRef(0);
  const lastNativeUrl = useRef(initialUrl);
  const addressFocused = useRef(false);

  // 1. 使用 ref 保持最新的 onStateChange 回调引用，杜绝父组件内联函数引发的重渲染闭环
  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;

  const applyState = useCallback((res: BrowserState) => {
    if (!isMountedRef.current) return;
    setState(res);
    onStateChangeRef.current?.(res);
    if (res.url && res.url !== "about:blank" && res.url !== lastNativeUrl.current && !addressFocused.current) {
      setUrlInput(res.url);
    }
    lastNativeUrl.current = res.url;
  }, []);

  // 2. 订阅主进程异步事件推送（did-finish-load / did-fail-load）
  useEffect(() => {
    return window.paperbusWorkspace?.onBrowserState?.((next: BrowserState) => {
      ++stateEventVersion.current;
      applyState(next);
    });
  }, [applyState]);

  const invokeBrowser = useCallback(
    async (req: BrowserRequest): Promise<BrowserState | null> => {
      const version = stateEventVersion.current;
      try {
        if (typeof window !== "undefined" && window.paperbusWorkspace?.browser) {
          const res = await window.paperbusWorkspace.browser(req);
          // 版本守卫：若执行期间发生了更新的原生事件，则丢弃旧的 IPC 响应
          if (version === stateEventVersion.current) {
            applyState(res);
          }
          return res;
        }
      } catch (err) {
        if (isMountedRef.current && version === stateEventVersion.current) {
          const errMsg = err instanceof Error ? err.message : String(err);
          setState((prev) => ({ ...prev, error: errMsg, loading: false }));
        }
      }
      return null;
    },
    [applyState]
  );

  // 3. 初始化打开与卸载清理（依赖收窄，仅在 mount 时打开一次，unmount 时关闭）
  const initialUrlRef = useRef(initialUrl);
  useEffect(() => {
    isMountedRef.current = true;
    invokeBrowser({ action: "open", url: initialUrlRef.current });

    return () => {
      isMountedRef.current = false;
      // 卸载时关闭原生层并回收焦点
      invokeBrowser({ action: "close" });
    };
  }, [invokeBrowser]);

  // 4. 外部 initialUrl 实际变化时，作为显式导航处理，绝不销毁和重建原生视图
  useEffect(() => {
    if (initialUrl !== initialUrlRef.current) {
      initialUrlRef.current = initialUrl;
      setUrlInput(initialUrl);
      invokeBrowser({ action: "navigate", url: initialUrl });
    }
  }, [initialUrl, invokeBrowser]);

  // 5. ResizeObserver 监听并上报真实几何边界
  const reportBounds = useCallback(() => {
    if (!slotRef.current) return;
    const rect = slotRef.current.getBoundingClientRect();
    invokeBrowser({
      action: "bounds",
      bounds: {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
    });
  }, [invokeBrowser]);

  useEffect(() => {
    const el = slotRef.current;
    if (!el) return;

    reportBounds();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => {
        reportBounds();
      });
      ro.observe(el);
    }

    window.addEventListener("resize", reportBounds);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener("resize", reportBounds);
    };
  }, [reportBounds]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    let target = urlInput.trim();
    if (!target) return;
    if (!target.startsWith("http://") && !target.startsWith("https://") && target !== "about:blank") {
      target = "https://" + target;
      setUrlInput(target);
    }
    invokeBrowser({ action: "navigate", url: target });
  };

  const handleBack = () => invokeBrowser({ action: "back" });
  const handleForward = () => invokeBrowser({ action: "forward" });
  const handleReload = () => invokeBrowser({ action: "reload" });

  const handleSlotClick = () => {
    invokeBrowser({ action: "focus", nativeFocus: true });
  };

  return (
    <div className="browser-panel-root" data-testid="browser-panel">
      <div className="browser-toolbar" role="toolbar" aria-label="网页导航工具栏">
        <div className="browser-nav-group">
          <button
            type="button"
            className="browser-nav-btn"
            aria-label="后退"
            onClick={handleBack}
            title="后退"
          >
            &larr;
          </button>
          <button
            type="button"
            className="browser-nav-btn"
            aria-label="前进"
            onClick={handleForward}
            title="前进"
          >
            &rarr;
          </button>
          <button
            type="button"
            className="browser-nav-btn"
            aria-label="刷新"
            onClick={handleReload}
            title="刷新"
          >
            &#x21bb;
          </button>
        </div>

        <form className="browser-url-form" onSubmit={handleSubmit}>
          <input
            type="text"
            className="browser-url-input"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onFocus={() => {
              addressFocused.current = true;
            }}
            onBlur={() => {
              addressFocused.current = false;
            }}
            placeholder="输入网址（如 https://...）并回车"
            aria-label="网页地址"
          />
          <button type="submit" className="browser-go-btn" aria-label="前往">
            前往
          </button>
        </form>

        <div className="browser-status-group">
          {state.loading && (
            <span className="browser-status-badge loading" role="status">
              加载中…
            </span>
          )}
        </div>
      </div>

      {state.error && (
        <div className="browser-error-banner" role="alert" data-testid="browser-error-banner">
          <span className="browser-error-message">加载失败: {state.error}</span>
          <button
            type="button"
            className="browser-retry-btn"
            onClick={handleReload}
            aria-label="重试加载"
          >
            重试
          </button>
        </div>
      )}

      <div
        ref={slotRef}
        className="browser-viewport-slot"
        data-testid="browser-viewport-slot"
        onClick={handleSlotClick}
        tabIndex={0}
        role="region"
        aria-label="内嵌网页视图区域"
      >
        <span className="browser-slot-hint">原生 WebContentsView 视图呈现区域</span>
      </div>
    </div>
  );
};

export default BrowserPanel;

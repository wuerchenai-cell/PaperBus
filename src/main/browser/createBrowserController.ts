import { BrowserWindow, WebContentsView } from "electron";
import type { BrowserRequest, BrowserState } from "../../shared/workspace-api";

export interface BrowserController {
  execute(request: BrowserRequest): Promise<BrowserState>;
  dispose(): void;
}

/**
 * createBrowserController
 * 管理真实的 WebContentsView 原生内嵌网页，解决：
 * 1. 挂载异常安全捕获，不虚报已附加状态
 * 2. 双向焦点调度：nativeFocus=true 给原生视图，nativeFocus=false/overlay/close 时显式回收焦点给主窗口
 * 3. 几何遮挡防线：overlay 为 true 或非活动时自动隐藏，防止穿透模态框
 * 4. 彻底安全的实例销毁与解绑：close 与 dispose 均通过官方公开 API 彻底关闭底层 webContents 并清空引用
 * 5. 严格的协议过滤与几何防线：仅允许 http/https/about 协议，杜绝非特权提升；无效几何自动夹取
 */
export function createBrowserController(window: BrowserWindow, notify?: (state: BrowserState) => void): BrowserController {
  let view: WebContentsView | null = null;
  let attached = false;
  let isOverlay = false;
  let currentBounds = { x: 0, y: 0, width: 0, height: 0 };
  const cleanupListeners: Array<() => void> = [];
  let navigationGeneration = 0;

  const state: BrowserState = {
    visible: false,
    url: "about:blank",
    title: "",
    loading: false,
    error: null,
  };

  function publish() {
    try { notify?.({ ...state }); } catch { /* A listener cannot break native cleanup. */ }
  }

  function load(v: WebContentsView, url: string) {
    const generation = ++navigationGeneration;
    v.webContents.loadURL(url).catch((err: Error) => {
      if (generation !== navigationGeneration || view !== v || /ERR_ABORTED/.test(err.message)) return;
      state.loading = false;
      state.error = err.message;
      publish();
    });
  }

  function reclaimFocusToWindow() {
    try {
      if (window && !window.isDestroyed()) {
        window.webContents?.focus?.();
      }
    } catch {
      // 容错已销毁窗口
    }
  }

  function detachFromWindow() {
    if (!attached || !view) {
      attached = false;
      return;
    }
    try {
      if (window && !window.isDestroyed() && window.contentView?.removeChildView) {
        window.contentView.removeChildView(view);
      }
    } catch {
      // 容错
    } finally {
      attached = false;
    }
  }

  /**
   * 彻底销毁当前 WebContentsView 与底层 webContents 实例
   * 满足 2026-10-16 综合联调中 close 5秒后仍存在 webContents 的回归修复要求
   */
  function destroyCurrentView() {
    ++navigationGeneration;
    // 1. 清理事件监听
    for (const cleanup of cleanupListeners) {
      try {
        cleanup();
      } catch {
        // ignore
      }
    }
    cleanupListeners.length = 0;

    // 2. 从主窗口解绑
    detachFromWindow();

    // 3. 彻底关闭并释放底层 webContents
    if (view) {
      const targetView = view;
      view = null;
      try {
        const wc = targetView.webContents;
        if (wc && !wc.isDestroyed()) {
          wc.stop();
          // Electron 44 公开 API：关闭页面并立即销毁 WebContents
          if (typeof wc.close === "function") {
            wc.close({ waitForBeforeUnload: false } as any);
          }
        }
      } catch {
        // 容错
      }
    }

    attached = false;
    state.visible = false;
  }

  function ensureView(): WebContentsView | null {
    if (view && !view.webContents?.isDestroyed?.()) {
      return view;
    }

    try {
      // 创建安全的 WebContentsView
      view = new WebContentsView({
        webPreferences: {
          nodeIntegration: false,
          nodeIntegrationInWorker: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
          allowRunningInsecureContent: false,
        },
      });

      const wc = view.webContents;

      // 1. 禁止任意不受控弹窗
      wc.setWindowOpenHandler(() => ({ action: "deny" }));

      // 2. 状态监听
      const onStartLoading = () => {
        if (view?.webContents !== wc) return;
        state.loading = true;
        state.error = null;
        publish();
      };
      const onFinishLoad = () => {
        if (view?.webContents !== wc) return;
        state.loading = false;
        try {
          state.url = wc.getURL() || state.url;
          state.title = wc.getTitle() || state.title;
        } catch {
          // ignore
        }
        publish();
      };
      const onFailLoad = (
        _event: unknown,
        errorCode: number,
        errorDescription: string,
        validatedURL: string,
        isMainFrame?: boolean
      ) => {
        if (view?.webContents === wc && isMainFrame !== false && errorCode !== -3 &&
            (!validatedURL || validatedURL === state.url || validatedURL === wc.getURL())) {
          state.loading = false;
          state.error = `${errorDescription} (${errorCode})`;
          if (validatedURL) state.url = validatedURL;
          publish();
        }
      };
      const onTitleUpdated = (_event: unknown, title: string) => {
        if (view?.webContents !== wc) return;
        state.title = title;
        publish();
      };

      wc.on("did-start-loading", onStartLoading);
      wc.on("did-finish-load", onFinishLoad);
      wc.on("did-fail-load", onFailLoad as any);
      wc.on("page-title-updated", onTitleUpdated as any);

      cleanupListeners.push(() => {
        try {
          wc.removeListener("did-start-loading", onStartLoading);
          wc.removeListener("did-finish-load", onFinishLoad);
          wc.removeListener("did-fail-load", onFailLoad as any);
          wc.removeListener("page-title-updated", onTitleUpdated as any);
        } catch {
          // ignore
        }
      });

      return view;
    } catch (err) {
      state.error = "无法初始化网页视图: " + (err instanceof Error ? err.message : String(err));
      view = null;
      return null;
    }
  }

  function attachToWindow(v: WebContentsView) {
    if (attached) return true;
    try {
      if (window && !window.isDestroyed() && window.contentView?.addChildView) {
        window.contentView.addChildView(v);
        attached = true;
        return true;
      }
      attached = false;
      return false;
    } catch (err) {
      // 真实异常捕获，绝不谎报已附加
      attached = false;
      state.error = "挂载网页视图失败: " + (err instanceof Error ? err.message : String(err));
      return false;
    }
  }

  function applyBounds() {
    if (!view || !attached) return;
    try {
      if (isOverlay || !state.visible) {
        // 模态遮挡或不可见防线：隐藏视图，防止穿透
        if (typeof (view as any).setVisible === "function") {
          (view as any).setVisible(false);
        } else {
          view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
        }
        return;
      }

      if (typeof (view as any).setVisible === "function") {
        (view as any).setVisible(true);
      }

      // 计算安全几何范围，防止负数或超出范围
      const safeWidth = Math.max(0, Math.round(Number(currentBounds.width) || 0));
      const safeHeight = Math.max(0, Math.round(Number(currentBounds.height) || 0));
      const safeX = Math.max(0, Math.round(Number(currentBounds.x) || 0));
      const safeY = Math.max(0, Math.round(Number(currentBounds.y) || 0));

      view.setBounds({
        x: safeX,
        y: safeY,
        width: safeWidth,
        height: safeHeight,
      });
    } catch {
      // ignore
    }
  }

  return {
    async execute(request: BrowserRequest): Promise<BrowserState> {
      switch (request.action) {
        case "open": {
          const v = ensureView();
          if (!v) {
            state.visible = false;
            return { ...state };
          }
          const ok = attachToWindow(v);
          state.visible = ok;
          const targetUrl = request.url?.trim() || "about:blank";
          if (targetUrl && targetUrl !== "about:blank") {
            try {
              const parsed = new URL(targetUrl);
              if (["http:", "https:"].includes(parsed.protocol)) {
                state.url = targetUrl;
                load(v, targetUrl);
              } else {
                state.error = `不支持的协议: ${parsed.protocol}`;
              }
            } catch {
              state.error = "无效的 URL 格式";
            }
          } else {
            state.url = "about:blank";
          }
          applyBounds();
          publish();
          return { ...state };
        }

        case "navigate": {
          const v = ensureView();
          if (!v) return { ...state };
          const targetUrl = request.url?.trim();
          if (!targetUrl) {
            state.error = "缺少导航目标 URL";
            return { ...state };
          }
          try {
            const parsed = new URL(targetUrl);
            if (!["http:", "https:", "about:"].includes(parsed.protocol)) {
              state.error = `安全拦截：拒绝导航至 ${parsed.protocol}`;
              return { ...state };
            }
            state.url = targetUrl;
            state.error = null;
            load(v, targetUrl);
          } catch {
            state.error = "无效的 URL 格式";
          }
          publish();
          return { ...state };
        }

        case "back": {
          ++navigationGeneration;
          if (view && !view.webContents.isDestroyed() && view.webContents.canGoBack()) {
            view.webContents.goBack();
          }
          return { ...state };
        }

        case "forward": {
          ++navigationGeneration;
          if (view && !view.webContents.isDestroyed() && view.webContents.canGoForward()) {
            view.webContents.goForward();
          }
          return { ...state };
        }

        case "reload": {
          ++navigationGeneration;
          if (view && !view.webContents.isDestroyed()) {
            view.webContents.reload();
          }
          return { ...state };
        }

        case "close": {
          // 彻底销毁释放底层 webContents，并置空引用
          destroyCurrentView();
          state.visible = false;
          state.loading = false;
          state.url = "about:blank";
          state.error = null;
          reclaimFocusToWindow();
          publish();
          return { ...state };
        }

        case "bounds": {
          if (request.bounds) {
            currentBounds = { ...request.bounds };
            applyBounds();
          }
          return { ...state };
        }

        case "overlay": {
          isOverlay = !!request.overlay;
          applyBounds();
          if (isOverlay) {
            // 当浮层激活时，主动回收焦点回主界面，避免原生焦点卡死
            reclaimFocusToWindow();
          }
          return { ...state };
        }

        case "focus": {
          if (request.nativeFocus === true) {
            if (!isOverlay && view && !view.webContents.isDestroyed()) {
              view.webContents.focus();
            }
          } else {
            // 显式回收焦点给主窗口渲染层
            reclaimFocusToWindow();
          }
          return { ...state };
        }

        default:
          return { ...state };
      }
    },

    dispose() {
      destroyCurrentView();
      reclaimFocusToWindow();
    },
  };
}

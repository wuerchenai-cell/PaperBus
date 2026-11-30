import { WebContentsView, type WebContents } from 'electron';
import { BrowserProfileRegistry, type BrowserProfile } from './BrowserProfiles';

export interface CreateTabOptions {
  url?: string;
  profileId?: string;
  title?: string;
}

export interface BrowserTabState {
  id: string;
  url: string;
  title: string;
  profileId: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  zoomFactor: number;
  errorState: {
    hasError: boolean;
    errorCode?: number;
    errorDescription?: string;
    failedUrl?: string;
  } | null;
  createdAt: string;
}

export interface BrowserBookmark {
  id: string;
  title: string;
  url: string;
  category?: string;
  createdAt: string;
}

export class BrowserTab {
  public readonly id: string;
  public readonly profile: BrowserProfile;
  public readonly view: WebContentsView;
  public readonly createdAt: string;

  public title: string = '新标签页';
  public currentUrl: string = 'about:blank';
  public isLoading: boolean = false;
  public canGoBack: boolean = false;
  public canGoForward: boolean = false;
  public zoomFactor: number = 1.0;
  public errorState: BrowserTabState['errorState'] = null;
  public isDestroyed: boolean = false;

  private cleanupListeners: Array<() => void> = [];

  constructor(id: string, profile: BrowserProfile, initialUrl: string = 'about:blank') {
    this.id = id;
    this.profile = profile;
    this.currentUrl = initialUrl;
    this.createdAt = new Date().toISOString();

    const sess = profile.getSession();

    // 严密的安全首选项配置，杜绝任何 Node 或特权 IPC 穿透
    this.view = new WebContentsView({
      webPreferences: {
        session: sess,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });

    this.bindEvents();
  }

  private bindEvents(): void {
    const wc = this.view.webContents;

    // 1. 严格控制新窗口/新弹窗 (A31: 控制新窗口与弹窗)
    wc.setWindowOpenHandler(details => {
      // 检查协议安全性
      try {
        const parsed = new URL(details.url);
        if (['http:', 'https:'].includes(parsed.protocol)) {
          // 允许在宿主管理受控逻辑内调度，但不直接产生外部不受控窗口
          return { action: 'deny' };
        }
      } catch {
        // 格式非法
      }
      return { action: 'deny' };
    });

    // 2. 页面导航安全守卫 (拒绝危险协议注入)
    const onWillNavigate = (event: Electron.Event, url: string) => {
      try {
        const parsed = new URL(url);
        if (!this.profile.allowedSchemes.includes(parsed.protocol)) {
          event.preventDefault();
          this.setError(-10, `不允许访问非安全协议: ${parsed.protocol}`, url);
        }
      } catch {
        event.preventDefault();
        this.setError(-11, '无法解析的目标 URL', url);
      }
    };
    wc.on('will-navigate', onWillNavigate);
    this.cleanupListeners.push(() => wc.removeListener('will-navigate', onWillNavigate));

    // 3. 页面加载状态跟踪
    const onDidStartLoading = () => {
      this.isLoading = true;
      this.errorState = null;
    };
    wc.on('did-start-loading', onDidStartLoading);
    this.cleanupListeners.push(() => wc.removeListener('did-start-loading', onDidStartLoading));

    const onDidStopLoading = () => {
      this.isLoading = false;
      this.canGoBack = wc.canGoBack();
      this.canGoForward = wc.canGoForward();
    };
    wc.on('did-stop-loading', onDidStopLoading);
    this.cleanupListeners.push(() => wc.removeListener('did-stop-loading', onDidStopLoading));

    // 4. 标题与 URL 同步
    const onPageTitleUpdated = (_event: Electron.Event, title: string) => {
      this.title = title || '未命名网页';
    };
    wc.on('page-title-updated', onPageTitleUpdated);
    this.cleanupListeners.push(() => wc.removeListener('page-title-updated', onPageTitleUpdated));

    const onDidNavigate = (_event: Electron.Event, url: string) => {
      this.currentUrl = url;
      this.canGoBack = wc.canGoBack();
      this.canGoForward = wc.canGoForward();
    };
    wc.on('did-navigate', onDidNavigate);
    this.cleanupListeners.push(() => wc.removeListener('did-navigate', onDidNavigate));

    // 5. 断网与加载失败拦截 (A11: 网络故障与错误状态优雅展示)
    const onDidFailLoad = (
      _event: Electron.Event,
      errorCode: number,
      errorDescription: string,
      validatedURL: string,
      isMainFrame: boolean
    ) => {
      if (isMainFrame) {
        this.setError(errorCode, errorDescription, validatedURL);
      }
    };
    wc.on('did-fail-load', onDidFailLoad);
    this.cleanupListeners.push(() => wc.removeListener('did-fail-load', onDidFailLoad));
  }

  public setError(errorCode: number, errorDescription: string, failedUrl: string): void {
    this.isLoading = false;
    this.errorState = {
      hasError: true,
      errorCode,
      errorDescription,
      failedUrl,
    };
  }

  public async navigate(url: string): Promise<void> {
    if (this.isDestroyed) throw new Error('Cannot navigate on destroyed tab.');

    try {
      const parsed = new URL(url);
      if (!this.profile.allowedSchemes.includes(parsed.protocol)) {
        this.setError(-10, `不允许的协议: ${parsed.protocol}`, url);
        return;
      }
    } catch {
      this.setError(-11, '格式错误的 URL', url);
      return;
    }

    this.currentUrl = url;
    await this.view.webContents.loadURL(url);
  }

  public reload(): void {
    if (!this.isDestroyed) this.view.webContents.reload();
  }

  public stop(): void {
    if (!this.isDestroyed) this.view.webContents.stop();
  }

  public goBack(): void {
    if (!this.isDestroyed && this.view.webContents.canGoBack()) {
      this.view.webContents.goBack();
    }
  }

  public goForward(): void {
    if (!this.isDestroyed && this.view.webContents.canGoForward()) {
      this.view.webContents.goForward();
    }
  }

  public setZoomFactor(factor: number): void {
    if (this.isDestroyed) return;
    const clamped = Math.max(0.25, Math.min(3.0, factor));
    this.zoomFactor = clamped;
    this.view.webContents.setZoomFactor(clamped);
  }

  public toState(): BrowserTabState {
    return {
      id: this.id,
      url: this.currentUrl,
      title: this.title,
      profileId: this.profile.id,
      isLoading: this.isLoading,
      canGoBack: this.canGoBack,
      canGoForward: this.canGoForward,
      zoomFactor: this.zoomFactor,
      errorState: this.errorState ? { ...this.errorState } : null,
      createdAt: this.createdAt,
    };
  }

  /**
   * 彻底显式释放底层 webContents 资源 (A32: 释放废弃 webContents)
   */
  public destroy(): void {
    if (this.isDestroyed) return;
    this.isDestroyed = true;

    // 清理事件监听
    for (const cleanup of this.cleanupListeners) {
      cleanup();
    }
    this.cleanupListeners = [];

    // 停止加载并销毁
    try {
      this.view.webContents.stop();
      (this.view.webContents as unknown as { destroy?: () => void }).destroy?.();
    } catch {
      // 容错处理已销毁情况
    }
  }
}

/**
 * BrowserHost: 统一管理多标签实例、会话档案与书签体系。
 */
export class BrowserHost {
  private readonly tabs = new Map<string, BrowserTab>();
  private activeTabId: string | null = null;
  private readonly bookmarks = new Map<string, BrowserBookmark>();
  private tabCounter = 0;

  constructor(public readonly profileRegistry: BrowserProfileRegistry = new BrowserProfileRegistry()) {
    this.initDefaultBookmarks();
  }

  private initDefaultBookmarks(): void {
    const defaultSites = [
      { id: 'bm_arxiv', title: 'arXiv 学术预印本', url: 'https://arxiv.org', category: '学术资源' },
      { id: 'bm_semanticscholar', title: 'Semantic Scholar', url: 'https://www.semanticscholar.org', category: '学术资源' },
      { id: 'bm_kimi', title: 'Kimi 智能助手', url: 'https://kimi.moonshot.cn', category: 'AI 协作' },
      { id: 'bm_chatgpt', title: 'ChatGPT', url: 'https://chatgpt.com', category: 'AI 协作' },
      { id: 'bm_claude', title: 'Claude', url: 'https://claude.ai', category: 'AI 协作' },
    ];
    for (const site of defaultSites) {
      this.bookmarks.set(site.id, {
        ...site,
        createdAt: new Date().toISOString(),
      });
    }
  }

  public createTab(options: CreateTabOptions = {}): BrowserTabState {
    const tabId = `tab_${Date.now()}_${++this.tabCounter}`;
    const profileId = options.profileId || 'default';
    const profile = this.profileRegistry.getProfile(profileId);
    const initialUrl = options.url || 'about:blank';

    const tab = new BrowserTab(tabId, profile, initialUrl);
    if (options.title) tab.title = options.title;

    this.tabs.set(tabId, tab);

    if (!this.activeTabId) {
      this.activeTabId = tabId;
    }

    if (initialUrl !== 'about:blank') {
      void tab.navigate(initialUrl);
    }

    return tab.toState();
  }

  public closeTab(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab) return;

    tab.destroy();
    this.tabs.delete(tabId);

    // 如果关闭的是当前激活标签，切换至剩余的第一个标签
    if (this.activeTabId === tabId) {
      const remaining = Array.from(this.tabs.keys());
      this.activeTabId = remaining.length > 0 ? remaining[0] : null;
    }
  }

  public switchTab(tabId: string): BrowserTabState {
    const tab = this.tabs.get(tabId);
    if (!tab) throw new Error(`Tab ${tabId} does not exist.`);
    this.activeTabId = tabId;
    return tab.toState();
  }

  public getActiveTab(): BrowserTabState | null {
    if (!this.activeTabId) return null;
    const tab = this.tabs.get(this.activeTabId);
    return tab ? tab.toState() : null;
  }

  public getTabInstance(tabId: string): BrowserTab | undefined {
    return this.tabs.get(tabId);
  }

  public listTabs(): BrowserTabState[] {
    return Array.from(this.tabs.values()).map(t => t.toState());
  }

  public async navigateTab(tabId: string, url: string): Promise<BrowserTabState> {
    const tab = this.tabs.get(tabId);
    if (!tab) throw new Error(`Tab ${tabId} not found.`);
    await tab.navigate(url);
    return tab.toState();
  }

  public setTabZoom(tabId: string, zoomFactor: number): BrowserTabState {
    const tab = this.tabs.get(tabId);
    if (!tab) throw new Error(`Tab ${tabId} not found.`);
    tab.setZoomFactor(zoomFactor);
    return tab.toState();
  }

  // --- 书签能力 ---
  public listBookmarks(): BrowserBookmark[] {
    return Array.from(this.bookmarks.values());
  }

  public addBookmark(title: string, url: string, category?: string): BrowserBookmark {
    const id = `bm_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const bookmark: BrowserBookmark = {
      id,
      title,
      url,
      category,
      createdAt: new Date().toISOString(),
    };
    this.bookmarks.set(id, bookmark);
    return bookmark;
  }

  public removeBookmark(id: string): boolean {
    return this.bookmarks.delete(id);
  }

  /**
   * 关闭释放全部标签页
   */
  public destroyAll(): void {
    for (const tab of this.tabs.values()) {
      tab.destroy();
    }
    this.tabs.clear();
    this.activeTabId = null;
  }
}

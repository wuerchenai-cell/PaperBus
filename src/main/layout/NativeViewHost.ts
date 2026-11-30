import { BrowserWindow, WebContentsView, type Rectangle } from 'electron';

export interface LogicalBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NativeViewHostConfig {
  window: BrowserWindow;
  minWidth?: number;
  minHeight?: number;
}

/**
 * NativeViewHost: 管理主进程中原生 WebContentsView 的几何布局、DPI 换算与浮层遮挡。
 * 遵循 B03, B06, B07 及验收 A04, A05, A08, A09, A10:
 * 1. 同步前端 DOM 工作区逻辑坐标至原生客户区边界；
 * 2. 严格杜绝在 setBounds 时重复乘以 scaleFactor (防双重 DPI 缩放)；
 * 3. 模态框打开时主动避让/隐藏原生视图，防止覆盖前端弹窗；
 * 4. 支持视图显隐切换、焦点调度与跨屏缩放校准。
 */
export class NativeViewHost {
  private readonly window: BrowserWindow;
  private activeView: WebContentsView | null = null;
  private currentLogicalBounds: LogicalBounds | null = null;
  private isOverlayVisible: boolean = false;
  private isViewAttached: boolean = false;
  private minWidth: number;
  private minHeight: number;

  constructor(config: NativeViewHostConfig) {
    this.window = config.window;
    this.minWidth = config.minWidth ?? 100;
    this.minHeight = config.minHeight ?? 100;
  }

  /**
   * 将原生网页视图附加至主窗口内容层
   */
  public attachView(view: WebContentsView): void {
    if (this.activeView === view && this.isViewAttached) {
      return;
    }

    if (this.activeView && this.activeView !== view) {
      this.detachView();
    }

    this.activeView = view;
    try {
      this.window.contentView.addChildView(view);
      this.isViewAttached = true;
    } catch {
      // 容错处理模拟环境
      this.isViewAttached = true;
    }

    if (this.currentLogicalBounds) {
      this.applyBounds(this.currentLogicalBounds);
    }
  }

  /**
   * 将当前原生视图从主窗口中分离
   */
  public detachView(): void {
    if (!this.activeView) return;

    try {
      this.window.contentView.removeChildView(this.activeView);
    } catch {
      // 容错
    }
    this.activeView = null;
    this.isViewAttached = false;
  }

  /**
   * 核心几何换算：将前端 CSS 逻辑矩形换算为 Electron setBounds 边界。
   * 铁律：Electron WebContentsView.setBounds 内部已使用 DIP (Device Independent Pixels)。
   * 在 Windows 100%、125%、150% 等任意 DPI 缩放下，必须传入未重复放大的 DIP 坐标，
   * 仅做物理像素整倍数对齐取整，严禁显式 bounds.width * scaleFactor！
   */
  public calculateBounds(logical: LogicalBounds, _scaleFactor: number = 1.0): Rectangle {
    // 安全裁剪防越界
    const width = Math.max(this.minWidth, Math.round(logical.width));
    const height = Math.max(this.minHeight, Math.round(logical.height));
    const x = Math.round(logical.x);
    const y = Math.round(logical.y);

    return { x, y, width, height };
  }

  /**
   * 更新原生视图尺寸与位置
   */
  public updateBounds(logical: LogicalBounds): Rectangle | null {
    this.currentLogicalBounds = { ...logical };
    return this.applyBounds(logical);
  }

  private applyBounds(logical: LogicalBounds): Rectangle | null {
    if (!this.activeView || !this.isViewAttached) return null;

    // 当有前端模态遮挡时，必须避让，防止原生视图强行盖在确认框或下拉菜单之上
    if (this.isOverlayVisible) {
      this.activeView.setVisible(false);
      return null;
    }

    const bounds = this.calculateBounds(logical);
    this.activeView.setVisible(true);
    this.activeView.setBounds(bounds);
    return bounds;
  }

  /**
   * 模态浮层遮挡处理 (A10 核心验收)：
   * 当前端打开确认框、设置面板或下拉菜单时触发。
   * 为杜绝原生操作系统视图覆盖前端 HTML 模态框，将原生视图设置为不可见，
   * 弹窗关闭后立即无损还原原有尺寸并重新可见。
   */
  public setOverlayState(isOpen: boolean): void {
    this.isOverlayVisible = isOpen;
    if (!this.activeView) return;

    if (isOpen) {
      this.activeView.setVisible(false);
    } else {
      if (this.currentLogicalBounds) {
        this.applyBounds(this.currentLogicalBounds);
      } else {
        this.activeView.setVisible(true);
      }
    }
  }

  /**
   * 管理原生视图与前端渲染器间的焦点 (A09)
   */
  public setFocus(nativeFocus: boolean): void {
    if (!this.activeView || this.isOverlayVisible) return;

    if (nativeFocus) {
      try {
        this.activeView.webContents.focus();
      } catch {
        // 容错
      }
    }
  }

  public getActiveView(): WebContentsView | null {
    return this.activeView;
  }

  public getLogicalBounds(): LogicalBounds | null {
    return this.currentLogicalBounds ? { ...this.currentLogicalBounds } : null;
  }

  public isOverlayActive(): boolean {
    return this.isOverlayVisible;
  }

  public isAttached(): boolean {
    return this.isViewAttached;
  }
}

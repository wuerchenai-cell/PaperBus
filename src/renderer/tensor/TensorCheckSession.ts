import type {
  TensorCheckApi,
  TensorCheckSnapshot,
  TensorCheckWriteResult,
  TensorCheckRecord,
  SaveTensorCheckRequest
} from '../../shared/tensor-check-api';

export type TensorSessionState = {
  status: 'loading' | 'ready' | 'read_only' | 'error';
  snapshot: TensorCheckSnapshot | null;
  message: string;
  busy: boolean;
  pending: boolean;
  pendingOwner: string | null;
};

export class TensorCheckSession {
  readonly api: TensorCheckApi;
  private state: TensorSessionState = {
    status: 'loading',
    snapshot: null,
    message: '',
    busy: false,
    pending: false,
    pendingOwner: null
  };
  private listeners = new Set<() => void>();
  private pendingAction: (() => Promise<TensorCheckWriteResult>) | null = null;
  private dirtyForms = new Set<string>();
  private recoverableForms = new Set<string>();
  private composingViews = new Set<string>();
  setViewComposing(id: string, active: boolean) { if (active) this.composingViews.add(id); else this.composingViews.delete(id); }

  constructor(api: TensorCheckApi) {
    this.api = api;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.state;

  private set(patch: Partial<TensorSessionState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  setFormDirty(viewId: string, dirty: boolean) {
    if (dirty) this.dirtyForms.add(viewId);
    else this.dirtyForms.delete(viewId);
  }

  setFormRecoveryReady(viewId: string, ready: boolean) {
    if (ready) this.recoverableForms.add(viewId);
    else this.recoverableForms.delete(viewId);
  }

  /** Backup copies durable recovery state; it never authorizes leaving or retries. */
  prepareBackup() {
    return !this.composingViews.size && !this.state.busy && !this.state.pending && [...this.dirtyForms].every(id => this.recoverableForms.has(id));
  }

  prepareLeave() {
    return !this.composingViews.size && !this.state.busy && !this.state.pending && this.dirtyForms.size === 0;
  }
  prepareViewLeave(viewId: string) {
    return !!viewId && !this.composingViews.has(viewId) && !this.dirtyForms.has(viewId) &&
      (!(this.state.busy || this.state.pending) || (this.state.pendingOwner !== null && this.state.pendingOwner !== viewId));
  }

  async refresh() {
    try {
      const r = await this.api.listTensorChecks();
      if (r.status === 'ready') {
        this.set({ status: 'ready', snapshot: r.snapshot, message: '' });
      } else {
        this.set({ status: r.status, snapshot: null, message: r.message });
      }
    } catch (e) {
      this.set({ status: 'error', snapshot: null, message: String((e as Error).message || e) });
    }
  }

  async saveCheck(request: SaveTensorCheckRequest, ownerViewId: string | null = null): Promise<TensorCheckWriteResult> {
    if (this.state.busy || this.pendingAction) {
      return {
        status: 'error',
        code: 'TENSOR_PENDING_ACK',
        message: '请先确认原张量核对请求的保存回执，再提交新操作。'
      };
    }
    this.set({ pendingOwner: ownerViewId });
    return this.perform(() => this.api.saveTensorCheck(request));
  }

  private async perform(action: () => Promise<TensorCheckWriteResult>): Promise<TensorCheckWriteResult> {
    this.pendingAction = action;
    this.set({ busy: true, pending: true, message: '' });
    try {
      const result = await action();
      if (result.status === 'saved' || result.status === 'already_applied') {
        this.pendingAction = null;
        this.set({ pending: false, pendingOwner: null });
        await this.refresh();
      } else if (result.status === 'conflict' || result.status === 'read_only') {
        this.pendingAction = null;
        this.set({ pending: false, pendingOwner: null, message: result.message });
      } else {
        this.set({
          message:
            ('message' in result ? result.message : '保存回执未确认。') +
            ' 请以原请求重试，或先核对实际记录再解除重试。'
        });
      }
      return result;
    } catch {
      const message = '张量核对保存回执未确认；原输入和原请求保留，请重试原请求。';
      this.set({ message });
      return { status: 'error', code: 'UI_INVOKE_FAILED', message };
    } finally {
      this.set({ busy: false });
    }
  }

  async retry(): Promise<TensorCheckWriteResult> {
    if (this.state.busy || !this.pendingAction) {
      return { status: 'error', code: 'TENSOR_NO_RETRY', message: '当前没有可重试请求。' };
    }
    return this.perform(this.pendingAction);
  }

  abandonPending() {
    if (this.state.busy) return false;
    this.pendingAction = null;
    this.set({
      pending: false,
      pendingOwner: null,
      message: '原输入仍保留。请刷新核对实际保存结果，再决定修改；解除重试不表示原请求未曾保存。'
    });
    return true;
  }

  checks(): TensorCheckRecord[] {
    return this.state.snapshot?.checks ?? [];
  }

  findCheck(id: string): TensorCheckRecord | undefined {
    return this.checks().find((c) => c.id === id);
  }
}

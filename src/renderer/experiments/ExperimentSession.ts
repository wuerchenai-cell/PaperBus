import type { ExperimentApi, ExperimentTaskView, RepoBaselineView, ReturnPreview } from '../../shared/experiment-api';

export interface ExperimentSnapshot {
  status: 'idle' | 'busy' | 'ready' | 'error';
  message: string;
  tasks: ExperimentTaskView[];
  selectedId: string;
  preview: ReturnPreview | null;
  repo: RepoBaselineView | null;
}

const EMPTY: ExperimentSnapshot = { status: 'idle', message: '', tasks: [], selectedId: '', preview: null, repo: null };

/** 每个视图一份会话：选中任务与预览互不影响，服务层仍只有一份 journal。 */
export class ExperimentSession {
  private snap: ExperimentSnapshot = EMPTY;
  private listeners = new Set<() => void>();

  constructor(
    private readonly api: ExperimentApi | undefined,
    private readonly onSelected?: (taskId: string) => void,
    initialSelected = '',
  ) {
    this.snap = { ...EMPTY, selectedId: initialSelected };
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): ExperimentSnapshot => this.snap;

  private set(patch: Partial<ExperimentSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    for (const listener of this.listeners) listener();
  }

  get unavailable(): boolean {
    return !this.api;
  }

  select(taskId: string) {
    const task = this.snap.tasks.find(item => item.taskId === taskId);
    this.set({ selectedId: taskId, preview: null, message: task ? '' : '该实验包不在当前列表中。' });
    this.onSelected?.(taskId);
  }

  current(): ExperimentTaskView | null {
    return this.snap.tasks.find(item => item.taskId === this.snap.selectedId) ?? null;
  }

  async load(): Promise<void> {
    if (!this.api) {
      this.set({ status: 'error', message: '实验包服务未接线，当前只能查看说明。' });
      return;
    }
    this.set({ status: 'busy' });
    try {
      const list = await this.api.listTasks();
      const tasks = list.tasks;
      const selectedId = tasks.some(task => task.taskId === this.snap.selectedId) ? this.snap.selectedId : (tasks[0]?.taskId ?? '');
      this.set({ status: 'ready', tasks, selectedId });
    } catch {
      this.set({ status: 'error', message: '无法读取实验包列表，原现场保留。' });
    }
  }

  async chooseRepo(): Promise<boolean> {
    if (!this.api) return false;
    this.set({ status: 'busy', message: '' });
    try {
      const result = await this.api.chooseRepo();
      if (result.status === 'cancelled') {
        this.set({ status: 'ready', message: '已取消选择仓库。' });
        return false;
      }
      if (result.status === 'error') {
        this.set({ status: 'error', message: result.message });
        return false;
      }
      this.set({ status: 'ready', repo: result.repo, message: `已选择基准仓库（提交 ${result.repo.commit.slice(0, 12)}，只读）。` });
      return true;
    } catch {
      this.set({ status: 'error', message: '选择仓库失败，未做任何改动。' });
      return false;
    }
  }

  async run<T extends { status: string }>(work: (api: ExperimentApi) => Promise<T>, success: (value: T) => string): Promise<T | null> {
    if (!this.api) return null;
    this.set({ status: 'busy', message: '' });
    try {
      const value = await work(this.api);
      if (value.status === 'cancelled') {
        this.set({ status: 'ready', message: '已取消。' });
        return null;
      }
      if (value.status === 'error') {
        const error = value as unknown as { code: string; message: string };
        this.set({ status: 'error', message: `${error.message}（${error.code}）` });
        return null;
      }
      this.set({ status: 'ready', message: success(value) });
      await this.load();
      return value;
    } catch {
      this.set({ status: 'error', message: '操作未完成，现场保留；请重试或查看已保存的历史。' });
      return null;
    }
  }

  setPreview(preview: ReturnPreview | null, message = '') {
    this.set({ preview, message });
  }

  note(message: string, error = false) {
    this.set({ message, status: error ? 'error' : this.snap.status === 'busy' ? 'busy' : 'ready' });
  }
}

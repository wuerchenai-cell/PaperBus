import {
  ResearchRecoveryRecordSchema, researchRecoveryKey,
  type ResearchRecoveryApi, type ResearchRecoveryEntry, type ResearchRecoveryIdentity,
  type ResearchRecoveryMutation, type ResearchRecoveryRecord, type ResearchRecoveryResult,
  type ResearchRecoveryVersion,
} from '../../shared/research-recovery-api';
import {LocalReadTimeout,withLocalReadDeadline} from '../async/local-read-deadline';

export interface RecoveryClientSnapshot {
  status: 'loading' | 'ready' | 'saving' | 'saved' | 'error' | 'read_only' | 'conflict';
  message: string;
  entries: ResearchRecoveryEntry[];
  versions: ResearchRecoveryVersion[];
}
export interface RecoveryConfirmation { ok: boolean; generation?: number }
const copy = <T,>(value: T): T => structuredClone(value);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const requestId = () => `recovery_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;

/** Serializes recovery-only CAS. It never submits a canonical research record. */
export class ResearchRecoveryClient {
  private snapshot: RecoveryClientSnapshot = { status: 'loading', message: '正在读取恢复稿…', entries: [], versions: [] };
  private listeners = new Set<() => void>();
  private loadPromise: Promise<boolean> | null = null;
  private loaded = false;
  private blockedConflict = false;
  private pending: ResearchRecoveryMutation | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  private confirmedRemovals=new Map<string,{expected:number;generation:number}>();

  constructor(private readonly api: ResearchRecoveryApi) {}
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<RecoveryClientSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }
  private accept(result: ResearchRecoveryResult) {
    this.publish({ entries: copy(result.entries), versions: copy(result.versions) });
  }
  load(): Promise<boolean> {
    if (this.loadPromise) return this.loadPromise;
    this.loadPromise = (async () => {
      try {
        const result = await withLocalReadDeadline(()=>this.api.loadResearchRecovery());
        if (result.status !== 'ready') {
          this.publish({ status: result.status === 'read_only' ? 'read_only' : 'error', message: result.message ?? '恢复稿暂不可读，原文件保持。' });
          return false;
        }
        this.accept(result); this.loaded = true;
        this.publish({ status: 'ready', message: '' }); return true;
      } catch (error) {
        this.publish({ status: 'error', message: error instanceof LocalReadTimeout
          ?'恢复稿读取超时，原文件和当前输入保留；请明确重试读取。'
          :'恢复稿读取失败，请保留当前输入并重试读取。' }); return false;
      }
    })();
    return this.loadPromise;
  }
  candidates(scope: { viewId: string; dossierId: string; goalId: string }): ResearchRecoveryEntry[] {
    return copy(this.snapshot.entries.filter(({ record }) => record.identity.kind === 'comparison'
      && record.identity.viewId === scope.viewId && record.identity.dossierId === scope.dossierId
      && record.identity.goalId === scope.goalId));
  }
  private enqueue(work: () => Promise<RecoveryConfirmation>): Promise<RecoveryConfirmation> {
    const job = this.tail.then(work, work);
    this.tail = job.catch(() => undefined);
    return job;
  }
  private async send(request: ResearchRecoveryMutation): Promise<RecoveryConfirmation> {
    this.pending = copy(request);
    this.publish({ status: 'saving', message: '正在写入恢复稿…' });
    try {
      const result = await this.api.commitResearchRecovery(copy(request));
      if (result.status !== 'saved') {
        if (result.status === 'conflict') this.blockedConflict = true;
        this.publish({ status: result.status === 'conflict' ? 'conflict' : result.status === 'read_only' ? 'read_only' : 'error',
          message: result.message ?? '恢复稿尚未确认，本地输入保留；请重试原请求。' });
        return { ok: false };
      }
      const identity = request.action === 'put' ? request.record.identity : request.identity;
      const version = result.versions.find(v => researchRecoveryKey(v.identity) === researchRecoveryKey(identity));
      // A replay can confirm our old operation while exposing a newer writer's
      // HEAD. That newer generation is never permission to overwrite its draft.
      if (result.generation !== request.expectedGeneration + 1 || version?.generation !== result.generation) {
        this.pending = null; this.blockedConflict = true;
        this.publish({ status: 'conflict', message: '原日记操作已确认，但恢复稿随后被其他窗口更新；请核对，不会覆盖新稿。' });
        return { ok: false };
      }
      this.pending = null; this.accept(result);
      const key=researchRecoveryKey(identity);
      if(request.action==='remove')this.confirmedRemovals.set(key,{expected:request.expectedGeneration,generation:result.generation});
      else this.confirmedRemovals.delete(key);
      this.publish({ status: 'saved', message: request.action === 'put' ? '恢复稿已写盘；正式内容仍需保存。' : '该代次恢复稿已清理。' });
      return { ok: true, generation: result.generation };
    } catch {
      this.publish({ status: 'error', message: '恢复稿回执未确认，本地输入保留；请重试原请求。' });
      return { ok: false };
    }
  }
  private async prepare(): Promise<boolean> {
    if (!this.loaded && !await this.load()) return false;
    if (this.blockedConflict) return false;
    return !this.pending || (await this.send(this.pending)).ok;
  }
  persist(raw: ResearchRecoveryRecord): Promise<RecoveryConfirmation> {
    const record = copy(raw);
    return this.enqueue(async () => {
      if (!ResearchRecoveryRecordSchema.safeParse(record).success) {
        this.publish({ status: 'error', message: '恢复稿结构不受支持，当前输入保留，请导出副本。' }); return { ok: false };
      }
      if (!await this.prepare()) return { ok: false };
      const key = researchRecoveryKey(record.identity);
      const existing = this.snapshot.entries.find(e => researchRecoveryKey(e.record.identity) === key);
      if (existing && same(existing.record, record)) return { ok: true, generation: existing.generation };
      const expectedGeneration = this.snapshot.versions.find(v => researchRecoveryKey(v.identity) === key)?.generation ?? 0;
      return this.send({ action: 'put', record, expectedGeneration, requestId: requestId() });
    });
  }
  remove(identity: ResearchRecoveryIdentity, expectedGeneration: number): Promise<RecoveryConfirmation> {
    const lockedIdentity = copy(identity);
    return this.enqueue(async () => {
      if (!await this.prepare()) return { ok: false };
      const key=researchRecoveryKey(lockedIdentity),confirmed=this.confirmedRemovals.get(key);
      if(confirmed?.expected===expectedGeneration&&this.snapshot.versions.find(v=>researchRecoveryKey(v.identity)===key)?.generation===confirmed.generation&&!this.snapshot.entries.some(e=>researchRecoveryKey(e.record.identity)===key))return{ok:true,generation:confirmed.generation};
      return this.send({ action: 'remove', identity: lockedIdentity, expectedGeneration, requestId: requestId() });
    });
  }
  retry(): Promise<RecoveryConfirmation> {
    return this.enqueue(async () => {
      if (!this.loaded) { this.loadPromise=null; return { ok: await this.load() }; }
      if (this.blockedConflict) return { ok: false };
      return this.pending ? this.send(this.pending) : { ok: true };
    });
  }
}

import type {
  SymbolReviewApi,
  SymbolReviewSnapshot,
  SymbolWriteResult,
  SymbolRecord,
  SymbolMappingRecord,
  SymbolCognitionRecord
} from '../../shared/symbol-review-api';
import type {
  SymbolRecoveryApi,
  SymbolRecoveryResult,
  SymbolPendingActionDTO,
  SymbolFormFields,
  SymbolRecoveryEntry
} from '../../shared/symbol-recovery-api';
import { SymbolPendingActionSchema } from '../../shared/symbol-recovery-api';
import {withLocalReadDeadline,LocalReadTimeout} from '../async/local-read-deadline';

export type SymbolSessionState = {
  status: 'loading' | 'ready' | 'read_only' | 'error';
  snapshot: SymbolReviewSnapshot | null;
  message: string;
  busy: boolean;
  pending: boolean;
  cleanupPending: boolean;
  recoveryProblem: string;
  pendingOwner: string | null;
  recoveredEntries: SymbolRecoveryEntry[];
  recoveredVersions: Array<{ viewId: string; generation: number }>;
};

export class SymbolReviewSession {
  readonly api: SymbolReviewApi;
  readonly recoveryApi: SymbolRecoveryApi | null;
  private state: SymbolSessionState = {
    status: 'loading',
    snapshot: null,
    message: '',
    busy: false,
    pending: false,
    cleanupPending: false,
    recoveryProblem: '',
    pendingOwner: null,
    recoveredEntries: [],
    recoveredVersions: []
  };
  private listeners = new Set<() => void>();
  private pendingActionDto: SymbolPendingActionDTO | null = null;
  private pendingActionFn: (() => Promise<SymbolWriteResult<unknown>>) | null = null;
  private confirmedSave: SymbolWriteResult<any> | null = null;
  private pendingGeneration = 0;
  private dirtyForms = new Set<string>();
  private recoverableForms = new Set<string>();
  private submitting = false;
  private submittingOwner: string | null = null;
  private composingViews = new Set<string>();
  setViewComposing(id: string, active: boolean) { if (active) this.composingViews.add(id); else this.composingViews.delete(id); }

  constructor(api: SymbolReviewApi, recoveryApi?: SymbolRecoveryApi) {
    this.api = api;
    this.recoveryApi = recoveryApi ?? ((api as unknown as SymbolRecoveryApi).loadSymbolRecovery ? (api as unknown as SymbolRecoveryApi) : null);
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.state;

  private set(patch: Partial<SymbolSessionState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  setFormDirty(viewId: string, dirty: boolean) {
    if (dirty) this.dirtyForms.add(viewId);
    else this.dirtyForms.delete(viewId);
  }

  prepareLeave() {
    return !this.composingViews.size && !this.submitting && !this.state.busy && !this.state.pending && this.dirtyForms.size === 0;
  }
  prepareViewLeave(viewId: string) {
    if (!viewId || this.composingViews.has(viewId) || this.dirtyForms.has(viewId)) return false;
    if (this.submitting && (this.submittingOwner === null || this.submittingOwner === viewId)) return false;
    return !(this.state.busy || this.state.pending) ||
      (this.state.pendingOwner !== null && this.state.pendingOwner !== viewId);
  }

  setFormRecoveryReady(viewId: string, ready: boolean) {
    if (ready) this.recoverableForms.add(viewId);
    else this.recoverableForms.delete(viewId);
  }

  /** Copy/retain acknowledged recovery inputs without submitting or discarding. */
  prepareBackup() {
    return !this.composingViews.size && !this.submitting && !this.state.busy && !this.state.pending &&
      [...this.dirtyForms].every(id => this.recoverableForms.has(id));
  }

  getGeneration(viewId: string): number {
    const found = this.state.recoveredVersions.find(v => v.viewId === viewId);
    return found?.generation ?? 0;
  }

  private readingLoad:Promise<void>|null=null;
  private readEpoch=0;
  private recoveryReadEpoch=0;
  ensureReadingDefinitions():Promise<void>{
    if(this.state.status!=='loading')return Promise.resolve();
    return this.readingLoad??=this.refresh(6000).finally(()=>{this.readingLoad=null;});
  }
  async refresh(timeoutMs=6000,preserveMessage=false) {
    const epoch=++this.readEpoch;let timer:ReturnType<typeof setTimeout>|undefined;
    try {
      const pending=Promise.resolve().then(()=>this.api.listSymbolReview());
      const r = timeoutMs>0?await Promise.race([pending,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('本篇释义读取超时，未接收晚到结果；可主动重试。')),timeoutMs);})]):await pending;
      if(epoch!==this.readEpoch)return;
      if (r.status === 'ready') this.set({ status: 'ready', snapshot: r.snapshot, message: this.state.pending||preserveMessage ? this.state.message : '' });
      else this.set({ status: r.status, snapshot: null, message: r.message });
    } catch (e) {
      if(epoch===this.readEpoch)this.set({ status: 'error', snapshot: null, message: String((e as Error).message || e) });
    }finally{if(timer)clearTimeout(timer);}
  }

  async loadRecovery(): Promise<SymbolRecoveryResult | null> {
    if (!this.recoveryApi) return null;
    const epoch=++this.recoveryReadEpoch;
    try {
      const res = await withLocalReadDeadline(()=>this.recoveryApi!.loadSymbolRecovery());
      // A mounted/reopened view may request recovery while the current session
      // still owns an in-flight or already-confirmed operation. A late disk
      // read must not replace its original generation, request, or message.
      if (epoch!==this.recoveryReadEpoch || this.state.pending || this.submitting) return res;
      this.set({recoveryProblem:res.status==='ready'?'':res.status==='read_only'?'符号恢复记录目前只读，请核对原文件；当前输入保留，暂不提交新记录。':'符号恢复记录未能读取，不能当作没有恢复稿。当前输入保留，请重新读取后再保存。'});
      if (res.status === 'ready' || res.status === 'read_only') {
        const pendingEntry = res.entries.find(e => e.record.pendingAction !== null);
        if (pendingEntry && pendingEntry.record.pendingAction) {
          this.pendingActionDto = pendingEntry.record.pendingAction;
          this.pendingGeneration = pendingEntry.generation;
          this.set({
            recoveredEntries: res.entries,
            recoveredVersions: res.versions || [],
            pending: true,
            pendingOwner: pendingEntry.record.viewId,
            message: `检测到未确认原请求（方法：${this.pendingActionDto.method}，请求ID：${this.pendingActionDto.requestId}），请点击“重试原请求”。`
          });
        } else {
          this.set({
            recoveredEntries: res.entries,
            recoveredVersions: res.versions || []
          });
        }
      }
      return res;
    } catch (e) {
      if(epoch===this.recoveryReadEpoch&&!this.state.pending&&!this.submitting)this.set({recoveryProblem:e instanceof LocalReadTimeout?'符号恢复记录读取超时，当前输入保留。请重新读取后再保存。':'符号恢复记录未能读取，不能当作没有恢复稿。当前输入保留，请重新读取后再保存。'});
      return null;
    }
  }

  async saveDraft(
    viewId: string,
    paperVersionId: string,
    draft: SymbolFormFields,
    expectedGeneration: number
  ): Promise<SymbolRecoveryResult | null> {
    if (!this.recoveryApi) return null;
    try {
      const requestId = 'draft_' + crypto.randomUUID().replaceAll('-', '');
      const res = await this.recoveryApi.commitSymbolRecovery({
        action: 'put',
        viewId,
        expectedGeneration,
        requestId,
        record: {
          viewId,
          paperVersionId,
          draft,
          pendingAction: this.pendingActionDto?.viewId === viewId ? this.pendingActionDto : null,
          status: this.pendingActionDto?.viewId === viewId ? 'pending_ack' : 'draft',
          updatedAt: new Date().toISOString()
        }
      });
      if (res.status === 'saved') {
        this.setFormDirty(viewId, true);
        if (res.generation !== undefined) {
          // A later draft can safely advance the cleanup CAS only if it still
          // carries the exact pending request this session is confirming.
          const carried=res.entries.find(e=>e.record.viewId===viewId)?.record.pendingAction;
          if(this.pendingActionDto?.viewId===viewId&&carried&&JSON.stringify(carried)===JSON.stringify(this.pendingActionDto)&&res.generation>this.pendingGeneration)this.pendingGeneration=res.generation;
          const nextVersions = [
            ...this.state.recoveredVersions.filter(v => v.viewId !== viewId),
            { viewId, generation: res.generation }
          ];
          this.set({ recoveredVersions: nextVersions });
        }
        await this.loadRecovery();
      }
      return res;
    } catch (e) {
      return null;
    }
  }

  async discardRecovery(viewId: string, expectedGeneration: number): Promise<SymbolRecoveryResult | null> {
    if (!this.recoveryApi) return null;
    try {
      const requestId = 'discard_' + crypto.randomUUID().replaceAll('-', '');
      const res = await this.recoveryApi.commitSymbolRecovery({
        action: 'remove',
        viewId,
        expectedGeneration,
        requestId,
        confirmed: true
      });
      if (res.status === 'saved') {
        if (this.pendingActionDto?.viewId === viewId) {
          this.pendingActionDto = null;
          this.set({ pending: false, pendingOwner: null });
        }
        this.setFormDirty(viewId, false);
        if (res.generation !== undefined) {
          const nextVersions = [
            ...this.state.recoveredVersions.filter(v => v.viewId !== viewId),
            { viewId, generation: res.generation }
          ];
          this.set({ recoveredVersions: nextVersions });
        }
        await this.loadRecovery();
      }
      return res;
    } catch (e) {
      return null;
    }
  }

  getPendingAction(viewId?: string): SymbolPendingActionDTO | null {
    if (!viewId || this.pendingActionDto?.viewId === viewId) {
      return this.pendingActionDto;
    }
    return null;
  }

  async submitAction(
    action: SymbolPendingActionDTO,
    currentDraft: SymbolFormFields,
    currentGen: number
  ): Promise<SymbolWriteResult<any>> {
    if(this.state.recoveryProblem)return{status:'error',code:'SYMBOL_RECOVERY_READ_UNCONFIRMED',message:this.state.recoveryProblem};
    // 守卫必须在任何 await 之前同步置位：否则两次并发提交会同时通过检查，
    // 各自写一份恢复快照并各自发一次 canonical 命令（双提交）。
    if (this.state.busy || this.submitting || this.pendingActionDto || this.pendingActionFn) {
      return { status: 'error', code: 'SYMBOL_PENDING_ACK', message: '请先确认原请求的保存回执，再提交新操作。' };
    }
    this.submitting = true;
    this.submittingOwner = action.viewId;
    try {
      return await this.runSubmit(action, currentDraft, currentGen);
    } finally {
      this.submitting = false;
      this.submittingOwner = null;
    }
  }

  private async runSubmit(
    action: SymbolPendingActionDTO,
    currentDraft: SymbolFormFields,
    currentGen: number
  ): Promise<SymbolWriteResult<any>> {

    // Step 1: 先确认完整原请求在主进程持久日记已可靠保存；存储失败不发正式命令
    if (this.recoveryApi) {
      try {
        const recoveryWrite = await this.recoveryApi.commitSymbolRecovery({
          action: 'put',
          viewId: action.viewId,
          expectedGeneration: currentGen,
          requestId: action.requestId,
          record: {
            viewId: action.viewId,
            paperVersionId: action.paperVersionId || '',
            draft: currentDraft,
            pendingAction: action,
            status: 'pending_ack',
            updatedAt: new Date().toISOString()
          }
        });
        if (recoveryWrite.status !== 'saved') {
          const errMsg = recoveryWrite.message || '表单恢复快照写入失败，未向服务层发送业务请求。';
          this.set({ message: errMsg });
          return { status: 'error', code: 'RECOVERY_WRITE_FAILED', message: errMsg };
        }
        // Send the actual validated journal request, not the pre-parse object.
        // The existing ledger hashes JSON key order; a fresh session must retry
        // exactly the shape persisted here. Raw typing remains in currentDraft.
        const storedAction = recoveryWrite.entries.find(e => e.record.viewId === action.viewId)?.record.pendingAction;
        if (!storedAction || storedAction.method !== action.method || storedAction.requestId !== action.requestId) {
          return { status: 'error', code: 'RECOVERY_REQUEST_NOT_CONFIRMED', message: '恢复日记未确认本次原请求，原输入保持，未发送正式保存。' };
        }
        action = SymbolPendingActionSchema.parse(storedAction);
        this.pendingGeneration = recoveryWrite.generation ?? (currentGen + 1);
        const nextVersions = [
          ...this.state.recoveredVersions.filter(v => v.viewId !== action.viewId),
          { viewId: action.viewId, generation: this.pendingGeneration }
        ];
        this.set({ recoveredVersions: nextVersions });
      } catch (e) {
        const errMsg = '表单恢复快照写入异常，已拦截正式保存：' + String((e as Error).message || e);
        this.set({ message: errMsg });
        return { status: 'error', code: 'RECOVERY_WRITE_EXCEPTION', message: errMsg };
      }
    }

    this.pendingActionDto = action;
    this.set({ pendingOwner: action.viewId, busy: true, pending: true, message: '' });

    // Step 2: 派发具体写操作
    try {
      const result = await this.executeActionDto(action);

      // Step 3: 异步 ACK 处理：只清除相应代际的 pendingAction，不清用户后来输入
      if (result.status === 'saved' || result.status === 'already_applied') {
        this.confirmedSave = result;
        return await this.finishConfirmedSave(action, result);
      } else if (result.status === 'conflict' || result.status === 'read_only') {
        this.confirmedSave=result;
        return await this.finishConfirmedSave(action,result);
      } else {
        this.set({
          message: ('message' in result ? result.message : '保存回执未确认。') +
            ' 请以原请求重试，或先核对实际记录再解除重试。'
        });
      }
      return result;
    } catch {
      const message = '符号保存回执未确认；原输入和原请求已保留在恢复日记中，请重试原请求。';
      this.set({ message });
      return { status: 'error', code: 'UI_INVOKE_FAILED', message };
    } finally {
      this.set({ busy: false });
    }
  }

  private async executeActionDto(action: SymbolPendingActionDTO): Promise<SymbolWriteResult<any>> {
    switch (action.method) {
      case 'save_symbol':
        return this.api.saveSymbol(action.request);
      case 'save_mapping':
        return this.api.saveSymbolMapping(action.request);
      case 'save_cognition':
        return this.api.saveSymbolCognition(action.request);
      case 'record_review':
        return this.api.recordSymbolReview(action.request);
    }
  }

  /** A confirmed business save must never be sent again merely because the
   * separate recovery journal's acknowledgement was lost. */
  private async finishConfirmedSave(action:SymbolPendingActionDTO,result:SymbolWriteResult<any>):Promise<SymbolWriteResult<any>> {
    if (this.recoveryApi) {
      const saved=result.status==='saved'||result.status==='already_applied';
      let message=saved?'正式记录已保存，但恢复记录清理尚未确认；请重试确认恢复记录，不会重复保存。原输入保留。':'本次输入未保存，恢复记录清理尚未确认。请重试确认恢复记录，之后核对冲突或只读原因；原输入保留。';
      try {
        const cleared=await this.recoveryApi.commitSymbolRecovery({action:'clear_pending',viewId:action.viewId,expectedGeneration:this.pendingGeneration,requestId:(result.status==='conflict'?'clear_conf_':result.status==='read_only'?'clear_readonly_':'clear_')+action.requestId,confirmedRequestId:action.requestId});
        const entry=cleared.entries.find(e=>e.record.viewId===action.viewId),version=cleared.versions.find(v=>v.viewId===action.viewId);
        if(cleared.status==='conflict'&&version){this.set({recoveredVersions:[...this.state.recoveredVersions.filter(v=>v.viewId!==action.viewId),version]});message=(saved?'正式记录已保存':'本次输入未保存')+'，但恢复记录已有更新，未覆盖新草稿。可暂不处理并保留恢复记录，或核对后再处理。';}
        if(cleared.status!=='saved'||!version||entry?.record.pendingAction)throw Error('recovery cleanup unconfirmed');
        this.set({recoveredVersions:[...this.state.recoveredVersions.filter(v=>v.viewId!==action.viewId),version]});
      } catch {
        this.set({pending:true,cleanupPending:true,pendingOwner:action.viewId,message});
        return {status:'error',code:'SYMBOL_RECOVERY_CLEAR_UNCONFIRMED',message};
      }
    }
    this.confirmedSave=null;this.pendingActionDto=null;
    this.set({pending:false,cleanupPending:false,pendingOwner:null,message:'message'in result?result.message:''});await this.refresh(6000,true);return result;
  }

  // 兼容旧接口的 run 方法
  async run<T>(action: () => Promise<SymbolWriteResult<T>>, ownerViewId: string | null = null): Promise<SymbolWriteResult<T>> {
    if (this.state.busy || this.pendingActionDto || this.pendingActionFn) {
      return { status: 'error', code: 'SYMBOL_PENDING_ACK', message: '请先确认原请求的保存回执，再提交新操作。' };
    }
    this.set({ pendingOwner: ownerViewId });
    return this.perform(action);
  }

  private async perform<T>(action: () => Promise<SymbolWriteResult<T>>): Promise<SymbolWriteResult<T>> {
    this.pendingActionFn = action;
    this.set({ busy: true, pending: true, message: '' });
    try {
      const result = await action();
      if (result.status === 'saved' || result.status === 'already_applied') {
        this.pendingActionFn = null;
        this.set({ pending: false, pendingOwner: null });
        await this.refresh();
      } else if (result.status === 'conflict' || result.status === 'read_only') {
        this.pendingActionFn = null;
        this.set({ pending: false, pendingOwner: null, message: result.message });
      } else {
        this.set({
          message: ('message' in result ? result.message : '保存回执未确认。') +
            ' 请以原请求重试，或先核对实际记录再解除重试。'
        });
      }
      return result;
    } catch {
      const message = '符号保存回执未确认；原输入和原请求保留，请重试原请求。';
      this.set({ message });
      return { status: 'error', code: 'UI_INVOKE_FAILED', message };
    } finally {
      this.set({ busy: false });
    }
  }

  async retry(): Promise<SymbolWriteResult<unknown>> {
    if (this.state.busy) {
      return { status: 'error', code: 'SYMBOL_BUSY', message: '操作进行中，请等待。' };
    }
    if (this.pendingActionDto) {
      this.set({ busy: true, pending: true, message: '' });
      try {
        const action = this.pendingActionDto;
        if(this.confirmedSave)return await this.finishConfirmedSave(action,this.confirmedSave);
        const result = await this.executeActionDto(action);
        if (result.status === 'saved' || result.status === 'already_applied') {
          this.confirmedSave=result;
          return await this.finishConfirmedSave(action,result);
        } else if (result.status === 'conflict' || result.status === 'read_only') {
          this.confirmedSave=result;
          return await this.finishConfirmedSave(action,result);
        } else {
          this.set({
            message: ('message' in result ? result.message : '重试回执未确认。') +
              ' 请继续以原请求重试，或核对后解除。'
          });
        }
        return result;
      } catch {
        const message = '符号重试保存回执未确认；原输入和原请求已保留在恢复日记中，请继续重试原请求。';
        this.set({ message });
        return { status: 'error', code: 'UI_INVOKE_FAILED', message };
      } finally {
        this.set({ busy: false });
      }
    }
    if (this.pendingActionFn) {
      return this.perform(this.pendingActionFn);
    }
    return { status: 'error', code: 'SYMBOL_NO_RETRY', message: '当前没有可重试请求。' };
  }

  abandonPending() {
    if (this.state.busy) return false;
    const deferredCleanup=this.state.cleanupPending;
    const wasSaved=this.confirmedSave?.status==='saved'||this.confirmedSave?.status==='already_applied';
    const deferredView=this.pendingActionDto?.viewId;
    this.pendingActionDto = null;
    this.pendingActionFn = null;
    this.confirmedSave = null;
    this.set({
      pending: false,
      cleanupPending: false,
      pendingOwner: null,
      ...(deferredCleanup?{status:'loading' as const}:{}),
      message: deferredCleanup?(wasSaved?'正式记录已保存':'本次输入未保存')+'，恢复记录未改动；下次打开可能再次提示，请核对保留的草稿。':'原输入仍保留。请刷新核对实际保存结果，再决定修改；解除重试不表示原请求未曾保存。'
    });
    if(deferredCleanup&&deferredView)void this.refreshAfterDeferredCleanup(deferredView,wasSaved);
    return true;
  }

  /** When cleanup may have committed despite a lost ACK, read the latest
   * journal generation before allowing another draft write. */
  private async refreshAfterDeferredCleanup(viewId:string,wasSaved:boolean):Promise<void>{
    try{
      if(!this.recoveryApi)throw Error('recovery unavailable');
      const current=await withLocalReadDeadline(()=>this.recoveryApi!.loadSymbolRecovery());
      if(current.status!=='ready')throw Error('recovery unavailable');
      const version=current.versions.find(v=>v.viewId===viewId);
      this.set({recoveredVersions:[...this.state.recoveredVersions.filter(v=>v.viewId!==viewId),...(version?[version]:[])]});
      await this.refresh(6000,true);
    }catch{this.set({status:'error',message:(wasSaved?'正式记录已保存':'本次输入未保存')+'，恢复记录未改动；暂时无法读取最新草稿状态，请重新打开后核对。'});}
  }

  symbols(): SymbolRecord[] {
    return this.state.snapshot?.symbols ?? [];
  }

  mappings(): SymbolMappingRecord[] {
    return this.state.snapshot?.mappings ?? [];
  }

  cognitions(): SymbolCognitionRecord[] {
    return this.state.snapshot?.cognitions ?? [];
  }

  cognitionFor(symbolId: string): SymbolCognitionRecord | undefined {
    return this.cognitions().find(c => c.symbolId === symbolId);
  }
}

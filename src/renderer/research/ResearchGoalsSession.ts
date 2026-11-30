/**
 * ResearchGoalsSession.ts
 *
 * 管理同库研究目标与逐篇筛选界面的核心会话状态、草稿、离开保护、校验与CAS冲突保稿。
 * 严格遵从《同库研究协议-v1》及任务书559规范。
 */

import {
  GoalStatus,
  MembershipState,
  DossierFields,
  DossierRecord,
  ResearchGoalFields,
  ResearchGoalRecord,
  MembershipFields,
  ResearchMembershipRecord,
  ResearchGoalSelection,
  ResearchGoalSnapshot,
  ResearchGoalApi,
  SaveDossierRequest,
  SaveResearchGoalRequest,
  SaveMembershipRequest,
} from '../../shared/research-goal-api';
import { PaperAsset } from '../../shared/workspace-api';
import { SaveDossierSchema, SaveResearchGoalSchema, SaveMembershipSchema } from '../../shared/research-goal-input';
import {ResearchRecoveryRecordSchema,type ResearchRecoveryRecord} from '../../shared/research-recovery-api';
import {LocalReadTimeout,withLocalReadDeadline} from '../async/local-read-deadline';

const CONTROL_CHARS_REGEX = /[\x00-\x08\x0B\x0C\x0E-\x1F]/;

export function containsIllegalControlChars(str: string): boolean {
  return CONTROL_CHARS_REGEX.test(str);
}

export function generateRequestId(prefix: string = 'req'): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).substring(2, 10);
  return `${prefix}_${ts}_${rand}`;
}

/** 一次提交的身份、基准和载荷直到收到确定回执前都不可改写。 */
interface PendingSave<Request, Input> {
  request: Request;
  input: Input;
}

const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right);
const dossierInput = (d: DossierDraft) => ({ title: d.title, description: d.description });
const goalInput = (d: GoalDraft) => ({ title: d.title, coreQuestion: d.coreQuestion,
  completionCriteria: d.completionCriteria, comparisonFieldsText: d.comparisonFieldsText,
  goalStatus: d.goalStatus, dossierIds: [...d.dossierIds] });
const membershipInput = (d: MembershipDraft) => ({ purpose: d.purpose, relevance: d.relevance,
  exclusionReason: d.exclusionReason, membershipState: d.membershipState });

// 只列出主服务在提交命令前明确返回的拒绝；未知错误（包括通用 INVALID_INPUT）仍须原请求重试。
const PREWRITE_REJECTIONS = new Set(['RESEARCH_SIZE_LIMIT', 'RESEARCH_MISSING_TARGET',
  'RESEARCH_GOAL_DOSSIER_MISMATCH', 'RESEARCH_REFERENCED_DOSSIER',
  'RESEARCH_MEMBERSHIP_IDENTITY', 'RESEARCH_DUPLICATE_MEMBERSHIP', 'RESEARCH_REQUEST_REUSE',
  'RESEARCH_TARGET_READ_ONLY', 'RESEARCH_LEGACY_VERSION_READ_ONLY']);
const isPrewriteRejection = (result: object): boolean =>
  'code' in result && typeof result.code === 'string' && PREWRITE_REJECTIONS.has(result.code);

export interface MembershipDraft {
  paperVersionId: string;
  paperId: string;
  fileName: string;
  membershipId?: string;
  membershipState: MembershipState;
  purpose: string;
  relevance: string;
  exclusionReason: string;
  expectedRevision: number;
  requestId: string;
  saveError: string | null;
  conflictNotice: {
    current: ResearchMembershipRecord | null;
    message: string;
  } | null;
  isSaving: boolean;
  pendingSave?: PendingSave<SaveMembershipRequest, ReturnType<typeof membershipInput>>;
  isLegacyUnbound: boolean;

  // Baseline to compute dirty
  initialMembershipState: MembershipState;
  initialPurpose: string;
  initialRelevance: string;
  initialExclusionReason: string;
}

export interface GoalDraft {
  goalId?: string;
  isNew: boolean;
  title: string;
  coreQuestion: string;
  completionCriteria: string;
  comparisonFieldsText: string;
  goalStatus: GoalStatus;
  dossierIds: string[];
  expectedRevision: number;
  requestId: string;
  saveError: string | null;
  conflictNotice: {
    current: ResearchGoalRecord | null;
    message: string;
  } | null;
  isSaving: boolean;
  pendingSave?: PendingSave<SaveResearchGoalRequest, ReturnType<typeof goalInput>>;

  // Baseline
  initialTitle: string;
  initialCoreQuestion: string;
  initialCompletionCriteria: string;
  initialComparisonFieldsText: string;
  initialGoalStatus: GoalStatus;
  initialDossierIds: string[];
}

export interface DossierDraft {
  dossierId?: string;
  isNew: boolean;
  title: string;
  description: string;
  expectedRevision: number;
  requestId: string;
  saveError: string | null;
  conflictNotice: {
    current: DossierRecord | null;
    message: string;
  } | null;
  isSaving: boolean;
  pendingSave?: PendingSave<SaveDossierRequest, ReturnType<typeof dossierInput>>;

  // Baseline
  initialTitle: string;
  initialDescription: string;
}

export class ResearchGoalsSession {
  private api: ResearchGoalApi;
  private papers: readonly PaperAsset[];
  private snapshot: ResearchGoalSnapshot | null = null;
  private loadStatus: 'idle' | 'loading' | 'ready' | 'error' | 'read_only' = 'idle';
  /** 载入代次：StrictMode 双挂载或用户手动刷新时，旧响应不得回写状态。 */
  private loadGeneration: number = 0;
  private loadErrorMessage: string | null = null;
  private selection: ResearchGoalSelection | null = null;
  private pendingSelection: ResearchGoalSelection | null = null;

  private dossierDraft: DossierDraft | null = null;
  private goalDraft: GoalDraft | null = null;
  private membershipDrafts: Map<string, MembershipDraft> = new Map();
  private membershipContext: string | null = null;

  private listeners: Set<() => void> = new Set();
  private onSelectionChangeCallback?: (sel: ResearchGoalSelection | null) => void;
  private onDirtyChangeCallback?: (isDirty: boolean) => void;
  private lastReportedDirty: boolean = false;
  private recoveryBefore: (()=>Promise<boolean>) | null = null;
  private recoveryAfter: (()=>Promise<boolean>) | null = null;
  private recoveryUnconfirmed = false;

  constructor(
    api: ResearchGoalApi,
    papers: readonly PaperAsset[],
    initialSelection?: ResearchGoalSelection | null,
    onSelectionChange?: (sel: ResearchGoalSelection | null) => void,
    onDirtyChange?: (isDirty: boolean) => void
  ) {
    this.api = api;
    this.papers = papers;
    this.selection = initialSelection ?? null;
    this.onSelectionChangeCallback = onSelectionChange;
    this.onDirtyChangeCallback = onDirtyChange;
  }

  public setRecoveryHooks(before:()=>Promise<boolean>,after:()=>Promise<boolean>):()=>void {
    this.recoveryBefore=before;this.recoveryAfter=after;
    return()=>{if(this.recoveryBefore===before){this.recoveryBefore=null;this.recoveryAfter=null;}};
  }

  public setRecoveryPending(value:boolean):void {
    if(this.recoveryUnconfirmed===value)return;
    this.recoveryUnconfirmed=value;this.notify();
  }

  public async retryRecoveryCompletion():Promise<boolean> {
    this.setRecoveryPending(Boolean(this.recoveryAfter));
    try{this.setRecoveryPending(this.recoveryAfter?!await this.recoveryAfter():false);}
    catch{this.setRecoveryPending(true);}
    return !this.recoveryUnconfirmed;
  }

  private async confirmRecoveryBeforeWrite():Promise<boolean> {
    if(!this.recoveryBefore)return true;
    try{if(await this.recoveryBefore())return true;}catch{}
    this.setRecoveryPending(true);return false;
  }

  /** Typed recovery copies preserve input and the original CAS, never canonical authority. */
  public exportRecovery(viewId:string):ResearchRecoveryRecord[] {
    const rows:ResearchRecoveryRecord[]=[];
    const d=this.dossierDraft;
    if(d&&ResearchGoalsSession.isDossierDraftDirty(d))rows.push({identity:{kind:'dossier',viewId,entityId:d.dossierId??null,dossierId:null,goalId:null,paperVersionId:null,baseRevision:d.expectedRevision},base:{title:d.initialTitle,description:d.initialDescription},draft:dossierInput(d),pending:d.pendingSave?copy(d.pendingSave.request):null,unresolvedConflict:Boolean(d.conflictNotice)});
    const g=this.goalDraft;
    if(g&&ResearchGoalsSession.isGoalDraftDirty(g)){
      const dossierId=g.pendingSave?.request.fields.dossierIds[0]??g.initialDossierIds[0]??g.dossierIds[0];
      if(dossierId)rows.push({identity:{kind:'goal',viewId,entityId:g.goalId??null,dossierId,goalId:null,paperVersionId:null,baseRevision:g.expectedRevision},base:{title:g.initialTitle,coreQuestion:g.initialCoreQuestion,completionCriteria:g.initialCompletionCriteria,comparisonFieldsText:g.initialComparisonFieldsText,goalStatus:g.initialGoalStatus,dossierIds:[...g.initialDossierIds]},draft:goalInput(g),pending:g.pendingSave?copy(g.pendingSave.request):null,unresolvedConflict:Boolean(g.conflictNotice)});
    }
    if(this.selection)for(const m of this.membershipDrafts.values())if(ResearchGoalsSession.isMembershipDraftDirty(m))rows.push({identity:{kind:'membership',viewId,entityId:m.membershipId??null,dossierId:this.selection.dossierId,goalId:this.selection.goalId,paperVersionId:m.paperVersionId,baseRevision:m.expectedRevision},base:{purpose:m.initialPurpose,relevance:m.initialRelevance,exclusionReason:m.initialExclusionReason,membershipState:m.initialMembershipState},draft:membershipInput(m),pending:m.pendingSave?copy(m.pendingSave.request):null,unresolvedConflict:Boolean(m.conflictNotice)});
    return copy(rows);
  }

  public restoreRecovery(raw:ResearchRecoveryRecord,viewId:string):boolean {
    if(!ResearchRecoveryRecordSchema.safeParse(raw).success||raw.identity.viewId!==viewId||!['dossier','goal','membership'].includes(raw.identity.kind)||this.loadStatus!=='ready'||!this.snapshot)return false;
    if([this.dossierDraft,this.goalDraft,...this.membershipDrafts.values()].some(d=>d?.isSaving))return false;
    const r=copy(raw),i=r.identity;
    if(i.dossierId&&!this.snapshot.dossiers.some(d=>d.id===i.dossierId))return false;
    if(r.identity.kind==='dossier'){
      const rec=r as Extract<ResearchRecoveryRecord,{identity:{kind:'dossier'}}>;
      if(this.dossierDraft&&ResearchGoalsSession.isDossierDraftDirty(this.dossierDraft))return false;
      const current=this.snapshot.dossiers.find(d=>d.id===i.entityId);
      if(i.entityId&&!current)return false;
      this.dossierDraft={...rec.draft,dossierId:i.entityId??undefined,isNew:i.entityId===null,expectedRevision:i.baseRevision,requestId:rec.pending?.requestId??generateRequestId('dos'),saveError:null,isSaving:false,conflictNotice:!rec.pending&&(rec.unresolvedConflict||Boolean(current&&current.revision!==i.baseRevision))?{current:current??null,message:'恢复稿保留原基准，请核对远端修改后明确处置。'}:null,initialTitle:rec.base.title,initialDescription:rec.base.description,...(rec.pending?{pendingSave:{request:rec.pending,input:{...rec.pending.fields}}}:{})};
    }else if(r.identity.kind==='goal'){
      const rec=r as Extract<ResearchRecoveryRecord,{identity:{kind:'goal'}}>;
      if(this.goalDraft&&ResearchGoalsSession.isGoalDraftDirty(this.goalDraft))return false;
      if(i.entityId===null&&[...this.membershipDrafts.values()].some(ResearchGoalsSession.isMembershipDraftDirty))return false;
      const current=this.snapshot.goals.find(g=>g.id===i.entityId);
      if(i.entityId&&!current)return false;
      // A pending association change may target a dossier that the canonical
      // goal has not joined yet. Keep its current valid display context while
      // retaining the exact pending request and locked revision.
      const displayDossier=current?.dossierIds.includes(i.dossierId!)?i.dossierId!:current?.dossierIds.find(id=>this.snapshot!.dossiers.some(d=>d.id===id));
      if(current&&!displayDossier)return false;
      if(current&&(this.selection?.dossierId!==displayDossier||this.selection?.goalId!==current.id)){
        if([...this.membershipDrafts.values()].some(ResearchGoalsSession.isMembershipDraftDirty))return false;
        this.selection={dossierId:displayDossier!,goalId:current.id};this.syncMembershipDrafts();this.onSelectionChangeCallback?.(this.selection);
      }
      this.goalDraft={...rec.draft,goalId:i.entityId??undefined,isNew:i.entityId===null,expectedRevision:i.baseRevision,requestId:rec.pending?.requestId??generateRequestId('goal'),saveError:null,isSaving:false,conflictNotice:!rec.pending&&(rec.unresolvedConflict||Boolean(current&&current.revision!==i.baseRevision))?{current:current??null,message:'恢复稿保留原基准，请核对远端修改后明确处置。'}:null,initialTitle:rec.base.title,initialCoreQuestion:rec.base.coreQuestion,initialCompletionCriteria:rec.base.completionCriteria,initialComparisonFieldsText:rec.base.comparisonFieldsText,initialGoalStatus:rec.base.goalStatus,initialDossierIds:[...rec.base.dossierIds],...(rec.pending?{pendingSave:{request:rec.pending,input:{...rec.pending.fields,comparisonFieldsText:rec.pending.fields.comparisonFields.join(', ')}}}:{})};
    }else{
      const rec=r as Extract<ResearchRecoveryRecord,{identity:{kind:'membership'}}>;
      if(this.goalDraft?.isNew)return false;
      const paper=this.papers.find(p=>p.paperVersionId===i.paperVersionId);
      const target={dossierId:i.dossierId!,goalId:i.goalId!};if(!paper||!this.isSelectionValid(target))return false;
      const current=this.snapshot.memberships.find(m=>m.dossierId===i.dossierId&&m.goalId===i.goalId&&m.paperVersionId===i.paperVersionId);
      if(i.entityId&&current?.id!==i.entityId)return false;
      if(target.dossierId!==this.selection?.dossierId||target.goalId!==this.selection?.goalId){
        if((this.goalDraft&&ResearchGoalsSession.isGoalDraftDirty(this.goalDraft))||[...this.membershipDrafts.values()].some(ResearchGoalsSession.isMembershipDraftDirty))return false;
        this.selection=target;this.syncGoalDraft();this.syncMembershipDrafts();this.onSelectionChangeCallback?.(this.selection);
      }
      const local=this.membershipDrafts.get(i.paperVersionId!);if(local&&ResearchGoalsSession.isMembershipDraftDirty(local))return false;
      this.membershipDrafts.set(i.paperVersionId!,{...rec.draft,paperVersionId:i.paperVersionId!,paperId:paper.paperId,fileName:paper.fileName,membershipId:i.entityId??undefined,expectedRevision:i.baseRevision,requestId:rec.pending?.requestId??generateRequestId('memb'),saveError:null,isSaving:false,isLegacyUnbound:false,conflictNotice:!rec.pending&&(rec.unresolvedConflict||Boolean(current&&current.revision!==i.baseRevision))?{current:current??null,message:'恢复稿保留原基准，请核对远端修改后明确处置。'}:null,initialPurpose:rec.base.purpose,initialRelevance:rec.base.relevance,initialExclusionReason:rec.base.exclusionReason,initialMembershipState:rec.base.membershipState,...(rec.pending?{pendingSave:{request:rec.pending,input:{purpose:rec.pending.fields.purpose,relevance:rec.pending.fields.relevance??'',exclusionReason:rec.pending.fields.exclusionReason??'',membershipState:rec.pending.fields.membershipState}}}:{})});
    }
    this.notify();return true;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    const currentDirty = this.isDirty();
    if (currentDirty !== this.lastReportedDirty) {
      this.lastReportedDirty = currentDirty;
      this.onDirtyChangeCallback?.(currentDirty);
    }
    for (const listener of this.listeners) {
      listener();
    }
  }

  public getLoadStatus(): 'idle' | 'loading' | 'ready' | 'error' | 'read_only' {
    return this.loadStatus;
  }

  public getLoadErrorMessage(): string | null {
    return this.loadErrorMessage;
  }

  public getSnapshot(): ResearchGoalSnapshot | null {
    return this.snapshot;
  }

  public getPapers(): readonly PaperAsset[] {
    return this.papers;
  }

  public setPapers(papers: readonly PaperAsset[]): void {
    this.papers = papers;
    this.syncMembershipDrafts();
    this.notify();
  }

  public getSelection(): ResearchGoalSelection | null {
    return this.selection;
  }

  public isSelectionUnavailable(): boolean {
    return this.loadStatus === 'ready' && this.selection !== null && !this.isSelectionValid(this.selection);
  }

  public hasUnconfirmedSaves(): boolean {
    return this.recoveryUnconfirmed || this.hasUnconfirmedCanonicalSaves();
  }

  public hasUnconfirmedCanonicalSaves(): boolean {
    return [this.dossierDraft, this.goalDraft, ...this.membershipDrafts.values()]
      .some(draft => draft && (draft.isSaving || draft.pendingSave));
  }

  private hasBlockingSave(): boolean {
    return this.hasUnconfirmedSaves() || this.hasUnresolvedConflicts();
  }

  public hasUnresolvedConflicts(): boolean {
    return [this.dossierDraft, this.goalDraft, ...this.membershipDrafts.values()]
      .some(draft => draft?.conflictNotice);
  }

  public getPendingSelection(): ResearchGoalSelection | null {
    return this.pendingSelection;
  }

  public getDossierDraft(): DossierDraft | null {
    return this.dossierDraft;
  }

  public getGoalDraft(): GoalDraft | null {
    return this.goalDraft;
  }

  public getMembershipDrafts(): ReadonlyMap<string, MembershipDraft> {
    return this.membershipDrafts;
  }

  public getMembershipDraft(paperVersionId: string): MembershipDraft | undefined {
    return this.membershipDrafts.get(paperVersionId);
  }

  /**
   * 初始化与刷新数据
   */
  public async load(): Promise<void> {
    const generation = ++this.loadGeneration;
    this.loadStatus = 'loading';
    this.loadErrorMessage = null;
    this.notify();

    try {
      const result = await withLocalReadDeadline(()=>this.api.listResearchGoals());
      // 旧请求（StrictMode 双挂载 / 连续刷新）返回时，新请求可能已经落地，直接丢弃。
      if (generation !== this.loadGeneration) return;
      if (result.status === 'ready') {
        // 刷新发出后可能已有保存成功；晚到旧快照不能让列表与干净草稿倒退。
        if (!this.snapshot || result.snapshot.storeRevision >= this.snapshot.storeRevision) {
          this.snapshot = result.snapshot;
        }
        this.loadStatus = 'ready';
        // 未知布局指针保留用于诊断与用户重新选择，不静默覆写持久布局。
        this.syncGoalDraft();
        this.syncMembershipDrafts();
      } else {
        this.loadStatus = result.status;
        this.loadErrorMessage = result.message;
      }
    } catch (err: any) {
      if (generation !== this.loadGeneration) return;
      this.loadStatus = 'error';
      this.loadErrorMessage = err instanceof LocalReadTimeout?'研究目标读取超时，原有输入保留；请明确重试读取。':err?.message || '加载研究目标失败';
    }

    this.notify();
  }

  private isSelectionValid(sel: ResearchGoalSelection): boolean {
    if (!this.snapshot) return false;
    const dossier = this.snapshot.dossiers.find(d => d.id === sel.dossierId);
    if (!dossier) return false;
    const goal = this.snapshot.goals.find(g => g.id === sel.goalId);
    if (!goal) return false;
    return goal.dossierIds.includes(sel.dossierId);
  }

  /**
   * 判断是否存在未保存的草稿
   */
  public isDirty(): boolean {
    if(this.recoveryUnconfirmed)return true;
    if (this.dossierDraft && ResearchGoalsSession.isDossierDraftDirty(this.dossierDraft)) return true;
    if (this.goalDraft && ResearchGoalsSession.isGoalDraftDirty(this.goalDraft)) return true;
    for (const draft of this.membershipDrafts.values()) {
      if (ResearchGoalsSession.isMembershipDraftDirty(draft)) return true;
    }
    return false;
  }

  /** 专题草稿是否有未保存输入（新建态只看内容，编辑态看与基准的差异）。 */
  public static isDossierDraftDirty(draft: DossierDraft): boolean {
    if (draft.isSaving || draft.pendingSave || draft.conflictNotice) return true;
    if (draft.isNew) {
      return draft.title !== '' || draft.description !== '';
    }
    return draft.title !== draft.initialTitle || draft.description !== draft.initialDescription;
  }

  /** 目标草稿是否有未保存输入。冲突未解决也算未保存。 */
  public static isGoalDraftDirty(draft: GoalDraft): boolean {
    if (draft.isSaving || draft.pendingSave) return true;
    if (draft.conflictNotice !== null) return true;
    if (draft.isNew) {
      return (
        draft.title !== '' ||
        draft.coreQuestion !== '' ||
        draft.completionCriteria !== '' ||
        draft.comparisonFieldsText !== '' ||
        draft.goalStatus !== draft.initialGoalStatus ||
        !same(draft.dossierIds,draft.initialDossierIds)
      );
    }
    return (
      draft.title !== draft.initialTitle ||
      draft.coreQuestion !== draft.initialCoreQuestion ||
      draft.completionCriteria !== draft.initialCompletionCriteria ||
      draft.comparisonFieldsText !== draft.initialComparisonFieldsText ||
      draft.goalStatus !== draft.initialGoalStatus ||
      JSON.stringify(draft.dossierIds) !== JSON.stringify(draft.initialDossierIds)
    );
  }

  /** 成员草稿是否有未保存输入。冲突未解决也算未保存。 */
  public static isMembershipDraftDirty(draft: MembershipDraft): boolean {
    if (draft.isLegacyUnbound) return false;
    if (draft.isSaving || draft.pendingSave) return true;
    if (draft.conflictNotice !== null) return true;
    return (
      draft.membershipState !== draft.initialMembershipState ||
      draft.purpose !== draft.initialPurpose ||
      draft.relevance !== draft.initialRelevance ||
      draft.exclusionReason !== draft.initialExclusionReason
    );
  }

  /**
   * 离开保护检测
   * 返回 true 表示安全可离开（无未保存脏输入），返回 false 表示有脏输入
   */
  public prepareToLeave(): boolean {
    return !this.isDirty();
  }

  /**
   * 请求切换目标（带离开保护）
   * 外部回调 onSelectionChange 只在目标选择合法且已通过离开保护时发出！
   */
  public requestSelectGoal(
    targetSelection: ResearchGoalSelection | null,
    force: boolean = false
  ): { allowed: boolean; pending?: ResearchGoalSelection | null } {
    if (
      this.selection &&
      targetSelection &&
      this.selection.dossierId === targetSelection.dossierId &&
      this.selection.goalId === targetSelection.goalId
    ) {
      return { allowed: true };
    }
    if (!this.selection && !targetSelection) {
      return { allowed: true };
    }

    if (this.hasBlockingSave() || (this.isDirty() && !force)) {
      this.pendingSelection = targetSelection;
      this.notify();
      return { allowed: false, pending: targetSelection };
    }

    // 允许切换，执行切换
    if (targetSelection !== null) {
      if (!this.isSelectionValid(targetSelection)) {
        return { allowed: false };
      }
    }

    this.pendingSelection = null;
    this.selection = targetSelection;
    this.dossierDraft = null;
    this.goalDraft = null;
    this.membershipDrafts.clear();
    this.membershipContext = null;
    this.syncGoalDraft();
    this.syncMembershipDrafts();

    // 只有在合法且离开保护通过时发出
    this.onSelectionChangeCallback?.(this.selection);
    this.notify();
    return { allowed: true };
  }

  public confirmPendingSwitch(): void {
    if (this.pendingSelection !== undefined) {
      const target = this.pendingSelection;
      this.requestSelectGoal(target, true);
    }
  }

  public cancelPendingSwitch(): void {
    this.pendingSelection = null;
    this.notify();
  }

  /**
   * 同步当前目标下的 GoalDraft
   */
  private syncGoalDraft(): void {
    // 新建稿以及当前目标的保存中/未确认稿必须保持对象身份与原 CAS 基准。
    if (this.goalDraft && ResearchGoalsSession.isGoalDraftDirty(this.goalDraft) &&
      (this.goalDraft.isNew || this.goalDraft.goalId === this.selection?.goalId)) return;
    if (!this.snapshot || !this.selection) {
      this.goalDraft = null;
      return;
    }

    const currentGoal = this.snapshot.goals.find(g => g.id === this.selection!.goalId);
    if (!currentGoal) {
      this.goalDraft = null;
      return;
    }

    const fieldsText = currentGoal.comparisonFields ? currentGoal.comparisonFields.join(', ') : '';
    this.goalDraft = {
      goalId: currentGoal.id,
      isNew: false,
      title: currentGoal.title,
      coreQuestion: currentGoal.coreQuestion,
      completionCriteria: currentGoal.completionCriteria,
      comparisonFieldsText: fieldsText,
      goalStatus: currentGoal.goalStatus,
      dossierIds: [...currentGoal.dossierIds],
      expectedRevision: currentGoal.revision,
      requestId: generateRequestId('goal'),
      saveError: null,
      conflictNotice: null,
      isSaving: false,
      initialTitle: currentGoal.title,
      initialCoreQuestion: currentGoal.coreQuestion,
      initialCompletionCriteria: currentGoal.completionCriteria,
      initialComparisonFieldsText: fieldsText,
      initialGoalStatus: currentGoal.goalStatus,
      initialDossierIds: [...currentGoal.dossierIds],
    };
  }

  /**
   * 同步当前选定目标下的所有论文筛选草稿
   * 遵循 569 规范：保留冲突稿与未保存草稿，props/papers 变更时不冲掉用户草稿或意外重定 expectedRevision
   */
  private syncMembershipDrafts(): void {
    const context = this.selection ? JSON.stringify([this.selection.dossierId, this.selection.goalId]) : null;
    const preservedDrafts = new Map<string, MembershipDraft>();
    if (context === this.membershipContext) {
      for (const [key, draft] of this.membershipDrafts) {
        if (ResearchGoalsSession.isMembershipDraftDirty(draft)) preservedDrafts.set(key, draft);
      }
    }
    this.membershipContext = context;
    // 同一上下文复用完整对象（含保存中请求及基准），不能只拷贝文本再悄悄换掉保存对象。
    this.membershipDrafts = new Map(preservedDrafts);
    if (!this.snapshot || !this.selection || !this.isSelectionValid(this.selection)) {
      return;
    }

    const { dossierId, goalId } = this.selection;
    // 找出属于当前 dossierId + goalId 的全部 membership 记录
    const relevantMemberships = this.snapshot.memberships.filter(
      m => m.dossierId === dossierId && m.goalId === goalId
    );

    // 1. 已有 membership 的论文（包含旧版缺 paperVersionId 的情况）
    for (const m of relevantMemberships) {
      if (m.paperVersionId === null) {
        // 旧版未绑定具体版本
        const draftKey = `legacy_unbound_${m.id}`;
        this.membershipDrafts.set(draftKey, {
          paperVersionId: '',
          paperId: m.paperId,
          fileName: `[历史未绑定版本关系 (只读)] (Paper ${m.paperId})`,
          membershipId: m.id,
          membershipState: m.membershipState,
          purpose: m.purpose,
          relevance: m.relevance ?? '',
          exclusionReason: m.exclusionReason ?? '',
          expectedRevision: m.revision,
          requestId: generateRequestId('memb'),
          saveError: null,
          conflictNotice: null,
          isSaving: false,
          isLegacyUnbound: true,
          initialMembershipState: m.membershipState,
          initialPurpose: m.purpose,
          initialRelevance: m.relevance ?? '',
          initialExclusionReason: m.exclusionReason ?? '',
        });
      } else {
        const paperAsset = this.papers.find(p => p.paperVersionId === m.paperVersionId);
        const fileName = paperAsset ? paperAsset.fileName : `未知原件文件 (${m.paperVersionId})`;
        const preserved = preservedDrafts.get(m.paperVersionId);
        if (preserved) {
          preserved.fileName = fileName;
          continue;
        }
        this.membershipDrafts.set(m.paperVersionId, {
          paperVersionId: m.paperVersionId,
          paperId: m.paperId,
          fileName,
          membershipId: m.id,
          membershipState: m.membershipState,
          purpose: m.purpose,
          relevance: m.relevance ?? '',
          exclusionReason: m.exclusionReason ?? '',
          expectedRevision: m.revision,
          requestId: generateRequestId('memb'),
          saveError: null,
          conflictNotice: null,
          isSaving: false,
          isLegacyUnbound: false,
          initialMembershipState: m.membershipState,
          initialPurpose: m.purpose,
          initialRelevance: m.relevance ?? '',
          initialExclusionReason: m.exclusionReason ?? '',
        });
      }
    }

    // 2. 库中所有可用论文版本，如果尚未建立 membership，初始化为待筛选状态
    for (const paper of this.papers) {
      if (!this.membershipDrafts.has(paper.paperVersionId)) {
        this.membershipDrafts.set(paper.paperVersionId, {
          paperVersionId: paper.paperVersionId,
          paperId: paper.paperId,
          fileName: paper.fileName,
          membershipId: undefined,
          membershipState: 'to_screen',
          purpose: '',
          relevance: '',
          exclusionReason: '',
          expectedRevision: 0,
          requestId: generateRequestId('memb'),
          saveError: null,
          conflictNotice: null,
          isSaving: false,
          isLegacyUnbound: false,
          initialMembershipState: 'to_screen',
          initialPurpose: '',
          initialRelevance: '',
          initialExclusionReason: '',
        });
      }
    }
  }

  // ================= 逐篇筛选编辑与保存 =================

  public updateMembershipDraft(
    paperVersionId: string,
    updates: Partial<Pick<MembershipDraft, 'membershipState' | 'purpose' | 'relevance' | 'exclusionReason'>>
  ): void {
    const draft = this.membershipDrafts.get(paperVersionId);
    if (!draft || draft.isLegacyUnbound) return;

    if (updates.membershipState !== undefined) {
      draft.membershipState = updates.membershipState;
      // 切换出 excluded 时如果不希望强行清空，保留由用户管理
    }
    if (updates.purpose !== undefined) draft.purpose = updates.purpose;
    if (updates.relevance !== undefined) draft.relevance = updates.relevance;
    if (updates.exclusionReason !== undefined) draft.exclusionReason = updates.exclusionReason;

    // 清除校验错误
    draft.saveError = null;
    this.notify();
  }

  public async saveMembership(paperVersionId: string): Promise<boolean> {
    const draft = this.membershipDrafts.get(paperVersionId);
    if (!draft || !this.selection || draft.isLegacyUnbound) return false;
    if (draft.isSaving || draft.conflictNotice) return false;

    // 有未确认提交时必须先重放原请求，不能拿后来输入的字段替换，也不校验后来稿。
    if (!draft.pendingSave) {
      if (containsIllegalControlChars(draft.purpose)) {
        draft.saveError = '用途包含非法控制字符';
        this.notify();
        return false;
      }
      if (containsIllegalControlChars(draft.relevance)) {
        draft.saveError = '相关性说明包含非法控制字符';
        this.notify();
        return false;
      }
      if (containsIllegalControlChars(draft.exclusionReason)) {
        draft.saveError = '排除理由包含非法控制字符';
        this.notify();
        return false;
      }
      if (draft.purpose.length > 1000) {
        draft.saveError = '用途长度不能超过1000字';
        this.notify();
        return false;
      }
      if (draft.relevance.length > 1000) {
        draft.saveError = '相关性说明不能超过1000字';
        this.notify();
        return false;
      }
      if (draft.exclusionReason.length > 1000) {
        draft.saveError = '排除理由不能超过1000字';
        this.notify();
        return false;
      }

      // 关键业务规则：筛选状态为 excluded 时，必须提供非空 exclusionReason！
      if (draft.membershipState === 'excluded') {
        if (!draft.exclusionReason || draft.exclusionReason.trim() === '') {
          draft.saveError = '筛选状态为排除时，必须填写排除理由';
          this.notify();
          return false;
        }
      }

      const request: SaveMembershipRequest = {
        dossierId: this.selection.dossierId,
        goalId: this.selection.goalId,
        ...(draft.membershipId ? {membershipId: draft.membershipId} : {}),
        paperVersionId: draft.paperVersionId,
        expectedRevision: draft.expectedRevision,
        requestId: draft.requestId, // 保持相同 requestId 进行重试
        fields: {
          purpose: draft.purpose,
          relevance: draft.relevance.trim() ? draft.relevance : null,
          exclusionReason: draft.exclusionReason.trim() ? draft.exclusionReason : null,
          membershipState: draft.membershipState,
        },
      };
      const checked = SaveMembershipSchema.safeParse(request);
      if (!checked.success) {
        draft.saveError = `筛选输入不符合保存契约：${checked.error.issues[0]?.message ?? '请检查字段'}`;
        this.notify();
        return false;
      }
      draft.pendingSave = { request: copy(checked.data), input: membershipInput(draft) };
    }
    const operation = draft.pendingSave;
    draft.isSaving = true;
    draft.saveError = null;
    this.notify();

    try {
      if(this.recoveryBefore&&!await this.confirmRecoveryBeforeWrite()){draft.isSaving=false;draft.saveError='恢复稿尚未确认写盘，未发送正式提交；请重试恢复稿操作。';this.notify();return false;}
      const res = await this.api.saveResearchMembership(copy(operation.request));
      draft.isSaving = false;

      if (res.status === 'saved' || res.status === 'already_applied') {
        const record = res.record;
        const advanced = record.revision !== operation.request.expectedRevision + 1;
        const confirmed = advanced ? { ...record, ...operation.request.fields, revision: operation.request.expectedRevision + 1 } : record;
        draft.pendingSave = undefined;
        draft.membershipId = record.id;
        draft.expectedRevision = confirmed.revision;
        draft.conflictNotice = advanced ? { current: record, message: '上次提交已确认，但其他窗口随后又有修改；请核对后明确处置新稿。' } : null;
        draft.saveError = null;

        // 保存成功，重置基准
        draft.initialMembershipState = confirmed.membershipState;
        draft.initialPurpose = confirmed.purpose;
        draft.initialRelevance = confirmed.relevance ?? '';
        draft.initialExclusionReason = confirmed.exclusionReason ?? '';
        if (same(membershipInput(draft), operation.input)) {
          draft.membershipState = confirmed.membershipState;
          draft.purpose = confirmed.purpose;
          draft.relevance = confirmed.relevance ?? '';
          draft.exclusionReason = confirmed.exclusionReason ?? '';
        }

        // 更新本地快照
        if (this.snapshot) {
          const idx = this.snapshot.memberships.findIndex(m => m.id === record.id);
          if (idx >= 0) {
            this.snapshot.memberships[idx] = record;
          } else {
            this.snapshot.memberships.push(record);
          }
          this.snapshot.storeRevision = res.storeRevision;
        }

        // 保存成功后生成下一个操作的 requestId
        draft.requestId = generateRequestId('memb');
        this.recoveryUnconfirmed=Boolean(this.recoveryAfter);
        this.notify();
        await this.retryRecoveryCompletion();
        return true;
      } else if (res.status === 'conflict') {
        draft.pendingSave = undefined;
        // 关键规则：conflict 只让用户核对，不用最新 revision 自动覆盖！
        draft.conflictNotice = {
          current: res.current,
          message: res.message || '存在并发修改冲突，请核对后再提交',
        };
        this.notify();
        return false;
      } else {
        if (isPrewriteRejection(res)) {
          draft.pendingSave = undefined;
          draft.requestId = generateRequestId('memb');
        }
        // error 或 read_only
        const errorMsg = 'message' in res ? (res as any).message : '保存失败，可保留原请求重试';
        draft.saveError = errorMsg;
        this.notify();
        return false;
      }
    } catch (err: any) {
      draft.isSaving = false;
      draft.saveError = err?.message || '保存发生异常，请重试';
      this.notify();
      return false;
    }
  }

  public resolveMembershipConflict(
    paperVersionId: string,
    action: 'keep_draft_and_override' | 'discard_draft_load_latest'
  ): void {
    const draft = this.membershipDrafts.get(paperVersionId);
    if (!draft || !draft.conflictNotice) return;

    if (action === 'discard_draft_load_latest') {
      const cur = draft.conflictNotice.current;
      if (cur) {
        draft.membershipId = cur.id;
        draft.membershipState = cur.membershipState;
        draft.purpose = cur.purpose;
        draft.relevance = cur.relevance ?? '';
        draft.exclusionReason = cur.exclusionReason ?? '';
        draft.expectedRevision = cur.revision;
        draft.initialMembershipState = cur.membershipState;
        draft.initialPurpose = cur.purpose;
        draft.initialRelevance = cur.relevance ?? '';
        draft.initialExclusionReason = cur.exclusionReason ?? '';
      }
      draft.conflictNotice = null;
      draft.saveError = null;
      draft.requestId = generateRequestId('memb');
      this.notify();
    } else if (action === 'keep_draft_and_override') {
      // 保持用户草稿，将 expectedRevision 升级为冲突版本，清除冲突提示
      if (draft.conflictNotice.current) {
        draft.expectedRevision = draft.conflictNotice.current.revision;
        draft.membershipId = draft.conflictNotice.current.id;
      }
      // 载荷（expectedRevision）已变，沿用旧 requestId 会被服务端当作同一请求而再次冲突。
      draft.requestId = generateRequestId('memb');
      draft.conflictNotice = null;
      draft.saveError = null;
      this.notify();
    }
  }

  // ================= 目标（Goal）编辑与保存 =================

  /**
   * 新建目标草稿。
   *
   * 586 缺陷：再次点击「+ 目标」会直接覆盖上一个未保存的新目标稿。
   * 现在未保存时返回 started:false，由界面显式询问后再以 force=true 覆盖。
   */
  public startNewGoal(dossierId: string, force: boolean = false): { started: boolean; reason?: 'unsaved_draft' } {
    if (this.hasBlockingSave() || (!force && this.isDirty())) {
      return { started: false, reason: 'unsaved_draft' };
    }
    if (force) {
      this.membershipDrafts.clear();
      this.membershipContext = null;
    }
    this.goalDraft = {
      isNew: true,
      title: '',
      coreQuestion: '',
      completionCriteria: '',
      comparisonFieldsText: '',
      goalStatus: 'draft',
      dossierIds: [dossierId],
      expectedRevision: 0,
      requestId: generateRequestId('goal'),
      saveError: null,
      conflictNotice: null,
      isSaving: false,
      initialTitle: '',
      initialCoreQuestion: '',
      initialCompletionCriteria: '',
      initialComparisonFieldsText: '',
      initialGoalStatus: 'draft',
      initialDossierIds: [dossierId],
    };
    this.notify();
    return { started: true };
  }

  public updateGoalDraft(
    updates: Partial<Pick<GoalDraft, 'title' | 'coreQuestion' | 'completionCriteria' | 'comparisonFieldsText' | 'goalStatus' | 'dossierIds'>>
  ): void {
    if (!this.goalDraft) return;
    if (updates.title !== undefined) this.goalDraft.title = updates.title;
    if (updates.coreQuestion !== undefined) this.goalDraft.coreQuestion = updates.coreQuestion;
    if (updates.completionCriteria !== undefined) this.goalDraft.completionCriteria = updates.completionCriteria;
    if (updates.comparisonFieldsText !== undefined) this.goalDraft.comparisonFieldsText = updates.comparisonFieldsText;
    if (updates.goalStatus !== undefined) this.goalDraft.goalStatus = updates.goalStatus;
    if (updates.dossierIds !== undefined) this.goalDraft.dossierIds = updates.dossierIds;
    this.goalDraft.saveError = null;
    this.notify();
  }

  public async saveGoal(): Promise<boolean> {
    if (!this.goalDraft) return false;
    const draft = this.goalDraft;
    if (draft.isSaving || draft.conflictNotice) return false;

    if (!draft.pendingSave) {
      const title = draft.title.trim();
      const coreQuestion = draft.coreQuestion.trim();
      const completionCriteria = draft.completionCriteria.trim();

      if (title.length < 1 || title.length > 300) {
        draft.saveError = '目标标题长度必须在1到300字之间';
        this.notify();
        return false;
      }
      if (coreQuestion.length < 1 || coreQuestion.length > 2000) {
        draft.saveError = '核心问题必须在1到2000字之间';
        this.notify();
        return false;
      }
      if (completionCriteria.length > 2000) {
        draft.saveError = '完成条件不能超过2000字';
        this.notify();
        return false;
      }
      if (containsIllegalControlChars(draft.title) || containsIllegalControlChars(draft.coreQuestion)) {
        draft.saveError = '输入包含非法控制字符';
        this.notify();
        return false;
      }

      // 解析 comparisonFields
      const rawFields = draft.comparisonFieldsText
        .split(/[,，\n]/)
        .map(s => s.trim())
        .filter(s => s.length > 0);
      const uniqueFields = Array.from(new Set(rawFields));
      if (uniqueFields.length > 50) {
        draft.saveError = '比较维度项数不能超过50项';
        this.notify();
        return false;
      }
      for (const f of uniqueFields) {
        if (f.length < 1 || f.length > 200 || containsIllegalControlChars(f)) {
          draft.saveError = `比较维度项"${f}"不合法（需1-200字且无非法字符）`;
          this.notify();
          return false;
        }
      }

      if (draft.dossierIds.length < 1 || draft.dossierIds.length > 50) {
        draft.saveError = '必须关联1至50个有效专题';
        this.notify();
        return false;
      }

      const request: SaveResearchGoalRequest = {
        ...(draft.goalId ? {goalId: draft.goalId} : {}),
        expectedRevision: draft.expectedRevision,
        requestId: draft.requestId, // 保持原 requestId
        fields: {
          title,
          coreQuestion,
          completionCriteria,
          comparisonFields: uniqueFields,
          goalStatus: draft.goalStatus,
          dossierIds: draft.dossierIds,
        },
      };
      const checked = SaveResearchGoalSchema.safeParse(request);
      if (!checked.success) {
        draft.saveError = `目标输入不符合保存契约：${checked.error.issues[0]?.message ?? '请检查字段'}`;
        this.notify();
        return false;
      }
      draft.pendingSave = { request: copy(checked.data), input: goalInput(draft) };
    }
    const operation = draft.pendingSave;
    draft.isSaving = true;
    draft.saveError = null;
    this.notify();

    try {
      if(this.recoveryBefore&&!await this.confirmRecoveryBeforeWrite()){draft.isSaving=false;draft.saveError='恢复稿尚未确认写盘，未发送正式提交；请重试恢复稿操作。';this.notify();return false;}
      const res = await this.api.saveResearchGoal(copy(operation.request));
      draft.isSaving = false;

      if (res.status === 'saved' || res.status === 'already_applied') {
        const record = res.record;
        const advanced = record.revision !== operation.request.expectedRevision + 1;
        const confirmed = advanced ? { ...record, ...operation.request.fields, revision: operation.request.expectedRevision + 1 } : record;
        draft.pendingSave = undefined;
        draft.goalId = record.id;
        draft.isNew = false;
        draft.expectedRevision = confirmed.revision;
        draft.conflictNotice = advanced ? { current: record, message: '上次提交已确认，但其他窗口随后又有修改；请核对后明确处置新稿。' } : null;
        draft.saveError = null;

        const unchanged = same(goalInput(draft), operation.input);
        if (unchanged) {
          draft.title = confirmed.title;
          draft.coreQuestion = confirmed.coreQuestion;
          draft.completionCriteria = confirmed.completionCriteria;
          draft.comparisonFieldsText = confirmed.comparisonFields.join(', ');
          draft.goalStatus = confirmed.goalStatus;
          draft.dossierIds = [...confirmed.dossierIds];
        }
        draft.initialTitle = confirmed.title;
        draft.initialCoreQuestion = confirmed.coreQuestion;
        draft.initialCompletionCriteria = confirmed.completionCriteria;
        draft.initialComparisonFieldsText = confirmed.comparisonFields.join(', ');
        draft.initialGoalStatus = confirmed.goalStatus;
        draft.initialDossierIds = [...confirmed.dossierIds];

        if (this.snapshot) {
          const idx = this.snapshot.goals.findIndex(g => g.id === record.id);
          if (idx >= 0) {
            this.snapshot.goals[idx] = record;
          } else {
            this.snapshot.goals.push(record);
          }
          this.snapshot.storeRevision = res.storeRevision;
        }

        // 只对新建成功执行初次选择；编辑现有目标不擅自改换专题上下文。
        if (!operation.request.goalId || !this.selection) {
          const targetDossierId = record.dossierIds[0];
          this.selection = { dossierId: targetDossierId, goalId: record.id };
          this.onSelectionChangeCallback?.(this.selection);
        }
        this.syncMembershipDrafts();

        draft.requestId = generateRequestId('goal');
        this.recoveryUnconfirmed=Boolean(this.recoveryAfter);
        this.notify();
        await this.retryRecoveryCompletion();
        return true;
      } else if (res.status === 'conflict') {
        draft.pendingSave = undefined;
        draft.conflictNotice = {
          current: res.current,
          message: res.message || '目标存在并发修改冲突',
        };
        this.notify();
        return false;
      } else {
        if (isPrewriteRejection(res)) {
          draft.pendingSave = undefined;
          draft.requestId = generateRequestId('goal');
        }
        const errorMsg = 'message' in res ? (res as any).message : '保存目标失败，可保留原请求重试';
        draft.saveError = errorMsg;
        this.notify();
        return false;
      }
    } catch (err: any) {
      draft.isSaving = false;
      draft.saveError = err?.message || '保存目标发生网络/系统异常';
      this.notify();
      return false;
    }
  }

  public resolveGoalConflict(action: 'keep_draft_and_override' | 'discard_draft_load_latest'): void {
    if (!this.goalDraft || !this.goalDraft.conflictNotice) return;
    const cur = this.goalDraft.conflictNotice.current;

    if (action === 'discard_draft_load_latest') {
      if (cur) {
        this.goalDraft.title = cur.title;
        this.goalDraft.coreQuestion = cur.coreQuestion;
        this.goalDraft.completionCriteria = cur.completionCriteria;
        this.goalDraft.comparisonFieldsText = cur.comparisonFields.join(', ');
        this.goalDraft.goalStatus = cur.goalStatus;
        this.goalDraft.dossierIds = [...cur.dossierIds];
        this.goalDraft.expectedRevision = cur.revision;

        this.goalDraft.initialTitle = cur.title;
        this.goalDraft.initialCoreQuestion = cur.coreQuestion;
        this.goalDraft.initialCompletionCriteria = cur.completionCriteria;
        this.goalDraft.initialComparisonFieldsText = cur.comparisonFields.join(', ');
        this.goalDraft.initialGoalStatus = cur.goalStatus;
        this.goalDraft.initialDossierIds = [...cur.dossierIds];
      }
      this.goalDraft.conflictNotice = null;
      this.goalDraft.saveError = null;
      this.goalDraft.requestId = generateRequestId('goal');
      this.notify();
    } else if (action === 'keep_draft_and_override') {
      if (cur) {
        this.goalDraft.expectedRevision = cur.revision;
      }
      // 同成员分支：基准改变后必须换 requestId。
      this.goalDraft.requestId = generateRequestId('goal');
      this.goalDraft.conflictNotice = null;
      this.goalDraft.saveError = null;
      this.notify();
    }
  }

  // ================= 专题（Dossier）编辑与保存 =================

  /** 新建专题草稿；未保存时不静默覆盖（同 startNewGoal）。 */
  public startNewDossier(force: boolean = false): { started: boolean; reason?: 'unsaved_draft' } {
    if (this.hasBlockingSave() || (!force && this.dossierDraft && ResearchGoalsSession.isDossierDraftDirty(this.dossierDraft))) {
      return { started: false, reason: 'unsaved_draft' };
    }
    this.dossierDraft = {
      isNew: true,
      title: '',
      description: '',
      expectedRevision: 0,
      requestId: generateRequestId('dos'),
      saveError: null,
      conflictNotice: null,
      isSaving: false,
      initialTitle: '',
      initialDescription: '',
    };
    this.notify();
    return { started: true };
  }

  public updateDossierDraft(updates: Partial<Pick<DossierDraft, 'title' | 'description'>>): void {
    if (!this.dossierDraft) return;
    if (updates.title !== undefined) this.dossierDraft.title = updates.title;
    if (updates.description !== undefined) this.dossierDraft.description = updates.description;
    this.dossierDraft.saveError = null;
    this.notify();
  }

  /**
   * 处置专题保存冲突。
   * 586 缺陷：专题冲突此前没有任何出口，用户只能取消草稿。
   */
  public resolveDossierConflict(action: 'keep_draft_and_override' | 'discard_draft_load_latest'): void {
    if (!this.dossierDraft || !this.dossierDraft.conflictNotice) return;
    const cur = this.dossierDraft.conflictNotice.current;

    if (action === 'discard_draft_load_latest' && cur) {
      this.dossierDraft.dossierId = cur.id;
      this.dossierDraft.isNew = false;
      this.dossierDraft.title = cur.title;
      this.dossierDraft.description = cur.description;
      this.dossierDraft.expectedRevision = cur.revision;
      this.dossierDraft.initialTitle = cur.title;
      this.dossierDraft.initialDescription = cur.description;
    } else if (action === 'keep_draft_and_override' && cur) {
      // 保留本地文本，基准升级到远端最新，再提交就变成一次有意的覆盖。
      this.dossierDraft.dossierId = cur.id;
      this.dossierDraft.isNew = false;
      this.dossierDraft.expectedRevision = cur.revision;
    }
    // 载荷已变，必须换 requestId，否则重试会被当作同一请求再次冲突。
    this.dossierDraft.requestId = generateRequestId('dos');
    this.dossierDraft.conflictNotice = null;
    this.dossierDraft.saveError = null;
    this.notify();
  }

  public cancelDossierDraft(): void {
    if(this.recoveryUnconfirmed)return;
    if (this.dossierDraft && (this.dossierDraft.isSaving || this.dossierDraft.pendingSave || this.dossierDraft.conflictNotice)) return;
    this.dossierDraft = null;
    this.notify();
  }

  public async saveDossier(): Promise<boolean> {
    if (!this.dossierDraft) return false;
    const draft = this.dossierDraft;
    // 重复点击保存：同一请求仍在飞行中，直接忽略，避免第二次回执覆盖状态。
    if (draft.isSaving || draft.conflictNotice) return false;

    if (!draft.pendingSave) {
      const title = draft.title.trim();
      const description = draft.description.trim();

      if (title.length < 1 || title.length > 300) {
        draft.saveError = '专题标题长度必须在1到300字之间';
        this.notify();
        return false;
      }
      if (description.length > 2000) {
        draft.saveError = '专题描述不能超过2000字';
        this.notify();
        return false;
      }
      if (containsIllegalControlChars(draft.title) || containsIllegalControlChars(draft.description)) {
        draft.saveError = '输入包含非法控制字符';
        this.notify();
        return false;
      }

      const request: SaveDossierRequest = {
        ...(draft.dossierId ? {dossierId: draft.dossierId} : {}),
        expectedRevision: draft.expectedRevision,
        requestId: draft.requestId,
        fields: {
          title,
          description,
        },
      };
      const checked = SaveDossierSchema.safeParse(request);
      if (!checked.success) {
        draft.saveError = `专题输入不符合保存契约：${checked.error.issues[0]?.message ?? '请检查字段'}`;
        this.notify();
        return false;
      }
      draft.pendingSave = { request: copy(checked.data), input: dossierInput(draft) };
    }
    const operation = draft.pendingSave;
    draft.isSaving = true;
    draft.saveError = null;
    this.notify();

    try {
      if(this.recoveryBefore&&!await this.confirmRecoveryBeforeWrite()){draft.isSaving=false;draft.saveError='恢复稿尚未确认写盘，未发送正式提交；请重试恢复稿操作。';this.notify();return false;}
      const res = await this.api.saveResearchDossier(copy(operation.request));
      draft.isSaving = false;

      if (res.status === 'saved' || res.status === 'already_applied') {
        const record = res.record;
        const advanced = record.revision !== operation.request.expectedRevision + 1;
        const confirmed = advanced ? { ...record, ...operation.request.fields, revision: operation.request.expectedRevision + 1 } : record;
        draft.pendingSave = undefined;
        if (this.snapshot) {
          const idx = this.snapshot.dossiers.findIndex(d => d.id === record.id);
          if (idx >= 0) {
            this.snapshot.dossiers[idx] = record;
          } else {
            this.snapshot.dossiers.push(record);
          }
          this.snapshot.storeRevision = res.storeRevision;
        }

        draft.dossierId = record.id;
        draft.isNew = false;
        draft.expectedRevision = confirmed.revision;
        draft.conflictNotice = advanced ? { current: record, message: '上次提交已确认，但其他窗口随后又有修改；请核对后明确处置新稿。' } : null;
        draft.saveError = null;
        draft.initialTitle = confirmed.title;
        draft.initialDescription = confirmed.description;

        const unchanged = same(dossierInput(draft), operation.input);
        if (unchanged && !advanced) {
          // 提交期间没有新输入：草稿已完整落库，关闭编辑态。
          this.dossierDraft = null;
        } else {
          // 提交期间用户仍在输入：保留新文本，只把基准推进到刚保存的版本，
          // 并换一个 requestId —— 沿用旧 id 会让下一次保存被当成同一请求。
          draft.requestId = generateRequestId('dos');
        }
        this.recoveryUnconfirmed=Boolean(this.recoveryAfter);
        this.notify();
        await this.retryRecoveryCompletion();
        return true;
      } else if (res.status === 'conflict') {
        draft.pendingSave = undefined;
        draft.conflictNotice = {
          current: res.current,
          message: res.message || '专题存在并发修改冲突',
        };
        this.notify();
        return false;
      } else {
        if (isPrewriteRejection(res)) {
          draft.pendingSave = undefined;
          draft.requestId = generateRequestId('dos');
        }
        const errorMsg = 'message' in res ? (res as any).message : '保存专题失败，可保留原请求重试';
        draft.saveError = errorMsg;
        this.notify();
        return false;
      }
    } catch (err: any) {
      draft.isSaving = false;
      draft.saveError = err?.message || '保存专题发生网络/系统异常';
      this.notify();
      return false;
    }
  }
}

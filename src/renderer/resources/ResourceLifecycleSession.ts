/** 2026-10-23: one explicit lifecycle request survives sidebar and selection changes. */
import {assertJson} from '../../shared/workspace';
import {LocalReadTimeout,withLocalReadDeadline} from '../async/local-read-deadline';
import {REFERENCE_SOURCES} from '../../shared/resource-reference-api';
import {
  ResourceLifecyclePreviewSchema, ResourceLifecycleProposalSchema, ResourceLifecycleConfirmSchema,
  type ResourceLifecycleApi, type ResourceLifecycleConfirmation,
  type ResourceLifecyclePreview, type ResourceLifecycleResult,
} from '../../shared/resource-lifecycle-api';

type Preview = Extract<ResourceLifecyclePreview, {status:'preview'}>;
type Success = Extract<ResourceLifecycleResult, {receipt:unknown}>;
export type ResourceLifecyclePhase = 'idle'|'previewing'|'preview'|'preparing'|'submitting'|'uncertain'|'done'|'conflict'|'error';
export interface ResourceLifecycleSessionSnapshot {
  phase:ResourceLifecyclePhase;
  preview:Preview|null;
  pending:ResourceLifecycleConfirmation|null;
  result:Success|null;
  message:string;
}
const copy = <T,>(value:T):T => structuredClone(value);
function freeze<T>(value:T):T {
  if(value && typeof value === 'object' && !Object.isFrozen(value)) {
    for(const entry of Object.values(value)) freeze(entry);
    Object.freeze(value);
  }
  return value;
}
const initial = ():ResourceLifecycleSessionSnapshot => ({phase:'idle',preview:null,pending:null,result:null,message:''});
const validRevision = (value:unknown):value is number => Number.isSafeInteger(value) && (value as number)>0;
const record = (value:unknown):value is Record<string, any> => value!==null && typeof value==='object' && !Array.isArray(value);
const failure = (value:unknown):value is {status:'error'|'conflict';code:string;message:string} =>
  record(value) && ['error','conflict'].includes(value.status) && typeof value.code==='string' && typeof value.message==='string';
const useShape = (value:unknown):boolean => record(value) &&
  ['canonical','view','draft','recovery','external_task'].includes(value.category) &&
  ['ownerId','ownerTitle','ownerType','ownerState','field'].every(key=>typeof value[key]==='string') && typeof value.frozen==='boolean';
const blockerShape = (value:unknown):boolean => record(value) && typeof value.code==='string' && value.code.length>0 &&
  typeof value.resourceId==='string' && (value.use===undefined || useShape(value.use));
const coverageShape = (value:unknown):boolean => record(value) &&
  (REFERENCE_SOURCES as readonly string[]).includes(value.source) &&
  ['checked','missing','incomplete'].includes(value.status) && (value.reason===undefined || typeof value.reason==='string');

/** Only explicit confirmation/retry submits a lifecycle command. Recovery hooks
 * persist its exact identity; loading a journal never submits automatically. */
export class ResourceLifecycleSession {
  private state:ResourceLifecycleSessionSnapshot=freeze(initial());
  private listeners=new Set<()=>void>();
  private epoch=0;
  private owner:string|null=null;
  private inFlight=false;
  private expectedEntityType:string|null=null;
  constructor(private readonly api:ResourceLifecycleApi,private hooks?:{canPrepare?:(preview:Preview)=>boolean;prepare?:(preview:Preview)=>Promise<ResourceLifecyclePreview>;beforeConfirm?:(preview:Preview,request:ResourceLifecycleConfirmation)=>Promise<boolean>;settled?:(request:ResourceLifecycleConfirmation,applied:boolean)=>Promise<void>}) {}
  getSnapshot=()=>this.state;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
  private set(patch:Partial<ResourceLifecycleSessionSnapshot>) {
    this.state=freeze({...this.state,...patch});
    for(const listener of this.listeners) listener();
  }
  get leaving() {return this.owner!==null;}
  prepareLeave() {return !['previewing','preparing','submitting','uncertain'].includes(this.state.phase);}
  beginLeave(owner:string) {
    if(this.owner!==null || !owner || !this.prepareLeave()) return false;
    this.owner=owner;this.set({});return true;
  }
  cancelLeave(owner:string) {if(this.owner===owner){this.owner=null;this.set({});}}
  reset():boolean {
    if(this.owner!==null || ['preparing','submitting','uncertain'].includes(this.state.phase)) return false;
    this.epoch++;this.set(initial());return true;
  }
  invalidate():void {
    // A refresh can invalidate a read-only preview, never an already-sent request.
    if(['preparing','submitting','uncertain'].includes(this.state.phase)) return;
    this.epoch++;
    this.set({preview:null,...(this.state.phase==='done'?{}:{phase:'idle' as const,result:null,message:''})});
  }
  private checkedPreview(raw:ResourceLifecyclePreview,resourceId:string,targetLifecycle:'active'|'archived'|'deleted'):Preview {
    const p=copy(raw);
    if(p.status!=='preview' || !record(p.resource) || !record(p.proposal) ||
      !ResourceLifecycleProposalSchema.safeParse(p.proposal).success ||
      p.resource.id!==resourceId || p.targetLifecycle!==targetLifecycle || p.proposal.resourceId!==resourceId || p.proposal.targetLifecycle!==targetLifecycle ||
      !validRevision(p.resource.revision) || p.proposal.expectedResourceRevision!==p.resource.revision ||
      !validRevision(p.revision) || p.proposal.expectedStoreRevision!==p.revision ||
      p.proposal.observationSha256!==p.observationSha256 || typeof p.resource.type!=='string' || !p.resource.type ||
      typeof p.resource.title!=='string' || !['active','archived','deleted'].includes(p.resource.lifecycle) ||
      typeof p.complete!=='boolean' || typeof p.canApply!=='boolean' ||
      !Array.isArray(p.blockers) || !p.blockers.every(blockerShape) || !Array.isArray(p.retainedUses) || !p.retainedUses.every(useShape) ||
      !Array.isArray(p.coverage) || !p.coverage.every(coverageShape)) throw Error('Lifecycle preview identity mismatch');
    const members=(v:unknown)=>Array.isArray(v)&&v.length<=4096&&v.every(r=>record(r)&&typeof r.id==='string'&&typeof r.type==='string'&&typeof r.title==='string'&&validRevision(r.revision)&&['active','archived','deleted'].includes(r.lifecycle));
    if(p.relatedResources!==undefined&&!members(p.relatedResources)||p.retainedResources!==undefined&&!members(p.retainedResources))throw Error('invalid resource scope');
    if(JSON.stringify((p.proposal.relatedResources??[]).map(r=>[r.id,r.revision]))!==JSON.stringify((p.relatedResources??[]).map(r=>[r.id,r.revision])))throw Error('proposal scope mismatch');
    return p;
  }
  canPrepareCurrent(){const p=this.state.preview;return this.state.phase==='preview'&&!!p&&!!this.hooks?.prepare&&!!this.hooks?.canPrepare?.(p);}
  canConfirm(){const p=this.state.preview;return this.owner===null&&this.state.phase==='preview'&&!!p&&p.complete&&p.coverage.every(c=>c.status!=='incomplete')&&(p.canApply&&!p.blockers.length||this.canPrepareCurrent());}
  async preview(resourceId:string,targetLifecycle:'active'|'archived'|'deleted') {
    if(this.owner!==null || ['previewing','preparing','submitting','uncertain'].includes(this.state.phase)) return;
    const parsed=ResourceLifecyclePreviewSchema.safeParse({resourceId,targetLifecycle});
    if(!parsed.success){this.set({phase:'error',preview:null,pending:null,result:null,message:'请选择有效资料和明确的回收或还原目标。'});return;}
    const epoch=++this.epoch;
    this.set({phase:'previewing',preview:null,pending:null,result:null,message:'正在检查资料使用位置…'});
    try {
      const raw=await withLocalReadDeadline(()=>this.api.previewResourceLifecycle(copy(parsed.data)));
      if(epoch!==this.epoch)return;
      assertJson(raw);
      if(failure(raw)){this.set({phase:raw.status,preview:null,message:raw.message});return;}
      const p=this.checkedPreview(raw,resourceId,targetLifecycle);
      this.expectedEntityType=p.resource.type;
      this.set({phase:'preview',preview:p,message:p.canApply&&p.complete&&!p.blockers.length?'请核对影响范围，再明确确认本次操作。':'当前条件不允许确认，请先处理列出的阻塞或重新检查。'});
    } catch(error) {
      if(epoch===this.epoch)this.set({phase:'error',preview:null,message:error instanceof LocalReadTimeout
        ?'资料检查读取超时，请重新检查；尚未提交回收或还原。'
        :'资料检查尚未确认，请重新检查；尚未提交回收或还原。'});
    }
  }
  async confirm() {
    if(this.owner!==null || this.state.phase!=='preview' || !this.state.preview) return;
    let p=this.state.preview;
    if(!this.canConfirm())return;
    if(!p.canApply||p.blockers.length){
      const consent=(v:Preview)=>JSON.stringify([v.resource.id,v.resource.type,v.resource.revision,v.resource.lifecycle,v.targetLifecycle,(v.relatedResources??[]).map(r=>[r.id,r.type,r.revision,r.lifecycle]),(v.retainedResources??[]).map(r=>[r.id,r.type,r.revision,r.lifecycle])]),original=consent(p);
      this.set({phase:'preparing',message:'正在保存相关窗口并重新检查同一回收范围…'});
      try{const raw=await this.hooks!.prepare!(copy(p));assertJson(raw);if(failure(raw)){this.set({phase:raw.status,message:raw.message});return;}const next=this.checkedPreview(raw,p.resource.id,p.targetLifecycle);this.expectedEntityType=next.resource.type;if(consent(next)!==original||!next.canApply||!next.complete||next.blockers.length){this.set({phase:'preview',preview:next,message:'保存期间影响范围或条件发生变化，尚未回收。请核对更新后的范围再确认。'});return;}p=next;}catch{this.set({phase:'error',message:'相关窗口保存或回收范围尚未确认，未提交回收；恢复记录保留。'});return;}
    }
    const request={...ResourceLifecycleProposalSchema.parse(p.proposal),confirmed:true as const};
    this.set({phase:'submitting',pending:copy(request),result:null});
    try{if(this.hooks?.beforeConfirm&&!await this.hooks.beforeConfirm(p,copy(request))){this.set({phase:'error',pending:null,message:'回收前窗口或原请求尚未确认保存，未提交回收。请先处理回收中断恢复记录。'});return;}}catch{this.set({phase:'error',pending:null,message:'恢复记录尚未确认，未提交回收。原资料保持。'});return;}
    await this.execute();
  }
  resumePending(raw:ResourceLifecycleConfirmation,resourceType:string):boolean{
    if(this.owner!==null||!['idle','done','error','conflict'].includes(this.state.phase))return false;
    const parsed=ResourceLifecycleConfirmSchema.safeParse(raw);if(!parsed.success||!resourceType||resourceType.length>80)return false;
    this.epoch++;this.expectedEntityType=resourceType;this.set({phase:'uncertain',preview:null,pending:copy(parsed.data),result:null,message:'已载入先前明确确认的原请求。请点击重试核对结果；尚未重新提交。'});return true;
  }
  async retry() {
    if(this.owner!==null || this.state.phase!=='uncertain' || !this.state.pending)return;
    await this.execute();
  }
  private async validReceipt(result:Success, request:ResourceLifecycleConfirmation):Promise<boolean> {
    const r=result.receipt, entity=result.resource;
    if(!record(r) || !record(entity) || r.status!=='applied' || r.error_code!==null ||
      r.base_revision!==request.expectedStoreRevision || !/^c_[a-f0-9]{32}$/.test(r.commit_id??'') ||
      typeof r.next_action!=='string' || !r.next_action || !Array.isArray(r.affected_entity_ids) || JSON.stringify(r.affected_entity_ids)!==JSON.stringify([request.resourceId,...(request.relatedResources??[]).map(ref=>ref.id)]) ||
      entity.id!==request.resourceId || entity.lifecycle!==request.targetLifecycle || entity.revision!==request.expectedResourceRevision+1 ||
      !validRevision(entity.revision) || entity.entity_type!==this.expectedEntityType)return false;
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('resource-lifecycle@1:'+request.requestId));
    const key='rlc_'+Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    return r.idempotency_key===key;
  }
  private async execute() {
    const request=this.state.pending;
    if(!request || this.inFlight)return;
    this.inFlight=true;
    this.set({phase:'submitting',message:'正在提交已确认的回收或还原…'});
    try {
      const raw=await this.api.applyResourceLifecycle(copy(request));
      assertJson(raw);
      if(record(raw) && (raw.status==='applied' || raw.status==='already_applied')) {
        const result=copy(raw) as Success;
        if(!await this.validReceipt(result,request))throw Error('Lifecycle receipt identity mismatch');
        try{await this.hooks?.settled?.(copy(request),true);}catch{/* Receipt is already authoritative. Recovery journal remains pending. */}
        this.set({phase:'done',pending:null,result,message:'操作已确认保存，原件、正文与历史保留。'});
      } else if(failure(raw) && raw.status==='conflict') {
        try{await this.hooks?.settled?.(copy(request),false);}catch{/* Keep durable original request for explicit review. */}
        this.set({phase:'conflict',preview:null,pending:null,result:null,message:raw.message+' 请重新检查后再明确确认。'});
      } else {
        this.set({phase:'uncertain',result:null,message:(failure(raw)?raw.message+' ':'')+'操作回执尚未确认；原请求已保留，请用同一请求重试后再离开。'});
      }
    } catch {
      this.set({phase:'uncertain',result:null,message:'操作回执尚未确认；原请求已保留，请用同一请求重试，避免重复操作。'});
    } finally {this.inFlight=false;}
  }
}

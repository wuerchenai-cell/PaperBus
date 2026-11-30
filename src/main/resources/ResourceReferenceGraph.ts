import {noteLinkTarget} from '../../domain/notes/note-cross-links';
import {HISTORY_RESTORE_FIELD,DRAFT_RECYCLE_FIELD,HistoryRestoreMarkerSchema,DraftRecycleMarkerSchema} from '../../shared/note-draft-metadata';
import {DRAFT_TRASH_FIELD,draftTrashOf} from '../../shared/draft-trash';
import{ReadingResumeTokenSchema}from'../../shared/reading-continuity';
import{PackageMapReadingSchema}from'../../shared/package-map-reading';
import{hasProtectedNoteContent}from'../../domain/notes/node-registry';
import {WorkbenchUiEnvelopeSchema} from '../../shared/workbench-ui-api';
import {DeletionRecoveryEnvelopeSchema} from '../../shared/deletion-recovery-api';
import {HtmlReadingReturnSchema} from '../../shared/html-reading-return';
import {isValidEntityId} from '../../shared/domain';
import {assertJson,IdSchema,RectSchema,NoteLocalStateSchema,ComputeLocalStateSchema,ChartLocalStateSchema,TensorCheckLocalStateSchema} from '../../shared/workspace';
import {readTensorDraft} from '../../shared/tensor-form';
import {SaveTensorCheckSchema} from '../../shared/tensor-check-api';
import {ChartFormDraftSchema} from '../../shared/chart-form-draft';
import {ComputeFormDraftSchema} from '../../shared/compute-form-draft';
import {SourceAnchorSchema} from '../../shared/evidence-api';
import type {ReferenceResource,ResourceUse,ReferenceSource} from '../../shared/resource-reference-api';
import schema from '../../shared/schemas/entities.schema.json';
import {entityValidator} from '../store/EntityValidator';
import {parseRecoveryKey} from '../../shared/parse-recovery-api';
import {ProposalViewDraftSchema} from '../../shared/proposal-view-draft';
import {ExperimentFormDraftSchema} from '../../shared/experiment-form-draft';
import {ProposalJournalSchema,type ProposalDocument} from '../../shared/proposal-api';
import {proposalContract} from '../proposals/ProposalContract';
import proposalSchema from '../../shared/schemas/proposal.schema.json';
import {parseExperimentJournal} from '../experiments/ExperimentJournal';
import {assertCatalogLinks,parseCatalogRecord} from '../reading-packages/ReadingPackageLinks';
const valid=entityValidator(schema);
const validProposal=proposalContract(proposalSchema).validate;
const scalar=new Set(['symbol_id','left_symbol_id','right_symbol_id','selected_symbol_id','mapping_left','mapping_right','paper_id','paper_version_id','asset_id','source_asset_id','annotation_id','evidence_id','note_id','goal_id','dossier_id','entity_id','workspace_id','canvas_id','model_id','implementation_id','membership_id','left_membership_id','right_membership_id','active_view_id','focused_panel_id','map_resource_id','map_id','artifact_id','import_id','package_id','entityId','dossierId','goalId','paperVersionId','membershipId','leftMembershipId','rightMembershipId']);
const lists=new Set(['paper_version_ids','evidence_ids','claim_ids','dossier_ids','view_ids','source_entity_ids','source_evidence_ids','selected_entity_ids','evidenceIds','dossierIds','pairEvidenceIds']);
const localKeys=new Set(['pdf_hover_definitions','reading_resume_token','page_title','page_title_url','package_map_reading','reading_return','reading_font_size','note_presentation','uncollapsed_rect','browser_panel_fraction','group_id','group_title','group_color','group_collapsed','image_scale','fit_mode','symbol_tab','selected_symbol_id','mapping_left','mapping_right','page_index','pdf_scale','pdf_fit_mode','pdf_spread','pdf_cover_separate','scroll_left','scroll_top','mode','selection','focus_return_view_id','focus_return_presentation','draft_ref','url','session_policy','partition_ref','content_scale','selected_entity_ids','task_id','selected_result_id','html_title','reading_notes','compare_notes','comparison_tab','reading_map','legacy_reading_map','map_resource','research_context','source_jump','source_highlight','map_viewport','map_viewport_initialized','pdf_layout_mode','pdf_page_offset']);
const tensorKeys=new Set(['active_tab','selected_check_id','paper_version_id','draft']);
const chartKeys=new Set(['selected_paper_version_id','pick_mode','form_draft']);
const computeKeys=new Set(['template_id','parameters','variant_label','selected_run_ids','form_draft']);
const proposalKeys=new Set(['selected_candidate_id','show_history','review_draft']);
const experimentKeys=new Set(['selected_task_id','form_draft']);
const names:Record<string,string>={reading_package_import:'资料包导入来源',reading_package:'资料包',symbol:'符号',symbol_mapping:'符号映射',symbol_cognition:'符号自评',paper:'论文',paper_version:'文献版本',asset:'原件或阅读副本',note:'笔记',evidence:'摘录',annotation:'个人批注',paper_map:'思维导图',paper_html:'交互式阅读',paper_artifact:'阅读成果',goal:'研究目标',dossier:'课题',comparison_matrix:'比较表',membership:'文献用途',claim:'论点',insight:'见解',workspace:'工作区',view:'窗口',canvas_node_view:'画布节点',model:'模型',implementation:'实现',run:'实验记录',deliverable:'交付物'};
export type ReferenceSidecar={source:Exclude<ReferenceSource,'canonical'>;value:any};
export interface ReferenceGraph{resources:ReferenceResource[];uses:Map<string,ResourceUse[]>;issues:{source:ReferenceSource;reason:string}[]}
/** Only declared structural fields count; prose, local node IDs and request IDs never count. */
export function analyzeResourceReferences(entities:Record<string,any>,sidecars:ReferenceSidecar[]):ReferenceGraph{
 const resources:ReferenceResource[]=[],uses=new Map<string,ResourceUse[]>(),issues:ReferenceGraph['issues']=[],seen=new Set<string>();
 const issue=(source:ReferenceSource,reason:string)=>{if(!issues.some(i=>i.source===source&&i.reason===reason))issues.push({source,reason});};
 const own=(v:any,keys:string[],source:ReferenceSource)=>{if(v===null||v===undefined)return;if(typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))issue(source,'存在未解释的工作记录字段');};
 const array=(v:any,source:ReferenceSource):any[]=>{if(Array.isArray(v))return v;if(v!==undefined)issue(source,'工具状态包含未识别的列表格式');return[];};
 function geometry(doc:any,source:ReferenceSource){own(doc.viewport,['x','y','zoom'],source);const dock=(v:any,depth=0)=>{if(!v)return;if(depth>16){issue(source,'布局超过解释深度');return;}own(v,v.kind==='split'?['kind','axis','ratio','first','second']:['kind','view_ids','active_view_id'],source);if(v.kind==='split'){dock(v.first,depth+1);dock(v.second,depth+1);}};dock(doc.dock_layout);}
 function localShapes(v:any,source:ReferenceSource,tool?:string){
  if(v&&typeof v==='object'&&Object.hasOwn(v,'reading_resume_token')&&(tool!=='pdf'||!ReadingResumeTokenSchema.safeParse(v.reading_resume_token).success))issue(source,'原文续读位置尚未完整解释');
  if(v&&typeof v==='object'&&Object.hasOwn(v,'reading_return')&&(tool!=='html'||!HtmlReadingReturnSchema.safeParse(v.reading_return).success))issue(source,'HTML返回阅读位置来自未知版本或身份不完整');
  if(!v||typeof v!=='object')return;if(v.uncollapsed_rect!==undefined&&!RectSchema.safeParse(v.uncollapsed_rect).success)issue(source,'分组展开尺寸尚未完整解释');
  if(['group_id','group_title','group_color'].some(k=>Object.hasOwn(v,k)&&(typeof v[k]!=='string'||v[k].length>500))||Object.hasOwn(v,'group_collapsed')&&typeof v.group_collapsed!=='boolean')issue(source,'分组显示状态尚未完整解释');
  if(tool==='compute'){
   if(!ComputeLocalStateSchema.safeParse(v).success)issue(source,'计算窗口状态尚未完整解释');
   if(v.form_draft!=null&&!ComputeFormDraftSchema.safeParse(v.form_draft).success)issue(source,'计算输入恢复格式尚未完整解释');
  }
  if(tool==='chart'){
   if(!ChartLocalStateSchema.safeParse(v).success)issue(source,'图表窗口状态尚未完整解释');
   if(v.form_draft!=null){
    const parsed=ChartFormDraftSchema.safeParse(v.form_draft);
    if(!parsed.success)issue(source,'图表取数恢复格式尚未完整解释');
    else{
     const d=parsed.data;
     if(d.source&&(d.source.paper_version_id!==v.selected_paper_version_id||d.source.page_index!==v.page_index))issue(source,'图表取数恢复来源与窗口不一致');
     if(d.pending?.recordId!==undefined&&!IdSchema.safeParse(d.pending.recordId).success)issue(source,'图表待确认记录标识尚未解释');
    }
   }
  }
  if(tool==='tensor_check'){
   if(!TensorCheckLocalStateSchema.safeParse(v).success)issue(source,'张量窗口状态尚未完整解释');
   const decoded=readTensorDraft(v.draft);
   if(decoded.kind!=='absent'){
    if(decoded.kind!=='ok'||decoded.originVersion!==2)issue(source,'张量恢复稿格式尚未完整解释');
    else{
     if(decoded.draft.source.paperVersionId!==(v.paper_version_id??''))issue(source,'张量恢复来源与窗口不一致');
     if(decoded.draft.pendingCheck&&!SaveTensorCheckSchema.safeParse(decoded.draft.pendingCheck).success)issue(source,'张量待确认记录尚未完整解释');
    }
   }
  }
  if(tool==='proposal'){
   if(v.selected_candidate_id!=null&&(typeof v.selected_candidate_id!=='string'||!/^prc_[a-f0-9]{32}$/.test(v.selected_candidate_id)))issue(source,'提案窗口选择标识尚未解释');
   if(v.show_history!==undefined&&typeof v.show_history!=='boolean')issue(source,'提案历史显示状态尚未解释');
   if(v.review_draft!=null&&!ProposalViewDraftSchema.safeParse(v.review_draft).success)issue(source,'提案审阅恢复格式尚未完整解释');
  }
  if(tool==='experiment'){
   if(v.selected_task_id!=null&&v.selected_task_id!==''&&(typeof v.selected_task_id!=='string'||!/^exp_[a-f0-9]{24}$/.test(v.selected_task_id)))issue(source,'实验窗口任务标识尚未解释');
   if(v.form_draft!=null){const p=ExperimentFormDraftSchema.safeParse(v.form_draft);if(!p.success||p.data.values.paperId!==''&&!IdSchema.safeParse(p.data.values.paperId).success)issue(source,'实验表单恢复格式尚未完整解释');}
  }
  // Existing presentation hints contain no resource identities. Recognize only
  // their bounded scalar values; opaque/future shapes still block recycling.
  for(const [key,values]of Object.entries({pdf_fit_mode:['width','manual'],pdf_spread:['single','facing'],pdf_layout_mode:['continuous','single','spread'],focus_return_presentation:['canvas','docked']}))if(Object.hasOwn(v,key)&&!values.includes(v[key]))issue(source,'阅读显示状态包含未解释的值');
  if(Object.hasOwn(v,'pdf_cover_separate')&&typeof v.pdf_cover_separate!=='boolean')issue(source,'PDF封面显示状态未解释');
  function binding(b:any,paper:boolean){if(!b||typeof b!=='object'||Array.isArray(b)||!IdSchema.safeParse(b.note_id).success||!IdSchema.safeParse(b.view_id).success||!NoteLocalStateSchema.safeParse(b.local_state).success||(paper&&(!IdSchema.safeParse(b.paper_version_id).success||!/^[a-f0-9]{64}$/.test(b.asset_sha256))))issue(source,'笔记绑定尚未完整解释');own(b,['note_id','view_id','paper_version_id','asset_sha256','local_state','artifact_id'],source);localShapes(b?.local_state,source);}
  if(v.reading_notes!==undefined){own(v.reading_notes,['skim','deep'],source);if(v.reading_notes&&typeof v.reading_notes==='object')for(const b of Object.values(v.reading_notes))binding(b,true);}
  if(v.compare_notes!==undefined){const c=v.compare_notes;own(c,['version','brief','papers'],source);if(c&&typeof c==='object'){if(c.brief)binding(c.brief,false);if(c.papers&&typeof c.papers==='object'&&!Array.isArray(c.papers))for(const b of Object.values(c.papers))binding(b,true);else if(c.papers!==undefined)issue(source,'比较笔记容器尚未解释');}}
  for(const key of['reading_map','legacy_reading_map']){const m=v[key];if(!m)continue;own(m,m.version===2?['version','map_resource_id']:['version','paper_version_id','asset_sha256','nodes','edges','viewport'],source);own(m.viewport,['x','y','zoom'],source);for(const n of array(m.nodes,source))own(n,['id','evidence_id','x','y','width','height'],source);for(const e of array(m.edges,source))own(e,['id','source','target','kind','origin','review_status','source_evidence_ids'],source);}
  if(v.package_map_reading!=null&&!PackageMapReadingSchema.safeParse(v.package_map_reading).success)issue(source,'导图阅读状态尚未完整解释');
  if(v.page_title!==undefined&&(typeof v.page_title!=='string'||v.page_title.length>300||/[\u0000-\u001f\u007f]/.test(v.page_title)))issue(source,'网页标题状态尚未完整解释');
  if(v.page_title_url!==undefined&&(typeof v.page_title_url!=='string'||v.page_title_url.length>8192))issue(source,'网页标题地址尚未完整解释');
  if(v.map_viewport_initialized!==undefined&&typeof v.map_viewport_initialized!=='boolean')issue(source,'导图视野初始化状态未解释');
  if(v.pdf_page_offset!==undefined&&(!Number.isFinite(v.pdf_page_offset)||v.pdf_page_offset<0||v.pdf_page_offset>1e9))issue(source,'PDF页内位置无效');
  own(v.map_resource,['version','map_id'],source);own(v.map_viewport,['x','y','zoom'],source);own(v.research_context,['dossierId','goalId'],source);
  own(v.source_jump,['annotation_id','evidence_id','anchor'],source);
  for(const anchor of[v.source_highlight,v.source_jump?.anchor])if(anchor!=null&&!SourceAnchorSchema.safeParse(anchor).success)issue(source,'来源回跳包含未解释的锚点');
  // Non-note PDF selections are open JSON; never certify an unrecognized selection as complete.
  if(v.selection&&(!Object.hasOwn(v.selection,'from')||!Object.hasOwn(v.selection,'to')))issue(source,'当前选区附带状态尚未完整解释');else own(v.selection,['from','to'],source);
  for(const key of Object.keys(v))if(!localKeys.has(key)&&!(tool==='compute'&&computeKeys.has(key))&&!(tool==='chart'&&chartKeys.has(key))&&!(tool==='tensor_check'&&tensorKeys.has(key))&&!(tool==='proposal'&&proposalKeys.has(key))&&!(tool==='experiment'&&experimentKeys.has(key)))issue(source,'窗口包含未解释的本地状态');
 }
 const displayName=(e:any)=>[e?.title,e?.original_filename,e?.name].find(value=>typeof value==='string'&&value.trim()) as string|undefined;
 const title=(e:any)=>{
  if(e?.entity_type==='annotation'){const text=String(e.body_text||e.anchor?.quote||'框选区域').replace(/\s+/g,' ').trim().slice(0,90),kind=({highlight:'高亮',underline:'下划线',comment:'评论'} as Record<string,string>)[e.kind]??'批注';return kind+' · 第 '+(Number(e.anchor?.page_index??0)+1)+' 页 · '+text;} 
  if(e?.entity_type==='membership'){
   // A membership is one paper's use for one goal, not the paper itself. Its
   // display label must let a person distinguish independent dossier uses.
   const linked=(id:string,kind:string)=>displayName(entities[id])||`${kind} ${id}`;
   const purpose=typeof e.purpose==='string'&&e.purpose.trim()?e.purpose.trim():'未填写用途';
   return `${linked(e.dossier_id,'专题')} / ${linked(e.goal_id,'目标')} / ${linked(e.paper_id,'论文')} · ${purpose}`;
  }
  return displayName(e)||names[e?.entity_type]||'未知资料';
 };
 let nodes=0;
 function bind(id:unknown,field:string,owner:Omit<ResourceUse,'field'|'frozen'>,source:ReferenceSource,frozen=false){if(typeof id!=='string'||!isValidEntityId(id))return;const key=JSON.stringify([id,source,owner.category,owner.ownerId,field,frozen]);if(seen.has(key))return;if(seen.size>=50000){issue(source,'引用结果超过本次检查上限');return;}seen.add(key);const rows=uses.get(id)??[];rows.push({...owner,field,frozen});uses.set(id,rows);}
 function walk(value:any,field:string,owner:Omit<ResourceUse,'field'|'frozen'>,source:ReferenceSource,frozen=false,depth=0){
  if(++nodes>500000||depth>100){issue(source,'引用结构超过本次检查上限');return;}
  if(value===null||typeof value!=='object')return;
  if(Array.isArray(value)){for(let i=0;i<value.length;i++)walk(value[i],`${field}[${i}]`,owner,source,frozen,depth+1);return;}
  const add=(id:unknown,at:string,isFrozen=frozen)=>bind(id,at,owner,source,isFrozen);
  if(value.node_type==='link'&&/(?:^|\.)body\.root(?:\.|\[|$)/.test(field)&&typeof value.href==='string'&&value.href.toLowerCase().startsWith('paperbus-note:')){const id=noteLinkTarget(value.href);if(id)add(id,field+'.href');else issue(source,'笔记连接格式尚未完整解释');}
  for(const[k,v]of Object.entries(value)){
   const at=field?`${field}.${k}`:k;
   if((source==='canvas'||source==='deletion_recovery')&&field==='local_state'&&owner.ownerType==='html'&&k==='reading_return'){const parsed=HtmlReadingReturnSchema.safeParse(v);if(parsed.success){add(parsed.data.paperVersionId,at+'.paperVersionId',true);if(parsed.data.sourceNoteId)add(parsed.data.sourceNoteId,at+'.sourceNoteId',true);walk(JSON.parse(parsed.data.ownerRefs),at+'.ownerRefs',owner,source,true,depth+1);}continue;}
   if((source==='canvas'||source==='deletion_recovery')&&field==='local_state'&&k==='package_map_reading'){const parsed=PackageMapReadingSchema.safeParse(v);if(parsed.success)add(parsed.data.map_id,at+'.map_id');continue;}
   // These are explicitly decoded recovery records, never arbitrary JSON to
   // recursively scan for ID-looking keys in rejection text or parameters.
   if((source==='canvas'||source==='deletion_recovery')&&field==='local_state'&&owner.ownerType==='proposal'&&k==='review_draft')continue;
   if((source==='canvas'||source==='deletion_recovery')&&field==='local_state'&&owner.ownerType==='experiment'&&k==='form_draft'){
    if(v==null)continue;const p=ExperimentFormDraftSchema.safeParse(v);if(!p.success)continue;
    add(p.data.values.paperId,at+'.values.paperId');
    p.data.pending?.papers.forEach((paper,i)=>add(paper.paperVersionId,`${at}.pending.papers[${i}].paperVersionId`,true));
    p.data.pending?.evidence.forEach((e,i)=>add(e.paperVersionId,`${at}.pending.evidence[${i}].paperVersionId`,true));
    continue;
   }
   if(k==='parameters'&&owner.ownerType==='run'&&source==='canonical')continue;
   // Compute parameter names and raw user-entered strings are not entity IDs.
   // Only the tool's selected run IDs bind canonical resources.
   if(k==='parameters'&&owner.ownerType==='compute'&&(source==='canvas'||source==='deletion_recovery')&&['local_state','local_state.form_draft','local_state.form_draft.pending'].includes(field))continue;
   if(k==='form_draft'&&owner.ownerType==='compute'&&v!=null&&!ComputeFormDraftSchema.safeParse(v).success)continue;
   if(k==='form_draft'&&owner.ownerType==='chart'&&v!=null&&!ChartFormDraftSchema.safeParse(v).success)continue;
   if(owner.ownerType==='chart'&&(source==='canvas'||source==='deletion_recovery')&&((field==='local_state'&&k==='selected_paper_version_id')||(['local_state.form_draft','local_state.form_draft.pending'].includes(field)&&k==='recordId'))){add(v,at);continue;}
   if(owner.ownerType==='tensor_check'&&(source==='canvas'||source==='deletion_recovery')&&field==='local_state'&&k==='selected_check_id'){add(v,at);continue;}
   if(owner.ownerType==='tensor_check'&&(source==='canvas'||source==='deletion_recovery')&&field==='local_state'&&k==='draft'){
    const decoded=readTensorDraft(v);if(decoded.kind==='absent')continue;
    if(decoded.kind!=='ok'||decoded.originVersion!==2){issue(source,'张量恢复稿格式尚未完整解释');continue;}
    const d=decoded.draft;
    const identity=(id:unknown,suffix:string)=>{if(id===null||id===undefined||id==='')return;if(!IdSchema.safeParse(id).success){issue(source,'张量恢复稿资源标识尚未解释');return;}add(id,at+'.'+suffix);};
    identity(d.fields.paperVersionId,'fields.paperVersionId');identity(d.source.paperVersionId,'source.paperVersionId');identity(d.target.noteId,'target.noteId');
    if(d.insert.status!=='none'){
     identity(d.insert.knownNoteId,'insert.knownNoteId');identity(d.insert.receiptNoteId,'insert.receiptNoteId');identity(d.insert.payload?.paperVersionId,'insert.payload.paperVersionId');identity(d.insert.payload?.knownNoteId,'insert.payload.knownNoteId');
     identity(d.insert.payload?.targetNote?.noteId,'insert.payload.targetNote.noteId');identity(d.insert.payload?.targetNote?.paperVersionId,'insert.payload.targetNote.paperVersionId');
     identity(d.insert.request?.noteId,'insert.request.noteId');identity(d.insert.request?.paperVersionId,'insert.request.paperVersionId');
     // Frozen note bodies may carry explicit evidence_ref nodes; free-form
     // signatures, formula/code strings and parameters are never resource IDs.
     walk(d.insert.payload?.targetNote?.body,at+'.insert.payload.targetNote.body',owner,source,frozen,depth+1);
     walk(d.insert.request?.body,at+'.insert.request.body',owner,source,frozen,depth+1);
    }
    if(d.pendingCheck){const parsed=SaveTensorCheckSchema.safeParse(d.pendingCheck);if(!parsed.success)issue(source,'张量待确认记录尚未完整解释');else{identity(parsed.data.checkId,'pendingCheck.checkId');identity(parsed.data.paperVersionId,'pendingCheck.paperVersionId');identity(parsed.data.fields.paperVersionId,'pendingCheck.fields.paperVersionId');identity(parsed.data.fields.paperId,'pendingCheck.fields.paperId');walk(parsed.data.fields.sourceAnchor,at+'.pendingCheck.fields.sourceAnchor',owner,source,frozen,depth+1);}}
    continue;
   }
   if(['extensions','attributes'].includes(k)){
    // Imported rich reading notes use these bounded AST presentation fields.
    // They carry no entity identities. Unknown attributes remain incomplete.
    if(k==='attributes'&&/(?:^|\.)body\.root(?:\.|$)/.test(field)&&v&&typeof v==='object'&&!Array.isArray(v)){
     const bag=v as Record<string,unknown>,keys=Object.keys(bag);
     const known=!hasProtectedNoteContent({node_type:value.node_type,attributes:bag});
     if(known){if(value.node_type==='formula'&&typeof bag.source_asset_id==='string')add(bag.source_asset_id,at+'.source_asset_id');if(value.node_type==='blockquote'&&bag.source_kind==='ai_candidate'){add(bag.source_note_id,at+'.source_note_id');try{for(const id of JSON.parse(String(bag.paper_refs)))add(id,at+'.paper_refs');}catch{issue(source,'候选来源列表无效');}}continue;}
    }
    if(v&&typeof v==='object'&&Object.keys(v).length)issue(source,'存在未解释的扩展字段');continue;
   }
   if(['task_base64','result_base64','content_utf8'].includes(k))continue;
   if(k==='source_provenance'&&(v as any)?.version!==1)issue(source,'原件适配格式来自其他版本');
   if(['reading_map','legacy_reading_map','map_resource','compare_notes'].includes(k)&&v&&typeof v==='object'&&![1,...(k==='reading_map'?[2]:[])].includes((v as any).version)){issue(source,'窗口包含其他版本的工具状态');continue;}
   if(k==='local_state'&&v&&typeof v==='object')localShapes(v,source,owner.ownerType);
   if(k==='rect')own(v,['x','y','width','height'],source);
   if(k==='selection'&&source==='note_drafts')own(v,['from','to'],source);
   if(source==='note_drafts'&&field===''&&[HISTORY_RESTORE_FIELD,DRAFT_RECYCLE_FIELD].includes(k))continue;
   if(scalar.has(k)){add(v,at);continue;}
   // These camel-case IDs are bindings only in the strictly validated parse
   // operation. Do not reinterpret arbitrary parameters or offline JSON text.
   if(source==='parse_drafts'&&field==='pending.operation.request'&&['evidenceId','parseId','reviewId','repairId'].includes(k)){add(v,at);continue;}
   if((k==='left'||k==='right')&&field==='comparisonForm'){add(v,at);continue;}
   if(lists.has(k)&&Array.isArray(v)){v.forEach((id,i)=>add(id,`${at}[${i}]`));continue;}
   if(owner.ownerType==='compute'&&(source==='canvas'||source==='deletion_recovery')&&field==='local_state'&&k==='selected_run_ids'&&Array.isArray(v)){v.forEach((id,i)=>add(id,`${at}[${i}]`));continue;}
   // These IDs are pinned evidence identities; graph node.id / edge.source / edge.target are local.
   if(k==='id'&&/\.evidence\[\d+\]$|^evidence\[\d+\]$|\.evidence$|^evidence$/.test(field))add(v,at,true);
   walk(v,at,owner,source,frozen||['generated_from','ai_from','base','copied_from'].includes(k),depth+1);
  }
 }
 for(const[id,e]of Object.entries(entities)){
  try{assertJson(e);if(!valid(e)||e.id!==id)throw Error('unknown');if(e.entity_type==='reading_package')assertCatalogLinks(parseCatalogRecord(e),entities);}catch{issue('canonical','规范库包含未知类型、版本或无效资料');continue;}
  const resource:ReferenceResource={id,type:e.entity_type,title:title(e),revision:e.revision,lifecycle:e.lifecycle};resources.push(resource);
  walk(e,'',{category:'canonical',ownerId:id,ownerTitle:resource.title,ownerType:e.entity_type,ownerState:e.lifecycle},'canonical',e.entity_type==='reading_package_import');
 }
 for(const{source,value}of sidecars){
  if(source==='canvas'){
   const doc=value.document;
   own(value,['format','document','applied'],source);own(doc,['workspace_id','schema_version','revision','view_instances','viewport','dock_layout','presentation','focus_view_id','research_context'],source);geometry(doc,source);own(doc.research_context,['dossierId','goalId'],source);
   for(const v of doc.view_instances??[]){const referenced=entities[v.resource_refs?.[0]?.entity_id];if(v.state_version!==1||v.tool_version!=='1.0.0'||!['image','pdf','note','web','compare','symbol','agent_results','html','compute','chart','tensor_check','proposal','experiment'].includes(v.tool_type))issue(source,'窗口工具版本尚未解释');
    own(v,['view_id','tool_type','tool_version','resource_refs','rect','z_order','state_version','local_state'],source);for(const r of v.resource_refs??[])own(r,['entity_id','entity_type','binding','revision','paper_version_id','asset_sha256'],source);
    walk(v,'',{category:'view',ownerId:v.view_id,ownerTitle:v.tool_type==='compute'?`受控计算 · ${v.local_state?.variant_label??'计算窗口'}`:`${names[v.tool_type]??({image:'图片原件',pdf:'文献阅读器',web:'网页',compare:'比较工作台',html:'交互式阅读',agent_results:'外部成果',chart:'图表取数',tensor_check:'张量核对'}as Record<string,string>)[v.tool_type]??'工具窗口'} · ${title(referenced)}`,ownerType:v.tool_type,ownerState:'当前窗口'},source);}
   if(doc.research_context)walk(doc.research_context,'research_context',{category:'view',ownerId:doc.workspace_id??'workspace',ownerTitle:'工作台研究上下文',ownerType:'workspace',ownerState:'当前工作台'},source);
  }else if(source==='deletion_recovery'){
   const parsed=DeletionRecoveryEnvelopeSchema.safeParse(value);if(!parsed.success){issue(source,'回收窗口恢复记录尚未完整解释');continue;}
   for(const r of parsed.data.records){const owner={category:'recovery' as const,ownerId:r.id,ownerTitle:'回收前窗口 · '+r.title,ownerType:'deletion_recovery',ownerState:r.phase};r.resource_ids.forEach((id,i)=>bind(id,`resource_ids[${i}]`,owner,source,true));for(const v of r.views){if(v.state_version!==1||v.tool_version!=='1.0.0'||!['image','pdf','note','web','compare','symbol','agent_results','html','compute','chart','tensor_check','proposal','experiment'].includes(v.tool_type))issue(source,'回收前窗口来自其他工具版本');own(v,['view_id','tool_type','tool_version','resource_refs','rect','z_order','state_version','local_state'],source);for(const ref of v.resource_refs)own(ref,['entity_id','entity_type','binding','revision','paper_version_id','asset_sha256'],source);walk(v,'',{...owner,ownerType:v.tool_type},source,true);}}
  }else if(source==='workbench_ui'){
   const r=WorkbenchUiEnvelopeSchema.safeParse(value);if(!r.success){issue(source,'界面恢复格式尚未完整解释');continue;}const owner={category:'draft' as const,ownerId:'workbench_ui',ownerTitle:'外部Agent工作输入',ownerType:'workspace',ownerState:'保留的本地输入'};if(r.data.state.annotation_draft){const draft=r.data.state.annotation_draft;walk({paper_version_id:draft.anchor.paper_version_id,...(draft.annotationId?{annotation_id:draft.annotationId}:{})},'annotation_draft',{...owner,ownerId:'annotation_draft',ownerTitle:'个人批注未提交稿'},source);}if(r.data.state.pending_note_creation){const request=r.data.state.pending_note_creation.request;walk({...(request.paperVersionId?{paper_version_id:request.paperVersionId}:{}),body:request.body},'pending_note_creation',{...owner,ownerId:'pending_note_creation',ownerTitle:'待确认新建笔记',ownerState:'保留的原新建请求'},source);}if(r.data.state.reading_checkpoint)walk({paper_version_id:r.data.state.reading_checkpoint.paperVersionId},'reading_checkpoint',{...owner,category:'recovery' as const,ownerId:'reading_checkpoint',ownerTitle:'上次原文阅读位置',ownerState:'保留的阅读位置'},source,true);for(const checkpoint of r.data.state.reading_checkpoints??[])walk({paper_version_id:checkpoint.paperVersionId},'reading_checkpoints',{...owner,category:'recovery' as const,ownerId:'reading_checkpoint_'+checkpoint.paperVersionId,ownerTitle:'本篇续读位置',ownerState:'保留的阅读位置'},source,true);for(const mark of r.data.state.reading_question_marks??[])walk({paper_version_id:mark.source.paperVersionId,evidence_id:mark.source.evidenceId},'reading_question_mark',{...owner,category:'recovery' as const,ownerId:'reading_question_mark_'+mark.source.evidenceId,ownerTitle:'阅读自评标记',ownerState:'用户自评，不代表来源核验'},source,true);for(const decision of r.data.state.reading_decisions??[])walk({paper_version_id:decision.paperVersionId},'reading_decision',{...owner,category:'recovery' as const,ownerId:'reading_decision_'+decision.paperVersionId,ownerTitle:'首轮阅读安排',ownerState:'用户阅读计划'},source,true);
   walk({paper_version_ids:r.data.state.agent_form.paper_version_ids},'agent_form',owner,source);for(const request of r.data.state.agent_task_history)walk({paper_version_ids:request.paperVersionIds},'archived_request',{...owner,category:'external_task' as const},source,true);if(r.data.state.agent_form.pending_request)walk({paper_version_ids:r.data.state.agent_form.pending_request.paperVersionIds},'pending_request',{...owner,category:'external_task' as const},source,true);
  }else if(source==='proposal_journal'){
   const p=ProposalJournalSchema.safeParse(value);if(!p.success){issue(source,'提案日志格式尚未完整解释');continue;}
   const owner=(id:string):Omit<ResourceUse,'field'|'frozen'>=>({category:'external_task',ownerId:id,ownerTitle:'外部提案冻结来源',ownerType:source,ownerState:'已登记冻结来源'});
   for(const t of p.data.tasks){const o=owner(t.task_id);t.paper_versions.forEach((v,i)=>bind(v.paper_version_id,`paper_versions[${i}].paper_version_id`,o,source,true));t.notes.forEach((n,i)=>bind(n.note_id,`notes[${i}].note_id`,o,source,true));t.evidence.forEach((e,i)=>{bind(e.id,`evidence[${i}].id`,o,source,true);bind(e.paper_version_id,`evidence[${i}].paper_version_id`,o,source,true);});}
   for(const c of p.data.candidates){const o=owner(c.candidate_id);if(!validProposal(c.document)){issue(source,'提案候选包含未解释的正文合同');continue;}const d=c.document as ProposalDocument;d.scope.paper_version_ids.forEach((id,i)=>bind(id,`scope.paper_version_ids[${i}]`,o,source,true));d.scope.target_note_ids.forEach((id,i)=>bind(id,`scope.target_note_ids[${i}]`,o,source,true));d.operations.forEach((op,i)=>{bind(op.note_id,`operations[${i}].note_id`,o,source,true);bind(op.entity_id,`operations[${i}].entity_id`,o,source,true);op.evidence_ids.forEach((id,j)=>bind(id,`operations[${i}].evidence_ids[${j}]`,o,source,true));});}
   for(const a of p.data.applications)for(const[id,i]of a.affected_entity_ids.map((id,i)=>[id,i]as const)){if(!IdSchema.safeParse(id).success)issue(source,'提案回执资料标识尚未解释');else bind(id,`affected_entity_ids[${i}]`,owner(a.candidate_id),source,true);}
  }else if(source==='experiment_journal'){
   let journal;try{journal=parseExperimentJournal(JSON.stringify(value));}catch{issue(source,'实验日志格式尚未完整解释');continue;}
   own(journal,['format','version','updatedAt','tasks'],source);
   for(const t of journal.tasks){
    own(t,['taskId','requestId','state','createdAt','updatedAt','input','packagePath','packageSha256','repo','returns','applies','results','entities','history'],source);own(t.entities,['modelId','implementationId','runIds'],source);
    own(t.repo,['repoId','root','displayPath','commit','gitVersion','files','problems','dirty','checkedAt'],source);
    if(t.repo){for(const f of array(t.repo.files,source))own(f,['path','blobSha1','sha256','bytes'],source);for(const p of array(t.repo.problems,source))own(p,['path','code','detail'],source);}
    for(const h of array(t.history,source))own(h,['at','event','detail'],source);
    for(const r of t.returns){own(r,['returnId','sha256','kind','receivedAt','filePath','dir','content','previews','decision'],source);own(r.decision,['kind','at','reason'],source);for(const p of r.previews)own(p,['token','at','blocking','applicableFiles'],source);}
    for(const a of t.applies){own(a,['applyId','returnId','at','state','dir','backupDir','files'],source);for(const f of a.files)own(f,['path','preSha256','postSha256'],source);}
    const o:Omit<ResourceUse,'field'|'frozen'>={category:'external_task',ownerId:t.taskId,ownerTitle:'实验任务冻结来源与回收结果',ownerType:source,ownerState:t.state};
    const id=(v:unknown,f:string)=>{if(v==null)return;if(!IdSchema.safeParse(v).success){issue(source,'实验日志资源标识尚未解释');return;}bind(v,f,o,source,true);};
    t.input.papers.forEach((v,i)=>id(v.paperVersionId,`input.papers[${i}].paperVersionId`));t.input.evidence.forEach((v,i)=>id(v.paperVersionId,`input.evidence[${i}].paperVersionId`));
    id(t.entities.modelId,'entities.modelId');id(t.entities.implementationId,'entities.implementationId');
    if(!t.entities.runIds||typeof t.entities.runIds!=='object'||Array.isArray(t.entities.runIds))issue(source,'实验运行资源映射尚未解释');else for(const[k,v]of Object.entries(t.entities.runIds))id(v,`entities.runIds.${k}`);
    t.results.forEach((r,i)=>{own(r,['resultId','returnId','at','runs','entityIds'],source);for(const run of r.runs){own(run,['variantId','status','evidenceLevel','metrics','evidence','notes'],source);for(const m of array(run.metrics,source))own(m,['criterionId','value'],source);for(const e of run.evidence)own(e,['kind','path','sha256','bytes','verified'],source);}if(!Array.isArray(r.entityIds))issue(source,'实验结果资源列表尚未解释');else r.entityIds.forEach((v,j)=>id(v,`results[${i}].entityIds[${j}]`));});
   }
  }else if(source==='note_drafts'){
   own(value,['format','document','versions','applied',DRAFT_TRASH_FIELD],source);own(value.document,['schema_version','revision','drafts'],source);
   function visitDraft(d:any,archived=false,archiveId?:string){
    own(d,['note_id','view_id','base_revision','body','selection','idempotency_key','draft_revision',HISTORY_RESTORE_FIELD,DRAFT_RECYCLE_FIELD],source);
    if(Object.hasOwn(d,HISTORY_RESTORE_FIELD)){
     const marker=HistoryRestoreMarkerSchema.safeParse(d[HISTORY_RESTORE_FIELD]);
     if(!marker.success||marker.data.targetRevision>d.base_revision||!IdSchema.safeParse(d.idempotency_key).success)issue(source,'历史恢复请求元数据尚未完整解释');
    }
    let recycled=archived;
    if(Object.hasOwn(d,DRAFT_RECYCLE_FIELD)){
     const marker=DraftRecycleMarkerSchema.safeParse(d[DRAFT_RECYCLE_FIELD]);
     if(!marker.success)issue(source,'草稿回收记录格式尚未完整解释');
     else recycled=archived||marker.data.state==='recycled';
    }
    walk(d,'',{category:recycled?'recovery':'draft',ownerId:archiveId??JSON.stringify([d.note_id,d.view_id,d.base_revision]),ownerTitle:`${title(entities[d.note_id])} · ${recycled?'草稿回收站':'未提交草稿'}`,ownerType:'note',ownerState:recycled?'已回收草稿':'未提交'},source,recycled);
   }
   for(const draft of value.document.drafts)visitDraft(draft);
   try{for(const entry of draftTrashOf(value))visitDraft(entry.record,true,entry.trash_id);}catch{issue(source,'独立草稿回收集合尚未完整解释');}
  }else if(source==='parse_drafts'){
   for(const e of value.entries){
    const r=e.record,owner={category:'recovery' as const,ownerId:parseRecoveryKey(r.identity),ownerTitle:'解析与复核恢复稿',ownerType:'parse_recovery',ownerState:'待恢复'};
    walk(r.identity,'identity',owner,source);
    const request=r.pending?.operation.request;
    if(request){const ids=Object.fromEntries(Object.entries(request).filter(([k])=>['paperVersionId','evidenceId','parseId','reviewId','repairId'].includes(k)));walk(ids,'pending.operation.request',owner,source);}
   }
  }else if(source==='research_drafts'){
   for(const e of value.entries)walk(e.record,'',{category:'recovery',ownerId:JSON.stringify(e.record.identity),ownerTitle:`${({dossier:'课题',goal:'研究目标',membership:'文献筛选',comparison:'比较表'}as Record<string,string>)[e.record.identity.kind]??'研究'}恢复稿`,ownerType:e.record.identity.kind,ownerState:'待恢复'},source);
  }else{
   for(const row of value.requests){const task=source==='ai_question'?row.task:row;walk(task,'',{category:'external_task',ownerId:task.request_id,ownerTitle:source==='ai_map'?'外部 Agent 证据图任务':source==='ai_question'?'外部 Agent 提问任务':'外部 Agent 阅读任务',ownerType:source,ownerState:'已登记冻结来源'},source,true);}
  }
 }
 resources.sort((a,b)=>a.title.localeCompare(b.title,'zh')||a.id.localeCompare(b.id));return{resources,uses,issues};
}

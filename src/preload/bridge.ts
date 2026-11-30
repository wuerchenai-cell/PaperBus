import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { ShellApi } from '../shell-api';
import type { WorkspaceApi, BrowserState } from '../shared/workspace-api';
import type {PreferencesApi} from '../shared/preferences-api';
import type {WebToolState} from '../shared/web-tool-api';
import {WebSelectionSchema} from '../shared/web-selection-api';
import type {ProposalApi,ProposalExportRequest,ProposalAcceptRequest,ProposalRejectRequest} from '../shared/proposal-api';
import type {ExperimentApi} from '../shared/experiment-api';

// No generic channel, filesystem, shell or raw IPC object crosses the boundary.
const api: ShellApi = {
  getEnvironment: () => ipcRenderer.invoke('paperbus:get-environment'),
  choosePdf: () => ipcRenderer.invoke('paperbus:choose-pdf'),
};
contextBridge.exposeInMainWorld('paperbus', api);

// One reply per close token: every registered saver must acknowledge, not just the fastest one.
const closeParticipants=new Set<()=>Promise<boolean>>();
const closeFinalChecks=new Set<()=>boolean>();
let activeCloseToken:string|null=null;
let closeInertBefore:boolean|null=null;
function thawClose(){if(closeInertBefore!==null&&typeof document!=='undefined'&&document.body){document.body.inert=closeInertBefore;closeInertBefore=null;}}
ipcRenderer.on('workspace:canvas-close-cancelled',()=>{activeCloseToken=null;thawClose();});
ipcRenderer.on('workspace:canvas-before-close',async(_event:unknown,input:unknown)=>{
  if(!input||typeof input!=='object'||typeof(input as {token?:unknown}).token!=='string'||!/^[a-f0-9]{32}$/.test((input as {token:string}).token))return;
  const token=(input as {token:string}).token;
  activeCloseToken=token;
  const results=await Promise.all([...closeParticipants].map(async listener=>{try{return(await listener())===true;}catch{return false;}}));
  // A cancelled or superseded close cannot later freeze the surviving window.
  if(activeCloseToken!==token)return;
  let saved=results.length>0&&results.every(Boolean);
  if(saved)for(const check of closeFinalChecks){try{if(check()!==true)saved=false;}catch{saved=false;}}
  // No long save wait disables editing. Freeze only after the final synchronous
  // checks, while the native decision is in flight; cancellation restores it.
  if(saved&&typeof document!=='undefined'&&document.body){if(closeInertBefore===null)closeInertBefore=document.body.inert;document.body.inert=true;}
  await ipcRenderer.invoke('workspace:canvas-close-reply',{token,saved}).catch(()=>{if(activeCloseToken===token){activeCloseToken=null;thawClose();}});
});
const workspace: WorkspaceApi = {
 createEvidenceOutline:request=>ipcRenderer.invoke('workspace:evidence-outline-create',request),
 recordUiProblem:entry=>ipcRenderer.invoke('workspace:ui-problem-record',entry),
 readUiProblems:()=>ipcRenderer.invoke('workspace:ui-problem-read'),
 exportUiProblems:()=>ipcRenderer.invoke('workspace:ui-problem-export'),
 loadDeletionRecovery:()=>ipcRenderer.invoke('workspace:deletion-recovery-load'),
 saveDeletionRecovery:request=>ipcRenderer.invoke('workspace:deletion-recovery-save',request),
 loadWorkbenchUi:()=>ipcRenderer.invoke('workspace:workbench-ui-load'),
 saveWorkbenchUi:request=>ipcRenderer.invoke('workspace:workbench-ui-save',request),
 // This preload is sandboxed and unbundled: no local runtime require is allowed.
 // Forward only bounded fields; the renderer's shared AppCommand parser remains
 // the authoritative fixed-ID/schema check before any business action executes.
 onAppCommand:listener=>{const handler=(_event:unknown,raw:unknown)=>{if(!raw||typeof raw!=='object'||Array.isArray(raw))return;const c=raw as Record<string,unknown>,scope=c.scope as Record<string,unknown>|undefined;if(Object.keys(c).some(k=>!['id','scope','targetViewId'].includes(k))||typeof c.id!=='string'||!/^[a-z]+\.[a-z]+$/.test(c.id)||c.id.length>64)return;if(scope&&(!/^[a-zA-Z0-9_-]{1,96}$/.test(String(scope.workspaceId))||!/^path_[a-f0-9]{24}$/.test(String(scope.projectKey))||Object.keys(scope).some(k=>!['projectKey','workspaceId'].includes(k))))return;if(c.targetViewId!==undefined&&(typeof c.targetViewId!=='string'||!/^[a-zA-Z0-9_-]{1,96}$/.test(c.targetViewId)))return;listener({id:c.id,...(scope?{scope:{projectKey:scope.projectKey,workspaceId:scope.workspaceId}}:{}),...(c.targetViewId?{targetViewId:c.targetViewId}:{})}as import('../shared/app-command').AppCommand);};ipcRenderer.on('workspace:app-command',handler);return()=>ipcRenderer.removeListener('workspace:app-command',handler);},
 setAppCommandState:state=>ipcRenderer.invoke('workspace:app-command-state',state),
 readProjectDisplay:()=>ipcRenderer.invoke('workspace:project-display-read'),
 renameProjectDisplay:request=>ipcRenderer.invoke('workspace:project-display-rename',request),
 onProjectDisplayChanged:listener=>{const on=(_event:unknown,context:import('../shared/project-context').ProjectContext)=>listener(context);ipcRenderer.on('workspace:project-display-changed',on);return()=>ipcRenderer.removeListener('workspace:project-display-changed',on);},
 getAgentCapabilities:()=>ipcRenderer.invoke('workspace:agent-capabilities'),
 exportAgentGuide:()=>ipcRenderer.invoke('workspace:agent-guide-export'),
 exportAgentTask:request=>ipcRenderer.invoke('workspace:agent-task-export',request),
 exportLibraryAttachment:request=>ipcRenderer.invoke('workspace:resource-library-export',request),
 createLibraryComparison:request=>ipcRenderer.invoke('workspace:resource-library-comparison',request),
 listResourceLibrary:()=>ipcRenderer.invoke('workspace:resource-library-list'),
 resolveLibraryResource:request=>ipcRenderer.invoke('workspace:resource-library-resolve',request),
 chooseReadingPackage:(request={kind:'file'})=>ipcRenderer.invoke('workspace:reading-package-choose',request),
 importDroppedReadingPackage:files=>{if(!Array.isArray(files)||files.length!==1)return Promise.reject(new Error('请一次拖入一个论文成果包文件或目录。'));const selected=webUtils.getPathForFile(files[0]);if(!selected)return Promise.reject(new Error('需要真实本地文件。'));return ipcRenderer.invoke('workspace:reading-package-drop',{path:selected});},
 beginReadingPackagePreview:request=>ipcRenderer.invoke('workspace:reading-package-begin',request),
 previewReadingPackage:request=>ipcRenderer.invoke('workspace:reading-package-preview',request),
 commitReadingPackage:request=>ipcRenderer.invoke('workspace:reading-package-commit',request),
 cancelReadingPackage:request=>ipcRenderer.invoke('workspace:reading-package-cancel',request),
 getReadingPackageJob:request=>ipcRenderer.invoke('workspace:reading-package-job',request),
 listReadingPackages:()=>ipcRenderer.invoke('workspace:reading-package-list'),
 loadBibliographyRecovery:()=>ipcRenderer.invoke('workspace:bibliography-recovery-load'),
 commitBibliographyRecovery:request=>ipcRenderer.invoke('workspace:bibliography-recovery-commit',request),
 listNoteConnections:request=>ipcRenderer.invoke('workspace:note-connections-list',request),
 openNoteConnection:request=>ipcRenderer.invoke('workspace:note-connection-open',request),
 openNativeNote:request=>ipcRenderer.invoke('workspace:open-native-note-window',request),
 onNativeNoteEvent:callback=>{const fn=(_event:unknown,event:import('../main/notes/NativeNoteWindowHostManager').NativeNoteEvent)=>callback(event);ipcRenderer.on('workspace:native-note-event',fn);return()=>{ipcRenderer.removeListener('workspace:native-note-event',fn);};},
  previewStorageCleanup:()=>ipcRenderer.invoke('workspace:storage-cleanup-preview'),
  applyStorageCleanup:request=>ipcRenderer.invoke('workspace:storage-cleanup-apply',request),
  previewResourceLifecycle:request=>ipcRenderer.invoke('workspace:resource-lifecycle-preview',request),
  applyResourceLifecycle:request=>ipcRenderer.invoke('workspace:resource-lifecycle-apply',request),
  listReferenceResources:()=>ipcRenderer.invoke('workspace:resource-reference-list'),
  inspectResourceUses:request=>ipcRenderer.invoke('workspace:resource-reference-inspect',request),
  exportAiMapTask:request=>ipcRenderer.invoke('workspace:ai-map-export',request),
  previewAiMapResult:source=>ipcRenderer.invoke('workspace:ai-map-preview',source),
  adoptAiMap:request=>ipcRenderer.invoke('workspace:ai-map-adopt',request),
  loadResearchRecovery:()=>ipcRenderer.invoke('workspace:research-recovery-load'),
  loadParseRecovery:()=>ipcRenderer.invoke('workspace:parse-recovery-load'),
  readParseRecovery:request=>ipcRenderer.invoke('workspace:parse-recovery-read',request),
  commitParseRecovery:request=>ipcRenderer.invoke('workspace:parse-recovery-commit',request),
  exportParseRecoveryInput:request=>ipcRenderer.invoke('workspace:parse-recovery-export',request),
  commitResearchRecovery:request=>ipcRenderer.invoke('workspace:research-recovery-commit',request),
  readResearchComparison:request=>ipcRenderer.invoke('workspace:research-comparison-read',request),
  saveResearchComparison:request=>ipcRenderer.invoke('workspace:research-comparison-save',request),
  listResearchGoals:()=>ipcRenderer.invoke('workspace:research-goals-list'),
  saveResearchDossier:request=>ipcRenderer.invoke('workspace:research-dossier-save',request),
  saveResearchGoal:request=>ipcRenderer.invoke('workspace:research-goal-save',request),
  saveResearchMembership:request=>ipcRenderer.invoke('workspace:research-membership-save',request),
  listSymbolReview:()=>ipcRenderer.invoke('workspace:symbol-review-list'),
  saveSymbol:request=>ipcRenderer.invoke('workspace:symbol-save',request),
  saveSymbolMapping:request=>ipcRenderer.invoke('workspace:symbol-mapping-save',request),
  saveSymbolCognition:request=>ipcRenderer.invoke('workspace:symbol-cognition-save',request),
  recordSymbolReview:request=>ipcRenderer.invoke('workspace:symbol-review-record',request),
  listTensorChecks:()=>ipcRenderer.invoke('workspace:tensor-check-list'),
  saveTensorCheck:request=>ipcRenderer.invoke('workspace:tensor-check-save',request),
  listDigitizerRecords:()=>ipcRenderer.invoke('workspace:chart-digitizer-list'),
  saveDigitizerRecord:request=>ipcRenderer.invoke('workspace:chart-digitizer-save',request),
  exportDigitizerRecord:request=>ipcRenderer.invoke('workspace:chart-digitizer-export',request),
  loadSymbolRecovery:()=>ipcRenderer.invoke('workspace:symbol-recovery-load'),
  commitSymbolRecovery:action=>ipcRenderer.invoke('workspace:symbol-recovery-commit',action),
  listDocumentQuality:()=>ipcRenderer.invoke('workspace:document-quality-list'),
  saveDocumentQuality:request=>ipcRenderer.invoke('workspace:document-quality-save',request),
  rollbackDocumentQuality:request=>ipcRenderer.invoke('workspace:document-quality-rollback',request),
  runParse:request=>ipcRenderer.invoke('workspace:parse-run',request),
  cancelParse:request=>ipcRenderer.invoke('workspace:parse-cancel',request),
  listParses:pv=>ipcRenderer.invoke('workspace:parse-list',pv),
  listPendingReviews:pv=>ipcRenderer.invoke('workspace:parse-pending-list',pv),
  resolvePendingReview:request=>ipcRenderer.invoke('workspace:parse-pending-resolve',request),
  proposeAnchorRepair:request=>ipcRenderer.invoke('workspace:parse-repair-propose',request),
  confirmAnchorRepair:request=>ipcRenderer.invoke('workspace:parse-repair-confirm',request),
  rejectAnchorRepair:request=>ipcRenderer.invoke('workspace:parse-repair-reject',request),
  listAnchorRepairs:pv=>ipcRenderer.invoke('workspace:parse-repair-list',pv),
  previewManualAnswer:request=>ipcRenderer.invoke('workspace:manual-answer-preview',request),
  loadManualAnswerRecovery:()=>ipcRenderer.invoke('workspace:manual-recovery-load'),
  writeManualAnswerDraft:request=>ipcRenderer.invoke('workspace:manual-recovery-write',request),
  discardManualAnswerRecovery:request=>ipcRenderer.invoke('workspace:manual-recovery-discard',request),
  restoreManualAnswerRecovery:request=>ipcRenderer.invoke('workspace:manual-recovery-restore',request),
  adoptManualAnswer:request=>ipcRenderer.invoke('workspace:manual-answer-adopt',request),
  readManualAnswer:request=>ipcRenderer.invoke('workspace:manual-answer-read',request),
  prepareManualQuestion:request=>ipcRenderer.invoke('workspace:manual-question-prepare',request),
  copyManualQuestion:request=>ipcRenderer.invoke('workspace:manual-question-copy',request),
  revokeManualQuestion:request=>ipcRenderer.invoke('workspace:manual-question-revoke',request),
  exportEvidenceQuestion:request=>ipcRenderer.invoke('workspace:evidence-question-export',request),
  previewEvidenceQuestion:source=>ipcRenderer.invoke('workspace:evidence-question-preview',source),
  adoptEvidenceQuestion:request=>ipcRenderer.invoke('workspace:evidence-question-adopt',request),
  exportPaperHtml:request=>ipcRenderer.invoke('workspace:paper-html-export',request),
  generatePaperHtml:request=>ipcRenderer.invoke('workspace:paper-html-generate',request),
  exportComparison:request=>ipcRenderer.invoke('workspace:comparison-export',request),
  exportAiReading:request=>ipcRenderer.invoke('workspace:ai-reading-export',request),
  previewAiReading:source=>ipcRenderer.invoke('workspace:ai-reading-preview',source),
  adoptAiReading:request=>ipcRenderer.invoke('workspace:ai-reading-adopt',request),
  exportOriginalSource:request=>ipcRenderer.invoke('workspace:export-original-source',request),
  exportReadingPdf:request=>ipcRenderer.invoke('workspace:export-reading-pdf',request),
  duplicateNote:request=>ipcRenderer.invoke('workspace:note-duplicate',request),
  readBibliography:request=>ipcRenderer.invoke('workspace:bibliography-read',request),
  searchLocal:request=>ipcRenderer.invoke('workspace:search-local',request),
  rebuildLocalSearch:()=>ipcRenderer.invoke('workspace:search-rebuild'),
  localSearchStatus:()=>ipcRenderer.invoke('workspace:search-status'),
  saveBibliography:request=>ipcRenderer.invoke('workspace:bibliography-save',request),
  exportBibliography:request=>ipcRenderer.invoke('workspace:bibliography-export',request),
  importLocalBatch:input=>ipcRenderer.invoke('workspace:import-local',input?{action:input.cancel?'cancel':'status',job_id:input.job_id}:{action:'choose'}),
  importDocumentBatch:input=>ipcRenderer.invoke('workspace:import-documents',input?{action:input.cancel?'cancel':'status',job_id:input.job_id}:{action:'choose'}),
  importTextBatch:input=>ipcRenderer.invoke('workspace:import-text',input?{action:input.cancel?'cancel':'status',job_id:input.job_id}:{action:'choose'}),
  importDroppedDocuments:files=>{if(!Array.isArray(files)||!files.length||files.length>100)return Promise.reject(new Error('请选择1至100个本地文件。'));return ipcRenderer.invoke('workspace:import-documents',{action:'drop',paths:files.map(file=>webUtils.getPathForFile(file))});},
  exportResearchPackage:()=>ipcRenderer.invoke('workspace:package-export'),
  restoreResearchPackage:()=>ipcRenderer.invoke('workspace:package-restore'),
  openRestoredProject:request=>ipcRenderer.invoke('workspace:package-open-restored',request),
  openResearchProject:()=>ipcRenderer.invoke('workspace:package-open-project'),
  createResearchProject:(request)=>ipcRenderer.invoke('workspace:project-create',request),
  openCreatedProject:(request)=>ipcRenderer.invoke('workspace:project-open-created',request),
  listPaperHtml:source=>ipcRenderer.invoke('workspace:paper-html-list',source),
  importPaperHtml:request=>ipcRenderer.invoke('workspace:paper-html-import',request),
  openHtmlFrame:request=>ipcRenderer.invoke('workspace:paper-html-frame-open',request),
  closeHtmlFrame:request=>ipcRenderer.invoke('workspace:paper-html-frame-close',request),
  listPaperMaps:source=>ipcRenderer.invoke('workspace:paper-maps-list',source),
  readPaperMap:request=>ipcRenderer.invoke('workspace:paper-maps-read',request),
  previewEvidenceMap:source=>ipcRenderer.invoke('workspace:evidence-map-preview',source),
  generateEvidenceMap:request=>ipcRenderer.invoke('workspace:evidence-map-generate',request),
  createPaperMap:request=>ipcRenderer.invoke('workspace:paper-maps-create',request),
  savePaperMap:request=>ipcRenderer.invoke('workspace:paper-maps-save',request),
  listPaperArtifacts:(source)=>ipcRenderer.invoke('workspace:paper-artifacts-list',source),
  registerPaperArtifact:(request)=>ipcRenderer.invoke('workspace:paper-artifacts-register',request),
  exportNoteMarkdown:request=>ipcRenderer.invoke('workspace:export-note-markdown',request),
  exportNoteOffice:request=>ipcRenderer.invoke('workspace:export-note-office',request),
  webTool:request=>ipcRenderer.invoke('workspace:web-tool',request),
  writeAsset:request=>ipcRenderer.invoke('workspace:write-asset',request),
  recognizeFormula:r=>ipcRenderer.invoke('workspace:formula-recognize',r),
  cancelFormulaRecognition:r=>ipcRenderer.invoke('workspace:formula-cancel',r),
  listNoteHistory:r=>ipcRenderer.invoke('workspace:note-history-list',r),
  readNoteHistory:r=>ipcRenderer.invoke('workspace:note-history-read',r),
  onWebSelection:listener=>{
    const receive=(_event:unknown,raw:unknown)=>{const parsed=WebSelectionSchema.safeParse(raw);if(parsed.success)listener(parsed.data);};
    ipcRenderer.on('workspace:web-selection',receive);return()=>ipcRenderer.removeListener('workspace:web-selection',receive);
  },
  onWebToolState:listener=>{
    const receive=(_event:unknown,value:WebToolState)=>{
      if(!value||typeof value.view_id!=='string'||typeof value.token!=='string'||value.view_id.length>128||value.token.length>128||typeof value.url!=='string'||value.url.length>8192||typeof value.title!=='string'||value.title.length>2000||typeof value.loading!=='boolean'||typeof value.visible!=='boolean'||!Number.isFinite(value.scroll_left)||!Number.isFinite(value.scroll_top)||!Number.isFinite(value.content_scale)||!(value.error===null||typeof value.error==='string'&&value.error.length<=2000))return;
      listener({view_id:value.view_id,token:value.token,url:value.url,title:value.title,loading:value.loading,error:value.error,scroll_left:value.scroll_left,scroll_top:value.scroll_top,content_scale:value.content_scale,visible:value.visible,...(typeof value.has_focus==='boolean'?{has_focus:value.has_focus}:{}),...(typeof value.can_go_back==='boolean'?{can_go_back:value.can_go_back}:{}),...(typeof value.can_go_forward==='boolean'?{can_go_forward:value.can_go_forward}:{}),...(Number.isSafeInteger(value.address_focus_epoch)&&value.address_focus_epoch!>=0?{address_focus_epoch:value.address_focus_epoch}:{})});
    };ipcRenderer.on('workspace:web-tool-state',receive);return()=>ipcRenderer.removeListener('workspace:web-tool-state',receive);
  },
  previewPdfAnnotations:request=>ipcRenderer.invoke('workspace:pdf-annotation-preview',request),
  cancelPdfAnnotations:request=>ipcRenderer.invoke('workspace:pdf-annotation-cancel',request),
  adoptPdfAnnotations:request=>ipcRenderer.invoke('workspace:pdf-annotation-adopt',request),
  copyAnnotationNote:request=>ipcRenderer.invoke('workspace:annotation-note-copy',request),
  listAnnotations:()=>ipcRenderer.invoke('workspace:annotation-list'),
  saveAnnotation:request=>ipcRenderer.invoke('workspace:annotation-save',request),
  listEvidence:()=>ipcRenderer.invoke('workspace:evidence-list'),
  captureEvidence:request=>ipcRenderer.invoke('workspace:evidence-capture',request),
  loadDrafts:()=>ipcRenderer.invoke('workspace:drafts-load'),
  commitDraft:request=>ipcRenderer.invoke('workspace:drafts-commit',request),
  loadCanvas:()=>ipcRenderer.invoke('workspace:canvas-load'),
  saveConflictCopy:request=>ipcRenderer.invoke('workspace:conflict-copy-save',request),
  exportPartialRecovery:()=>ipcRenderer.invoke('workspace:export-partial-recovery'),
  exportVerifiedRecovery:request=>ipcRenderer.invoke('workspace:export-verified-recovery',request),
  restoreVerifiedRecovery:request=>ipcRenderer.invoke('workspace:restore-verified-recovery',request),
  readVaultRecovery:()=>ipcRenderer.invoke('workspace:vault-recovery-state'),
  inspectAssetRecovery:()=>ipcRenderer.invoke('workspace:asset-recovery-inspect'),
  restoreMissingAsset:request=>ipcRenderer.invoke('workspace:asset-recovery-restore',request),
  commitCanvas:request=>ipcRenderer.invoke('workspace:canvas-command',request),
  onBeforeClose:listener=>{
    closeParticipants.add(listener);
    return()=>{closeParticipants.delete(listener);};
  },
  onFinalizeClose:listener=>{closeFinalChecks.add(listener);return()=>{closeFinalChecks.delete(listener);};},
  onCloseCancelled:listener=>{
    const receive=()=>listener();ipcRenderer.on('workspace:canvas-close-cancelled',receive);
    return()=>ipcRenderer.removeListener('workspace:canvas-close-cancelled',receive);
  },
  snapshot: () => ipcRenderer.invoke('workspace:snapshot'),
  readWriterRecovery:()=>ipcRenderer.invoke('workspace:writer-recovery-state'),
  recoverWriter:request=>ipcRenderer.invoke('workspace:writer-recover',request),
  getProjectContext:()=>ipcRenderer.invoke('workspace:project-context'),
  listComputeTemplates:()=>ipcRenderer.invoke('compute:templates'),
  listComputeRuns:()=>ipcRenderer.invoke('compute:runs'),
  prepareComputeRun:request=>ipcRenderer.invoke('compute:prepare',request),
  startComputeRun:request=>ipcRenderer.invoke('compute:start',request),
  cancelComputeRun:request=>ipcRenderer.invoke('compute:cancel',request),
  readComputeResult:request=>ipcRenderer.invoke('compute:result',request),
  compareComputeRuns:request=>ipcRenderer.invoke('compute:compare',request),
  importPdfBatch: input => ipcRenderer.invoke('workspace:import-batch',input ? {action:input.cancel?'cancel':'status',job_id:input.job_id} : {action:'choose'}),
  importDroppedPdfs: files => {
    if(!Array.isArray(files)||files.length===0||files.length>100)return Promise.reject(new Error('一次请选择1至100个本地文件。'));
    // Electron webUtils keeps paths in preload/main; the renderer receives results only.
    const paths=files.map(file=>webUtils.getPathForFile(file));
    return ipcRenderer.invoke('workspace:import-batch',{action:'drop',paths});
  },
  importPaperVersion: request => ipcRenderer.invoke('workspace:import-paper-version',request),
  importPdf: () => ipcRenderer.invoke('workspace:import-pdf'),
  readAsset: id => ipcRenderer.invoke('workspace:read-asset', id),
  saveNote: input => ipcRenderer.invoke('workspace:save-note', input),
  browser: request => ipcRenderer.invoke('workspace:browser', request),
  onBrowserState: listener => {
    const receive = (_event: unknown, state: BrowserState) => {
      // No raw Electron event or arbitrary channel reaches the renderer.
      if (!state || typeof state.visible !== 'boolean' || typeof state.loading !== 'boolean' ||
          typeof state.url !== 'string' || state.url.length > 16384 ||
          typeof state.title !== 'string' || state.title.length > 4096 ||
          !(state.error === null || (typeof state.error === 'string' && state.error.length <= 16384))) return;
      listener({ visible: state.visible, url: state.url, title: state.title, loading: state.loading, error: state.error });
    };
    ipcRenderer.on('workspace:browser-state', receive);
    return () => ipcRenderer.removeListener('workspace:browser-state', receive);
  },
  loadLayout: () => ipcRenderer.invoke('workspace:load-layout'),
  saveLayout: input => ipcRenderer.invoke('workspace:save-layout', input),
  saveEvidence: anchor => ipcRenderer.invoke('workspace:save-evidence', anchor),
};
contextBridge.exposeInMainWorld('paperbusWorkspace', workspace);
const preferences:PreferencesApi=Object.freeze({load:()=>ipcRenderer.invoke('preferences:load'),update:(patch:Parameters<PreferencesApi['update']>[0])=>ipcRenderer.invoke('preferences:update',patch)});
contextBridge.exposeInMainWorld('paperbusPreferences',preferences);
// 提案只暴露这五个动作：没有直接写正文的通道。
const proposal:ProposalApi=Object.freeze({exportProposalTask:(request:ProposalExportRequest)=>ipcRenderer.invoke('workspace:proposal-export',request),previewProposalFile:()=>ipcRenderer.invoke('workspace:proposal-preview'),acceptProposal:(request:ProposalAcceptRequest)=>ipcRenderer.invoke('workspace:proposal-accept',request),rejectProposal:(request:ProposalRejectRequest)=>ipcRenderer.invoke('workspace:proposal-reject',request),readProposalState:()=>ipcRenderer.invoke('workspace:proposal-state')});
contextBridge.exposeInMainWorld('paperbusProposal',proposal);
// 实验包：只暴露窄方法，不暴露任意路径、shell 或原始 IPC。
const experiment:ExperimentApi={
 chooseRepo:()=>ipcRenderer.invoke('workspace:experiment-choose-repo'),
 listTasks:()=>ipcRenderer.invoke('workspace:experiment-list'),
 createTask:input=>ipcRenderer.invoke('workspace:experiment-create',input),
 exportTask:request=>ipcRenderer.invoke('workspace:experiment-export',request),
 importReturn:request=>ipcRenderer.invoke('workspace:experiment-import',request),
 acceptPlan:request=>ipcRenderer.invoke('workspace:experiment-accept-plan',request),
 acceptPatch:request=>ipcRenderer.invoke('workspace:experiment-accept-patch',request),
 applyPatch:request=>ipcRenderer.invoke('workspace:experiment-apply',request),
 undoApply:request=>ipcRenderer.invoke('workspace:experiment-undo',request),
 recordResults:request=>ipcRenderer.invoke('workspace:experiment-record',request),
 rejectReturn:request=>ipcRenderer.invoke('workspace:experiment-reject',request),
 readTask:request=>ipcRenderer.invoke('workspace:experiment-read',request),
};
contextBridge.exposeInMainWorld('paperbusExperiment',Object.freeze(experiment));

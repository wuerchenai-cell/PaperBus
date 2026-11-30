import {LocalReadTimeout,withLocalReadDeadline} from '../async/local-read-deadline';
import {PdfScrollLinkProvider} from '../tools/pdf-scroll-link';
import{compareState}from'../compare/provenance';
import {useNativeNoteEvents} from '../notes/useNativeNoteEvents';
import {searchSourceView} from '../search/search-source-view';
import {PdfAnnotationImportSession} from '../annotations/PdfAnnotationImportSession';
import {PdfAnnotationImportDialog} from '../annotations/PdfAnnotationImportDialog';
import {RetainedLazyMount} from '../ui/RetainedLazyMount';
import {checkpointForPaper} from '../../shared/reading-continuity';
import {EvidenceRecycleDialog} from '../evidence/EvidenceRecycleDialog';
import type {ReadingDecisionChoice} from '../../shared/reading-decision';
import {saveReadingDecision} from '../reading/save-reading-decision';
import{ReadingNoteOpeningSession}from'../reading/ReadingNoteOpeningSession';
import{ReadingContinuitySession,checkpointFromView}from'../reading/ReadingContinuitySession';
import{resumeReading}from'../reading/resume-reading';
import {WorkbenchToolPalette} from './WorkbenchToolPalette';
import {ProjectIdentityNotice,useProjectCommandIdentity} from '../commands/ProjectCommandIdentity';
import {WorkspaceWelcome} from './WorkspaceWelcome';
import {useModalFocus} from '../ui/useModalFocus';
import {PersistentToolProvider} from './PersistentTools';
import {ReadingErrorBoundary} from '../recovery/ReadingErrorBoundary';
import {noteOriginOf} from '../../domain/notes/note-origin';
import{sidebarPresentationWidth}from'./workbench-space';
import {saveSelectionEvidence,placeSelectionInNote,findSelectionEvidence} from '../evidence/selection-note';
import {EvidenceBacklinks} from '../evidence/EvidenceBacklinks';
import {revealNoteCitation} from '../evidence/reveal-note-citation';
import {WebSelectionReturnDialog} from '../browser/WebSelectionReturnDialog';
import {hasProtectedNoteContent} from '../../domain/notes/node-registry';
import type {WebSelection} from '../../shared/web-selection-api';

import type {NoteImageAsset} from '../../shared/note-image-api';
import{ReadingJourneyDialog}from'../reading/ReadingJourneyDialog';
import type {ReadingQuestionKind} from '../reading/reading-question-content';
import {prepareReadingQuestionDraft} from '../reading/prepare-reading-question';
import{BrowserRail}from'../browser/BrowserRail';
import type{SourceLocation}from'../../shared/reading-package-api';
import{ResourceUndo}from'../resources/ResourceUndo';
import{placeWithoutOverlap}from'./canvas-geometry';
import{WorkbenchToolbar}from'./WorkbenchToolbar';
import{browserResumeTarget}from'./browser-resume';
import{workspaceHistoryScope}from'./history-scope';
import{matchesReadingReturn}from'../reading/reading-return-source';
import{HtmlReadingReturnSchema,readingPosition}from'../../shared/html-reading-return';
import{activateDockView}from'./dock-layout';
import{RelatedHtmlSession,type RelatedHtmlHost}from'../reading/RelatedHtmlSession';
import{RelatedHtmlDialog}from'../reading/RelatedHtmlDialog';
import{CommandPalette,commandPaletteKey}from'../commands/CommandPalette';
import type{AppCommand}from'../../shared/app-command';
import{CurrentContentFind}from'../commands/CurrentContentFind';
import{ViewCloseCoordinator,type HtmlSavedPositionOffer}from'./ViewCloseCoordinator';
import{HtmlCloseRecovery}from'./HtmlCloseRecovery';
import{defaultBrowserBookmarks}from'../../shared/browser-bookmarks';
import{SidebarResizeHandle}from'./SidebarResizeHandle';
import {ExportCurrentArtifact} from '../commands/ExportCurrentArtifact';
import {WorkbenchUiSession} from './WorkbenchUiSession';
import{noteCreationRecoveryPort}from'../notes/NoteCreationRecoveryPort';
import{NoteCreationNotice}from'../notes/NoteCreationNotice';
import {AppCommandRouter,type AppCommandRunResult} from '../commands/AppCommandRouter';
import {BrowserWorkbenchPanel} from '../browser/BrowserWorkbenchPanel';
import {DesktopHelp} from '../commands/DesktopHelp';
import type {AppCommandId,AppCommandState,AppCommandContext} from '../../shared/app-command';
import {PrepareAgentTaskDialog} from '../agent-guide/PrepareAgentTaskDialog';
import {ExternalDropController} from './ExternalDropController';
import type {ImportBatchSnapshot} from '../../shared/import-api';
import {ImageTool} from '../tools/ImageTool';
import {imageResourceView} from '../tools/image-view';
import {libraryResourceView} from '../library/library-resource-view';
import {openComparisonOriginal,assertComparisonOriginalBinding,type ComparisonOriginalBinding} from '../compare/open-comparison-original';
import {ResourceLibrary} from '../library/ResourceLibrary';
import type {ResourceOpenRequest} from '../../shared/resource-library-api';
import {ReadingPackageImportPreview} from '../reading-packages/ReadingPackageImportPreview';
import{bindExistingMap}from'../artifacts/bind-existing-map';
import{prepareResearchPackage,type PackagePreparationAttempt}from'./prepareResearchPackage';
import{boundMapTitle}from'../artifacts/map-title';
import{ResourceUsesPanel}from'../resources/ResourceUsesPanel';
import{ResourceLifecycleSession}from'../resources/ResourceLifecycleSession';
import{DeletionRecoverySession}from'../resources/DeletionRecoverySession';
import{ResourceDeletionCoordinator}from'../resources/ResourceDeletionCoordinator';
import{DeletionRecoveryPanel}from'../resources/DeletionRecoveryPanel';
import{ResearchGoalsPanel}from'../research/ResearchGoalsPanel';
import type{ResearchGoalsSession}from'../research/ResearchGoalsSession';
import{ResearchMatrixHost}from'../research/ResearchMatrixHost';
import type{ResearchComparisonHandle}from'../research/ResearchComparisonPanel';
import type{ResearchGoalSnapshot,ResearchGoalSelection}from'../../shared/research-goal-api';
import'../research/research-workbench.css';
import{EvidenceQuestionSession}from'../ai/EvidenceQuestionSession';
import type{QuestionAdoptResult}from'../../shared/evidence-question-api';
import{FirstReadingSession}from'./FirstReadingSession';
import{placeMapFromTicket}from'../artifacts/map-placement';
import{refreshGeneratedMapEvidence}from'../artifacts/refresh-generated-map-evidence';
import{EvidenceMapGenerationSession}from'../artifacts/EvidenceMapGenerationSession';
import{EvidenceMapGenerationPanel}from'../artifacts/EvidenceMapGenerationPanel';
import'../artifacts/evidence-map-generation.css';
import type{ExportHtmlResult}from'../../shared/html-export-api';
import{GeneratedHtmlPanel}from'../artifacts/GeneratedHtmlPanel';
import{GeneratedHtmlSession}from'../artifacts/GeneratedHtmlSession';
import type{ComparisonExportResult}from'../../shared/comparison-export-api';
import{NativeLeaveGuard}from'./NativeLeaveGuard';
import{prepareWorkbenchClose}from'./prepareWorkbenchClose';
import {WriterRecoveryPanel} from './WriterRecoveryPanel';
import{AiMapPanel}from'../ai/AiMapPanel';
import{AiMapSession,type AiMapSaved}from'../ai/AiMapSession';
import{AiReadingPanel}from'../ai/AiReadingPanel';
import{AiReadingSession}from'../ai/AiReadingSession';
import{NoteDuplicatePanel}from'../notes/NoteDuplicatePanel';
import{NoteDuplicateSession}from'../notes/NoteDuplicateSession';
import{BibliographyPanel}from'../bibliography/BibliographyPanel';
import{QualityPanel}from'../quality/QualityPanel';
import{ParsePanel}from'../parse/ParsePanel';
import{ParsePanelSession}from'../parse/ParsePanelSession';
import{QualitySession}from'../quality/QualitySession';
import{BibliographyEditor}from'../bibliography/BibliographyEditor';
import{OriginalSourcePanel}from'../artifacts/OriginalSourcePanel';
import{HtmlTool}from'../artifacts/HtmlTool';
import{PaperHtmlShelf}from'../artifacts/PaperHtmlShelf';
import{HtmlCaptureGroup,htmlResourceView}from'../artifacts/html-view';
import type{HtmlMetadata}from'../../shared/html-artifact-api';
import{MapArtifactHost,graphFromReadingMap,resourceMapView}from'../artifacts/MapArtifactHost';
import{ResourceMapReader}from'../artifacts/ResourceMapReader';
import{PaperMapShelf,type ConfirmedMapShelf}from'../artifacts/PaperMapShelf';
import type{CanonicalPaperMapRecord as PaperMapRecord}from'../../shared/map-artifact-api';
import {useCallback,useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import type {PaperAsset,NoteRecord} from '../../shared/workspace-api';
import type {ToolViewInstance,ViewCommand,WorkspaceDocument} from '../../shared/workspace';
import {applyViewCommand} from '../../domain/workspace/runtime';
import {PdfTool} from '../tools/PdfTool';
import {PaperVersionPanel} from '../workspace/PaperVersionPanel';
import {ImportQueue} from '../tools/ImportQueue';
import {WorkbenchCanvas} from './WorkbenchCanvas';
import {WorkbenchIcon} from './WorkbenchIcons';
import {createCanvasTool,type ToolKind} from './placement';
import {ProposalPanel} from '../proposals/ProposalPanel';
import {findProposalTargetView,PROPOSAL_TARGET_MISSING,PROPOSAL_TARGET_OPENED} from '../proposals/proposal-target';
import {SearchPanel} from '../search/SearchPanel';
import type {SearchHit} from '../../shared/search-api';
import{navigateToSearchTarget}from'../search/search-navigation';
import './workbench.css';
import {useCanvasSession} from './useCanvasSession';
import {ConflictResolutionNotice} from './ConflictResolutionNotice';
import {VaultRecoveryPanel} from './VaultRecoveryPanel';
import {EvidenceSession} from '../evidence/EvidenceSession';
import {EvidenceOutlineSession} from '../evidence/EvidenceOutlineSession';
import {AnnotationNoteCopySession} from '../annotations/AnnotationNoteCopySession';
import {AnnotationSession} from '../annotations/AnnotationSession';
import {AnnotationShelf} from '../annotations/AnnotationShelf';
import {AnnotationRecycleDialog} from '../annotations/AnnotationRecycleDialog';
import type {AnnotationRecord} from '../../shared/annotation-api';
import {EvidenceShelf} from '../evidence/EvidenceShelf';
import{createSourceView,sourceAnchorForView}from'../evidence/source-view';
import type {EvidenceRecord} from '../../shared/evidence-api';
import {WebToolCard} from '../tools/WebToolCard';
import {WebToolPane} from '../browser/WebToolPane';
import type {WebToolState} from '../../shared/web-tool-api';
import {useNoteHost} from '../notes/useNoteHost';
import {NoteDraftRecovery} from '../notes/NoteDraftRecovery';
import type {RestorableDraft} from '../notes/NoteJournalAdapter';
import {findVacantPosition,viewportToReveal,searchViews} from './navigation';
import {DockWorkspace} from './DockWorkspace';
import {makeDockTemplate,reconcileDock,dockToTree,treeToDock} from './dock-layout';
import {CompareTool} from '../tools/CompareTool';
import {ComputeTool} from '../tools/ComputeTool';
import{NativeNoteLaunch}from'../notes/NativeNoteLaunch';
import{SymbolReviewTool}from'../symbols/SymbolReviewTool';
import{ChartDigitizerTool}from'../chart/ChartDigitizerTool';
import{ChartDigitizerSession}from'../chart/ChartDigitizerSession';
import{ExperimentPanel}from'../experiments/ExperimentPanel';
import{ToolLeaveRegistry}from'./ToolLeaveRegistry';
import{SymbolReviewSession}from'../symbols/SymbolReviewSession';
import{TensorCheckTool}from'../tensor/TensorCheckTool';
import{TensorCheckSession}from'../tensor/TensorCheckSession';
import{insertTensorNote}from'../tensor/tensor-note-insert';
import type{TensorNotePayload,TensorNoteResult}from'../tensor/tensor-note-insert';
import{NoteMarkdownExport}from'../notes/NoteMarkdownExport';
import{NoteOfficeExport}from'../notes/NoteOfficeExport';
import{OperationFeedback}from'./OperationFeedback';
import{CanvasSaveFeedback}from'./CanvasSaveFeedback';
import{ResearchPackageActions}from'./ResearchPackageActions';
import{NewResearchProject}from'./NewResearchProject';
import{PaperArtifactShelf}from'../artifacts/PaperArtifactShelf';
import{artifactNoteView}from'../artifacts/artifact-view';
import type{PaperArtifactRecord}from'../../shared/paper-artifact-api';
import{ensureReadingArtifact}from'../artifacts/ensure-reading-artifact';
import{ProjectIdentity}from'../workspace/ProjectIdentity';
import{ReadingNotePanel}from'../reading/ReadingNotePanel';
import{ReadingEvidenceMap}from'../reading/ReadingEvidenceMap';
import{mapViewCommand,readEvidenceMap}from'../reading/evidence-map';
import{bindReadingNote,readingViews,readingOwner,updateReadingState,type AnalysisMode}from'../reading/reading-bindings';
import{CompareNotesPanel}from'../compare/CompareNotesPanel';
import{bindCompareNote,comparisonTemplate,compareNoteViews,compareNoteOwner,updateCompareNoteState}from'../compare/note-bindings';
import{PaperDisplayContext,usePaperDisplays}from'../reading/PaperDisplayContext';
import{readingTarget}from'./reading-target';
import './desktop-polish.css';
import './usability-shell.css';

const tools=[{id:'pdf',title:'PDF 阅读',description:'独立页码与倍率',color:'red'},{id:'note',title:'独立笔记',description:'真实编辑与草稿保存',color:'amber'},{id:'web',title:'浏览器',description:'输入网址或搜索，与文献并排',color:'blue'},{id:'compare',title:'文献比较',description:'真实来源摘录对照',color:'purple'},{id:'symbol',title:'符号与复习',description:'符号对照与自评复习',color:'teal'},{id:'experiment',title:'实验包',description:'基准补丁审阅与结果回收',color:'purple'},{id:'proposal',title:'外部提案',description:'预览来源与差异后再采用',color:'indigo'},{id:'compute',title:'受控计算',description:'真实运行与稳定/不稳定反例',color:'green'},{id:'chart',title:'图表取数',description:'人工点选近似取数（图像近似数字化）',color:'blue'},{id:'tensor_check',title:'张量核对',description:'公式Shape与代码候选核对',color:'cyan'}] as const;
export function ResearchWorkbench({papers,onRefresh,onReturn,active=true,recovered=false}:{papers:readonly PaperAsset[];onRefresh:()=>void|Promise<void>;onReturn:()=>void;active?:boolean;recovered?:boolean}){
 const[htmlCloseOffer,setHtmlCloseOffer]=useState<HtmlSavedPositionOffer|null>(null);
 const[contentFind,setContentFind]=useState<{viewId:string;epoch:number;label:string;initialQuery?:string}|null>(null);
 const canvasKeyboard=useRef(false);const[,refreshCommandScope]=useState(0);
 const[webSelection,setWebSelection]=useState<WebSelection|null>(null);const webSelectionNow=useRef<WebSelection|null>(null),webReturnNavigation=useRef(false);webSelectionNow.current=webSelection;
 const[placementInstance]=useState(()=>crypto.randomUUID());const placementPresence=useRef({alive:true,active});placementPresence.current.active=active;useEffect(()=>{placementPresence.current.alive=true;return()=>{placementPresence.current.alive=false;};},[]);
 const[deletionRecovery]=useState(()=>new DeletionRecoverySession(window.paperbusWorkspace));
 const deletionBridge=useRef<ResourceDeletionCoordinator|null>(null);
 const[resourceUndo]=useState(()=>new ResourceUndo(window.paperbusWorkspace));const resourceUndoState=useSyncExternalStore(resourceUndo.subscribe,resourceUndo.get);
 const[resourceLifecycle]=useState(()=>new ResourceLifecycleSession({previewResourceLifecycle:r=>deletionBridge.current?deletionBridge.current.preview(r):Promise.resolve({status:'error',code:'DELETION_NOT_READY',message:'回收恢复尚未就绪，请稍后重试。'}),applyResourceLifecycle:r=>window.paperbusWorkspace.applyResourceLifecycle(r)},{canPrepare:p=>deletionBridge.current?.canPreparePreview(p)??false,prepare:p=>deletionBridge.current?.prepareForConfirmation(p)??Promise.resolve({status:'error',code:'DELETION_NOT_READY',message:'回收恢复尚未就绪。'}),beforeConfirm:(p,r)=>deletionBridge.current?.beforeConfirm(p,r)??Promise.resolve(false),settled:async(r,applied)=>{resourceUndo.remember(resourceLifecycle.getSnapshot().preview,r,applied);await deletionBridge.current?.settled(r,applied);if(applied&&r.targetLifecycle==='deleted')setSourceMessage('资料已移入回收站；可点击撤销或按Ctrl+Z还原。');}}));
 useEffect(()=>{void deletionRecovery.start();},[deletionRecovery]);
 const[bibliography]=useState(()=>new BibliographyEditor(window.paperbusWorkspace));
 const[quality]=useState(()=>new QualitySession(window.paperbusWorkspace,window.paperbusWorkspace));
 const[parsePanel]=useState(()=>new ParsePanelSession(window.paperbusWorkspace));
 const[noteDuplicate]=useState(()=>new NoteDuplicateSession(window.paperbusWorkspace));
 const[symbolReview]=useState(()=>new SymbolReviewSession(window.paperbusWorkspace));
  const[chartDigitizer]=useState(()=>new ChartDigitizerSession(window.paperbusWorkspace));
 const[tensorCheck]=useState(()=>new TensorCheckSession(window.paperbusWorkspace));
 const[aiReading]=useState(()=>new AiReadingSession(window.paperbusWorkspace));
 const[aiMaps]=useState(()=>new AiMapSession(window.paperbusWorkspace));
 const aiMapPreparation=useRef(false);
 const[evidenceOutline]=useState(()=>new EvidenceOutlineSession(window.paperbusWorkspace));
 const outlineOrigin=useRef<{projectKey:string;workspaceId:string}|null>(null);
 useSyncExternalStore(evidenceOutline.subscribe,evidenceOutline.getSnapshot,evidenceOutline.getSnapshot);
 useEffect(()=>window.paperbusWorkspace.onBeforeClose(async()=>evidenceOutline.prepareLeave()),[evidenceOutline]);
 const[evidenceQuestion]=useState(()=>new EvidenceQuestionSession(window.paperbusWorkspace));
 useSyncExternalStore(evidenceQuestion.subscribe,evidenceQuestion.getSnapshot,evidenceQuestion.getSnapshot);
 const[generatedHtml]=useState(()=>new GeneratedHtmlSession(window.paperbusWorkspace));
 const[evidenceMapGeneration]=useState(()=>new EvidenceMapGenerationSession(window.paperbusWorkspace));
 const researchGoalsRef=useRef<ResearchGoalsSession|null>(null),researchMatrices=useRef(new Map<string,ResearchComparisonHandle>());
 const[researchOpen,setResearchOpen]=useState(false),[researchSnapshot,setResearchSnapshot]=useState<ResearchGoalSnapshot|null>(null);
 const [toolLeaves]=useState(()=>new ToolLeaveRegistry());
 const proposalBusy=useRef(new Set<string>());
 const proposalBusyChanged=useCallback((busy:boolean,owner='proposal')=>{if(busy)proposalBusy.current.add(owner);else proposalBusy.current.delete(owner);},[]);
 const annotationsRef=useRef<AnnotationSession|null>(null);
 const[pdfAnnotationImport]=useState(()=>new PdfAnnotationImportSession(window.paperbusWorkspace,async()=>{await annotationsRef.current?.refresh();if(annotationsRef.current?.get().status==='error')throw Error('List refresh failed');}));
 const pdfImportState=useSyncExternalStore(pdfAnnotationImport.subscribe,pdfAnnotationImport.get,pdfAnnotationImport.get);
 useEffect(()=>()=>pdfAnnotationImport.dispose(),[pdfAnnotationImport]);
 const researchReady=(allowPersistedParse=false,allowChartProjection=false,allowTensorBackup=false,allowSymbolBackup=false)=>Boolean(pdfAnnotationImport.prepareLeave()&&(annotationsRef.current?.prepareLeave(allowTensorBackup)??true)&&(!webSelectionNow.current||webReturnNavigation.current)&&toolLeaves.ready()&&proposalBusy.current.size===0&&quality.prepareLeave()&&(allowPersistedParse?parsePanel.readyForExport():parsePanel.prepareLeave())&&(allowSymbolBackup?symbolReview.prepareBackup():symbolReview.prepareLeave())&&(allowChartProjection?chartDigitizer.prepareProjection():chartDigitizer.prepareLeave())&&(allowTensorBackup?tensorCheck.prepareBackup():tensorCheck.prepareLeave())&&(!researchGoalsRef.current||researchGoalsRef.current.prepareToLeave())&&[...researchMatrices.current.values()].every(h=>h.prepareToLeave().ok));
 const matrixHandle=useCallback((id:string,h:ResearchComparisonHandle|null,owner:string)=>{const key=id+':'+owner;if(h)researchMatrices.current.set(key,h);else researchMatrices.current.delete(key);},[]);
 const refreshResearch=useCallback(async(strict=false)=>{
  let result;
  try{result=await withLocalReadDeadline(()=>window.paperbusWorkspace.listResearchGoals());}
  catch(error){
   setSourceMessage(error instanceof LocalReadTimeout
    ?'研究列表读取超时，已有列表保留；请刷新重试。'
    :'研究列表尚未读取，已有列表保留；请重试。');
   if(strict)throw error;
   return;
  }
  if(result.status==='ready')setResearchSnapshot(result.snapshot);
  else{setSourceMessage(result.message);if(strict)throw Error('Research list refresh not confirmed');}
 },[]);
 useEffect(()=>{void refreshResearch();},[refreshResearch]);
 function beginOtherProtectedLeave(owner:string,allowPersistedParse=false,allowTensorBackup=false){if(!researchReady(allowPersistedParse,allowTensorBackup,allowTensorBackup,allowTensorBackup))return false;if(!generatedHtml.beginLeave(owner))return false;if(!aiReading.beginLeave(owner)){generatedHtml.cancelLeave(owner);return false;}if(!noteDuplicate.beginLeave(owner)){aiReading.cancelLeave(owner);generatedHtml.cancelLeave(owner);return false;}if(!bibliography.beginLeave(owner)){noteDuplicate.cancelLeave(owner);aiReading.cancelLeave(owner);generatedHtml.cancelLeave(owner);return false;}return true;}
 function beginProtectedLeaveCore(owner:string,allowPersistedParse=false,allowTensorBackup=false){if(annotationsRef.current&&!annotationsRef.current.beginLeave(owner,allowTensorBackup))return false;const ok=beginProtectedLeaveCoreModules(owner,allowPersistedParse,allowTensorBackup);if(!ok)annotationsRef.current?.cancelLeave(owner);return ok;}
 function beginProtectedLeaveCoreModules(owner:string,allowPersistedParse=false,allowTensorBackup=false){if(!evidenceOutline.beginLeave(owner))return false;if(!evidenceQuestion.beginLeave(owner,allowTensorBackup)){evidenceOutline.cancelLeave(owner);return false;}if(!evidenceMapGeneration.beginLeave(owner)){evidenceQuestion.cancelLeave(owner);evidenceOutline.cancelLeave(owner);return false;}if(beginOtherProtectedLeave(owner,allowPersistedParse,allowTensorBackup))return true;evidenceMapGeneration.cancelLeave(owner);evidenceQuestion.cancelLeave(owner);evidenceOutline.cancelLeave(owner);return false;}
 function beginProtectedLeave(owner:string,allowPersistedParse=false,allowTensorBackup=false){if(webSelectionNow.current&&!webReturnNavigation.current)return false;if(!deletionRecovery.prepareLeave()||deletionBridge.current?.prepareLeave()===false||!resourceLifecycle.beginLeave(owner))return false;if(!aiMaps.beginLeave(owner)){resourceLifecycle.cancelLeave(owner);return false;}if(beginProtectedLeaveCore(owner,allowPersistedParse,allowTensorBackup))return true;aiMaps.cancelLeave(owner);resourceLifecycle.cancelLeave(owner);return false;}
 function cancelProtectedLeave(owner:string){annotationsRef.current?.cancelLeave(owner);evidenceOutline.cancelLeave(owner);resourceLifecycle.cancelLeave(owner);aiMaps.cancelLeave(owner);evidenceQuestion.cancelLeave(owner);evidenceMapGeneration.cancelLeave(owner);generatedHtml.cancelLeave(owner);bibliography.cancelLeave(owner);noteDuplicate.cancelLeave(owner);aiReading.cancelLeave(owner);}
 const[nativeLeave]=useState(()=>new NativeLeaveGuard(owner=>beginProtectedLeave(owner,true,true),cancelProtectedLeave));
 const captureWebReading=useRef<(()=>Promise<boolean>)|null>(null),browserSwitchBusy=useRef(false);
 const beforeWebClose=useRef<(()=>Promise<boolean>)|null>(null);
 const dockFlush=useRef<(()=>boolean)|null>(null);
 const mapBeforeClose=useRef<(()=>Promise<boolean>)|null>(null);
 const [switching,setSwitching]=useState(false);
 const[htmlCaptures]=useState(()=>new HtmlCaptureGroup());
 useEffect(()=>window.paperbusWorkspace.onCloseCancelled?.(()=>nativeLeave.cancel()),[nativeLeave]);
 const {state,command:rawCommand,retry,resolveConflict:resolveCanvasConflict,flush,getDocument,historyAction,historyState}=useCanvasSession({beforeClose:attempt=>prepareWorkbenchClose({
  attempt,guard:nativeLeave,flushAnnotations:()=>annotationsRef.current?.prepareClose()??Promise.resolve(true),flushParse:()=>parsePanel.flushRecovery(),captureHtml:()=>htmlCaptures.capture(),
  flushMaps:()=>mapBeforeClose.current?mapBeforeClose.current():Promise.resolve(true),flushDock:()=>dockFlush.current?dockFlush.current():true,
  captureWeb:()=>beforeWebClose.current?beforeWebClose.current():Promise.resolve(true),bibliographyReady:()=>bibliography.prepareLeave(),researchReady:()=>researchReady(true,true,true,true),notify:setSourceMessage,
 }),finalClose:()=>researchReady(true,true,true,true)&&resourceLifecycle.prepareLeave()&&deletionRecovery.prepareLeave()&&deletionBridge.current?.prepareLeave()!==false});
 const command=useCallback((action:ViewCommand)=>{if(['SetPresentation','SetDockLayout','SetResearchContext'].includes(action.type)&&(aiMapPreparation.current||!aiMaps.prepareLeave())){setSourceMessage('请先确认当前 AI 证据图任务回执，再切换布局或目标。');return false;}return rawCommand(action);},[rawCommand,aiMaps]);
 const [vaultRecoveryOpen,setVaultRecoveryOpen]=useState(false);
 const stage=useRef<HTMLElement>(null);
 const extent=useCallback(()=>{const box=stage.current?.getBoundingClientRect();return{width:box?.width||1000,height:box?.height||700};},[]);
 const [viewQuery,setViewQuery]=useState('');
 const doc=state.document??{workspace_id:'ws_research_main',schema_version:1,revision:1,view_instances:[],viewport:{x:24,y:24,zoom:.8},dock_layout:null,presentation:'canvas'};
 const canvasViews=doc.view_instances.filter(v=>v.tool_type!=='web');const dockDocument={...doc,view_instances:canvasViews,dock_layout:reconcileDock(doc.dock_layout,canvasViews),focus_view_id:canvasViews.some(v=>v.view_id===doc.focus_view_id)?doc.focus_view_id:null};
 const [selectedId,writeSelectedId]=useState(''),[tab,setTab]=useState<'library'|'tools'|'views'|'evidence'>('library'),[searchOpen,setSearchOpen]=useState(false);
 // 检索命中导航：单调令牌丢弃过期响应；专题聚焦只影响面板显示，不改变选择
 const pendingSearchFind=useRef<{viewId:string;query:string}|null>(null);
 const searchNavigationToken=useRef(0),[searchDossierFocus,setSearchDossierFocus]=useState<string|null>(null);
 const [evidence]=useState(()=>new EvidenceSession(window.paperbusWorkspace));
 const [recycleEvidence,setRecycleEvidence]=useState<EvidenceRecord|null>(null);
 const recyclingEvidence=useRef(false);
 const[sourceMessage,writeSourceMessage]=useState(''),[sourceTransient,setSourceTransient]=useState(false);
 const setSourceMessage=useCallback((message:string)=>{writeSourceMessage(message);setSourceTransient(false);},[]),setSourceSuccessMessage=useCallback((message:string)=>{writeSourceMessage(message);setSourceTransient(true);},[]);
 const[agentTaskOpen,setAgentTaskOpen]=useState(false);
 const[uiRecovery]=useState(()=>new WorkbenchUiSession(window.paperbusWorkspace)),uiRecoveryState=useSyncExternalStore(uiRecovery.subscribe,uiRecovery.get),[uiApplied,setUiApplied]=useState(false);
 useEffect(()=>{void uiRecovery.start();const off=window.paperbusWorkspace.onBeforeClose(()=>uiRecovery.flush());return()=>{off();};},[uiRecovery]);
 const[annotationNoteCopy]=useState(()=>new AnnotationNoteCopySession(window.paperbusWorkspace));
 const[annotations]=useState(()=>new AnnotationSession(window.paperbusWorkspace,uiRecovery));annotationsRef.current=annotations;
 const annotationGate=useCallback(()=>{const s=annotations.get();return [s.status,Boolean(s.draft),s.busy,s.composing,annotations.leaving,s.draft?.anchor.paper_version_id??''].join('|');},[annotations]);
 useSyncExternalStore(annotations.subscribe,annotationGate,annotationGate);
 const annotationState=annotations.get();
 const[recycleAnnotation,setRecycleAnnotation]=useState<AnnotationRecord|null>(null);
 useEffect(()=>{void annotations.start();},[annotations]);
 const[welcomeDismissed,setWelcomeDismissed]=useState(false);
 const{projectKey,status:projectIdentityStatus,retry:retryProjectIdentity}=useProjectCommandIdentity(window.paperbusWorkspace.getProjectContext);
 const[focusedViewId,setFocusedViewId]=useState<string|null>(null),[sidebarVisible,setSidebarVisible]=useState(true),[sidebarWidth,setSidebarWidth]=useState(264),[desktopHelp,setDesktopHelp]=useState<'start'|'about'|'feedback'|'shortcuts'|null>(null);
 const lastReadingView=useRef<string|null>(null);const rememberReading=useCallback((id:string)=>{lastReadingView.current=id;setFocusedViewId(id);},[]);
 const[projectPanel,setProjectPanel]=useState<'new'|'package'|null>(null),[projectActionBusy,setProjectActionBusy]=useState(false),[exportTarget,setExportTarget]=useState<ToolViewInstance|null>(null);
 const importAction=useRef<(()=>Promise<void>)|null>(null),packageChooseAction=useRef<(()=>Promise<void>)|null>(null),projectAction=useRef<((kind:'export'|'restore'|'open')=>Promise<void>)|null>(null),focusedInnerView=useRef<{ownerId:string;viewId:string}|null>(null);const bindImportAction=useCallback((f:(()=>Promise<void>)|null)=>{importAction.current=f;},[]),bindPackageChoose=useCallback((f:(()=>Promise<void>)|null)=>{packageChooseAction.current=f;},[]),bindProjectAction=useCallback((f:((kind:'export'|'restore'|'open')=>Promise<void>)|null)=>{projectAction.current=f;},[]);
 const appContext=useRef<AppCommandContext>({projectKey:null,workspaceId:null,focusedViewId:null}),[appCommands]=useState(()=>new AppCommandRouter(()=>appContext.current)),menuPublished=useRef(''),renameProjectAction=useRef<(()=>void)|null>(null);const bindRenameAction=useCallback((f:(()=>void)|null)=>{renameProjectAction.current=f;},[]);

 useEffect(()=>window.paperbusWorkspace.onAppCommand?.(c=>{void appCommands.dispatch(c).then(r=>{if(r.status==='rejected')setSourceMessage(r.message);});}),[appCommands]);
 const packageDrop=useRef<((files:File[])=>Promise<boolean>)|null>(null),externalDrop=useRef<ExternalDropController|null>(null),dropStarting=useRef(false);const[dropBatch,setDropBatch]=useState<ImportBatchSnapshot|null>(null),[dropBusy,setDropBusy]=useState(false);
 const bindPackageDrop=useCallback((handler:((files:File[])=>Promise<boolean>)|null)=>{packageDrop.current=handler;},[]);
 function setSelectedId(id:string){if(!evidenceOutline.prepareLeave()||evidenceOutline.getSnapshot().leaving){setSourceMessage('请先确认来源大纲的保存或打开结果，再切换论文。');return false;}if(aiMapPreparation.current||aiMaps.leaving||!aiMaps.prepareLeave()){setSourceMessage('请先确认当前 AI 证据图任务回执，再切换论文。');return false;}writeSelectedId(id);return true;}
 const[journeyOpen,setJourneyOpen]=useState(false),[advancedOpen,setAdvancedOpen]=useState(false);
 const advancedDialog=useRef<HTMLElement>(null),projectDialog=useRef<HTMLElement>(null);
 const closeAdvanced=()=>{if(researchReady())setAdvancedOpen(false);else setSourceMessage('请先保存或确认当前研究输入，再关闭工具面板。');};
 const closeProject=()=>{if(!projectActionBusy)setProjectPanel(null);};
 useModalFocus(advancedDialog,advancedOpen,closeAdvanced);
 useModalFocus(projectDialog,Boolean(projectPanel),closeProject);
 const [webFocus,setWebFocus]=useState<string|null>(null),lastBrowser=useRef<string|null>(null);if(webFocus)lastBrowser.current=webFocus;
 const[workbenchWidth,setWorkbenchWidth]=useState(0);
 useEffect(()=>{const parent=stage.current?.parentElement;if(!parent)return;const measure=()=>setWorkbenchWidth(parent.clientWidth||parent.getBoundingClientRect().width);measure();const observer=new ResizeObserver(measure);observer.observe(parent);return()=>observer.disconnect();},[state.document?.workspace_id]);
 const visualSidebarWidth=sidebarPresentationWidth(workbenchWidth,sidebarWidth,Boolean(webFocus));
 useEffect(()=>{if(uiApplied||uiRecoveryState.status!=='ready'||!state.document||state.status==='loading')return;const saved=uiRecoveryState.state;setSidebarVisible(saved.sidebar_visible);setSidebarWidth(saved.sidebar_width??264);if(saved.last_browser_view_id&&state.document.view_instances.some(v=>v.view_id===saved.last_browser_view_id&&v.tool_type==='web'))lastBrowser.current=saved.last_browser_view_id;if(saved.browser_view_id&&state.document.view_instances.some(v=>v.view_id===saved.browser_view_id&&v.tool_type==='web'))setWebFocus(saved.browser_view_id);setUiApplied(true);},[uiApplied,uiRecoveryState,state.document,state.status]);
 useEffect(()=>{if(uiApplied)uiRecovery.update({sidebar_visible:sidebarVisible,browser_view_id:webFocus,...(lastBrowser.current?{last_browser_view_id:lastBrowser.current}:{})});},[uiApplied,uiRecovery,sidebarVisible,webFocus]);
 const docRef=useRef(doc);docRef.current=doc;const placementState=useRef(state);placementState.current=state;
 useEffect(()=>{
  if(typeof window.paperbusWorkspace.onWebSelection!=='function')return;
  return window.paperbusWorkspace.onWebSelection(capture=>{
   if(!placementPresence.current.alive||!placementPresence.current.active||!docRef.current.view_instances.some(view=>view.view_id===capture.viewId&&view.tool_type==='web'))return;
   if(webSelectionNow.current){setSourceMessage('请先处理当前网页带回窗口，已有选区没有被覆盖。');return;}
   webSelectionNow.current=capture;setWebSelection(capture);
  });
 },[]);
 const [mapHost]=useState(()=>new MapArtifactHost(window.paperbusWorkspace,(id,patch)=>{const view=getDocument()?.view_instances.find(v=>v.view_id===id);return Boolean(view&&command({type:'UpdateViewState',view_id:id,local_state:{...view.local_state as Record<string,unknown>,...patch}}));},flush));
 const mapEpoch=useSyncExternalStore(mapHost.subscribe,mapHost.getSnapshot,mapHost.getSnapshot);mapBeforeClose.current=()=>mapHost.flush();
 useEffect(()=>{mapHost.observe(doc.view_instances,papers);},[doc.view_instances,papers,mapHost]);
 const onNoteLocal=useCallback((id:string,patch:{selection?:unknown;scrollTop?:number;readingFontSize?:number;readingMode?:'read'|'edit'})=>{const latest=getDocument();if(!latest)return;const changes:Record<string,unknown>={};if(patch.readingFontSize!==undefined)changes.reading_font_size=patch.readingFontSize;if(patch.readingMode!==undefined)changes.note_presentation=patch.readingMode;if(patch.selection!==undefined)changes.selection=patch.selection;if(patch.scrollTop!==undefined)changes.scroll_top=patch.scrollTop;const embedded=updateReadingState(latest.view_instances,id,changes)??updateCompareNoteState(latest.view_instances,id,changes);if(embedded){command(embedded);return;}const v=latest.view_instances.find(x=>x.view_id===id);if(v)command({type:'UpdateViewState',view_id:id,local_state:{...v.local_state as Record<string,unknown>,...changes}});},[command,getDocument]);
 const relatedHost=useRef<RelatedHtmlHost>({current:getDocument,prepare:async()=>false,open:()=>null,flush,restore:()=>false,validSource:()=>false,notify:setSourceMessage});
 const[relatedHtml]=useState(()=>new RelatedHtmlSession(window.paperbusWorkspace,{current:()=>relatedHost.current.current(),prepare:ids=>relatedHost.current.prepare(ids),open:meta=>relatedHost.current.open(meta),remember:(id,origin)=>relatedHost.current.remember?.(id,origin)??false,flush:()=>relatedHost.current.flush(),restore:origin=>relatedHost.current.restore(origin),validSource:origin=>relatedHost.current.validSource?.(origin)??false,notify:message=>relatedHost.current.notify(message)}));
 const relatedHtmlState=useSyncExternalStore(relatedHtml.subscribe,relatedHtml.get,relatedHtml.get);useEffect(()=>relatedHtml.observe(doc.view_instances.map(v=>v.view_id)),[doc.view_instances,relatedHtml]);
 function chooseRelatedReading(view:ToolViewInstance){const current=getDocument();if(!current)return;const owner=current.view_instances.find(v=>v.view_id===view.view_id)??readingOwner(current.view_instances,view.view_id)?.owner??compareNoteOwner(current.view_instances,view.view_id)?.owner,source=view.resource_refs.find(r=>r.paper_version_id&&r.asset_sha256);if(owner&&source?.paper_version_id&&source.asset_sha256)void relatedHtml.choose({ownerId:owner.view_id,sourceViewId:view.view_id,paperVersionId:source.paper_version_id,assetSha256:source.asset_sha256,...(view.resource_refs.find(r=>r.entity_type==='note')?{sourceNoteId:view.resource_refs.find(r=>r.entity_type==='note')!.entity_id}:{}),readingPosition:readingPosition(current.view_instances.find(v=>v.view_id===view.view_id)?.local_state??readingOwner(current.view_instances,view.view_id)?.binding.local_state??compareNoteOwner(current.view_instances,view.view_id)?.binding.local_state??view.local_state)});}
 const creationRecovery=useMemo(()=>noteCreationRecoveryPort(uiRecovery,()=>placementPresence.current.alive&&placementPresence.current.active),[uiRecovery]);
 const noteHost=useNoteHost(onNoteLocal,id=>{const entry=evidence.getSnapshot().items.find(item=>item.id===id);if(entry)openSource(entry);else setSourceMessage('来源记录暂不可用，引用和笔记正文保持。');},openOriginalById,chooseRelatedReading,creationRecovery);
 const[firstReading]=useState(()=>new FirstReadingSession(window.paperbusWorkspace,{current:()=>({...placementState.current,document:getDocument(),active:placementPresence.current.alive&&placementPresence.current.active}),command,flush,retry:async()=>{await retry();},refresh:id=>noteHost.refreshNotes(id)}));
 const firstReadingState=useSyncExternalStore(firstReading.subscribe,firstReading.getSnapshot,firstReading.getSnapshot);
 const readingGateSubscribe=useCallback((listener:()=>void)=>{const stops=[annotations.subscribe(listener),aiMaps.subscribe(listener),bibliography.subscribe(listener),generatedHtml.subscribe(listener),aiReading.subscribe(listener),noteDuplicate.subscribe(listener),evidenceMapGeneration.subscribe(listener),evidenceQuestion.subscribe(listener),evidenceOutline.subscribe(listener)];return()=>{for(const stop of stops)stop();};},[annotations,aiMaps,bibliography,generatedHtml,aiReading,noteDuplicate,evidenceMapGeneration,evidenceQuestion,evidenceOutline]);
 const readingGateSnapshot=useCallback(()=>{const paper=papers.find(p=>p.paperVersionId===selectedId)??papers[0];return Boolean(paper&&annotations.prepareLeave()&&!annotations.leaving&&evidenceOutline.prepareLeave()&&!evidenceOutline.getSnapshot().leaving&&!aiMaps.leaving&&aiMaps.prepareLeave()&&bibliography.isLeaveReady()&&!generatedHtml.leaving&&generatedHtml.prepareLeave()&&!aiReading.leaving&&aiReading.prepareLeave()&&!noteDuplicate.getSnapshot().leaving&&noteDuplicate.prepareLeave()&&!evidenceMapGeneration.leaving&&evidenceMapGeneration.prepareLeave()&&!evidenceQuestion.leaving&&evidenceQuestion.prepareLeave());},[papers,selectedId,annotations,aiMaps,bibliography,generatedHtml,aiReading,noteDuplicate,evidenceMapGeneration,evidenceQuestion,evidenceOutline]);
 const automaticReadingReady=useSyncExternalStore(readingGateSubscribe,readingGateSnapshot,readingGateSnapshot);

 const embeddedNotes=useMemo(()=>readingViews(doc.view_instances,papers,noteHost.notes),[doc.view_instances,papers,noteHost.notes]);


 const comparisonNotes=useMemo(()=>compareNoteViews(doc.view_instances,papers,noteHost.notes,embeddedNotes.map(n=>n.view.view_id)),[doc.view_instances,papers,noteHost.notes,embeddedNotes]);
 const readingBusy=useRef(false);

 // Capture the object the reader actually acted on before the first await.
 // A view ID alone can survive a source or workspace replacement.
 function captureReadingOwner(id:string){
  const document=getDocument(),view=document?.view_instances.find(v=>v.view_id===id);
  if(!document||!view||!placementPresence.current.alive||!placementPresence.current.active)return null;
  const project=appContext.current.projectKey,workspace=document.workspace_id,api=window.paperbusWorkspace;
  const signature=(v:ToolViewInstance)=>JSON.stringify([v.tool_type,v.tool_version,v.state_version,v.resource_refs,
   v.tool_type==='compare'?compareState(v.local_state).selected_entity_ids:null]);
  const expected=signature(view);
  return {view,api,current:()=>{
   const latest=getDocument(),current=latest?.view_instances.find(v=>v.view_id===id);
   return placementPresence.current.alive&&placementPresence.current.active&&project===appContext.current.projectKey&&
    api===window.paperbusWorkspace&&latest?.workspace_id===workspace&&current&&signature(current)===expected?current:null;
  }};
 }
 async function changeReadingMode(id:string,mode:import('../../shared/workspace').PdfLocalState['mode']):Promise<boolean>{
  if(readingBusy.current){setSourceMessage('已有阅读操作正在确认，请保留当前内容，稍后重试切换。');return false;}
  const origin=captureReadingOwner(id);if(!origin)return false;
  readingBusy.current=true;
  try{
   if(!await noteHost.prepareViews(embeddedNotes.filter(n=>n.owner.view_id===id).map(n=>n.view.view_id))){
    setSourceMessage('草稿或组合输入尚未确认，阅读方式未切换；请先核对保存状态。');return false;
   }
   const initial=origin.current();if(!initial)throw Error('Reading source changed');
   const paper=papers.find(p=>p.paperVersionId===initial.resource_refs.find(r=>r.entity_type==='paper_version')?.entity_id);
   const local=initial.local_state as Record<string,any>;
   if((mode==='skim'||mode==='deep')&&paper&&!local.reading_notes?.[mode]){
    const list=await origin.api.listPaperArtifacts({paperVersionId:paper.paperVersionId,assetSha256:paper.sha256});
    if(!origin.current()||list.status!=='ready')throw Error('Reading artifacts unavailable');
    const artifact=list.artifacts.filter(a=>a.artifact_kind===mode&&a.lifecycle==='active'&&a.paper_version_id===paper.paperVersionId&&a.asset_sha256===paper.sha256).sort((a,b)=>b.updated_at.localeCompare(a.updated_at)||b.id.localeCompare(a.id))[0];
    if(artifact){
     const snapshot=await origin.api.snapshot(),note=snapshot.notes.find(n=>n.id===artifact.note_id);
     if(!origin.current()||!note)throw Error('Reading note unavailable');
     await noteHost.refreshNotes(note.id,true);
     const current=origin.current();if(!current)throw Error('Reading source changed');
     const binding=bindReadingNote(current,mode,note,paper,'rv_'+crypto.randomUUID().replaceAll('-',''),artifact);
     binding.local_state={...binding.local_state as Record<string,unknown>,mode};
     if(!command(binding))throw Error('Reading layout not accepted');
     return true;
    }
   }
   const current=origin.current();if(!current)throw Error('Reading source changed');
   if(!command({type:'UpdateViewState',view_id:id,local_state:{...current.local_state as Record<string,unknown>,mode}}))throw Error('Reading layout not accepted');
   return true;
  }catch{setSourceMessage('已有阅读成果或来源尚未确认，原文和笔记保留；请核对来源与保存状态后再切换。');return false;}
  finally{readingBusy.current=false;}
 }

 const[artifactState,setArtifactState]=useState<{epoch:number;confirmation?:ConfirmedMapShelf}>({epoch:0});const artifactEpoch=artifactState.epoch,confirmedMapShelf=artifactState.confirmation;
 const displayPapers=usePaperDisplays(papers,window.paperbusWorkspace,artifactEpoch,projectKey);
 const paperLabel=(id:string|undefined,fallback:string)=>id?(displayPapers.get(id)?.label??fallback):fallback;
 const invalidateConfirmedMapShelf=useCallback(()=>setArtifactState(s=>s.confirmation?{epoch:s.epoch}:s),[]);
 const setArtifactEpoch=useCallback((update:number|((n:number)=>number))=>setArtifactState(s=>({epoch:typeof update==='function'?update(s.epoch):update})),[]);

 async function bindReading(id:string,mode:AnalysisMode,noteId:string|null):Promise<boolean>{
  if(readingBusy.current){setSourceMessage('已有笔记操作正在确认，请保留当前输入并稍后重试。');return false;}
  const origin=captureReadingOwner(id);if(!origin)return false;
  const asset=papers.find(p=>p.paperVersionId===origin.view.resource_refs.find(r=>r.entity_type==='paper_version')?.entity_id);
  if(!asset)return false;
  readingBusy.current=true;
  try{
   if(!await noteHost.prepareReading()){setSourceMessage('草稿或组合输入尚未确认，笔记尚未绑定。');return false;}
   if(!origin.current())throw Error('Reading source changed');
   const source={paperVersionId:asset.paperVersionId,assetSha256:asset.sha256};
   const {note,artifact}=await ensureReadingArtifact(origin.api,{source,kind:mode,requestId:'register_'+crypto.randomUUID().replaceAll('-',''),isCurrent:()=>Boolean(origin.current()),getNote:async()=>noteId?noteHost.notes.find(n=>n.id===noteId)??null:noteHost.createNote(((mode==='skim'?'粗读':'精读')+' · '+asset.fileName).slice(0,300),asset.paperVersionId)});
   const latest=origin.current();if(!latest)throw Error('Reading source changed');
   setArtifactEpoch(n=>n+1);
   const existing=embeddedNotes.find(n=>n.owner.view_id===id&&n.mode===mode&&n.note.id===note.id),viewId=existing?.view.view_id??'rv_'+crypto.randomUUID().replaceAll('-','');
   if(!command(bindReadingNote(latest,mode,note,asset,viewId,artifact)))throw Error('Binding not accepted');
   return true;
  }catch{setSourceMessage('笔记与成果绑定尚未确认；已有正文、草稿和已创建资料保留，请先核对资料库与保存状态，避免重复新建。');return false;}
  finally{readingBusy.current=false;}
 }

 async function prepareAiMapOperation(){if(aiMapPreparation.current)return false;const owner='ai-map-prepare';if(!beginProtectedLeaveCore(owner))return false;aiMapPreparation.current=true;try{return await prepareEvidenceMapGeneration();}finally{aiMapPreparation.current=false;cancelProtectedLeave(owner);}}
 async function refreshAiMapShelf(saved:AiMapSaved){const paper=papers.find(p=>p.paperVersionId===selectedId)??papers[0],map=saved.map;if(!paper||map.paper_version_id!==paper.paperVersionId||map.asset_sha256!==paper.sha256)throw Error('Wrong map shelf source');const r=await window.paperbusWorkspace.listPaperMaps({paperVersionId:paper.paperVersionId,assetSha256:paper.sha256});if(r.status!=='ready'||!r.maps.some(m=>m.id===map.id&&JSON.stringify(m)===JSON.stringify(map)))throw Error('Saved map not confirmed in shelf');setArtifactState(s=>({epoch:s.epoch+1,confirmation:{paperVersionId:paper.paperVersionId,assetSha256:paper.sha256,epoch:s.epoch+1,list:r}}));}
 async function prepareEvidenceMapGeneration(){if(!await noteHost.prepareReading())return false;await mapHost.ready();if(!await mapHost.flush())return false;await evidence.flush();await flush();return true;}
 const exportHtml=useCallback(async(artifact:HtmlMetadata):Promise<ExportHtmlResult>=>{const owner='html-export-'+artifact.id;if(!beginProtectedLeave(owner))return{status:'error',code:'HTML_LEAVE_BUSY',message:'请先确认进行中的保存或采用回执，再另存HTML。'};try{if(!await noteHost.prepareReading())return{status:'error',code:'HTML_DRAFT_NOT_READY',message:'请先完成组合输入或确认草稿保存，再另存HTML。原成果和草稿保持。'};await evidence.flush();await flush();return await window.paperbusWorkspace.exportPaperHtml({paperVersionId:artifact.paper_version_id,assetSha256:artifact.asset_sha256,htmlId:artifact.id,expectedHtmlRevision:artifact.revision});}finally{cancelProtectedLeave(owner);}},[flush,evidence,noteHost.prepareReading,aiReading,noteDuplicate,bibliography,generatedHtml]);
 const exportComparison=useCallback(async(viewId:string):Promise<ComparisonExportResult>=>{const owner='comparison-export-'+viewId;if(!beginProtectedLeave(owner))return{status:'error',code:'COMPARISON_LEAVE_BUSY',message:'请先确认进行中的保存或采用回执，再导出比较材料。'};try{if(!await noteHost.prepareReading())return{status:'error',code:'COMPARISON_DRAFT_NOT_READY',message:'请先完成组合输入或确认草稿保存，原比较内容保持。'};if(dockFlush.current&&!dockFlush.current())return{status:'error',code:'COMPARISON_DOCK_NOT_READY',message:'停靠现场尚未确认，请保存后重试。'};await evidence.flush();await flush();const current=getDocument();if(!current)throw Error('Missing comparison layout');return await window.paperbusWorkspace.exportComparison({viewId,expectedCanvasRevision:current.revision});}finally{cancelProtectedLeave(owner);}},[flush,getDocument,evidence,noteHost.prepareReading,aiReading,noteDuplicate,bibliography,generatedHtml]);

 async function bindComparison(id:string,slot:string,noteId:string|null):Promise<boolean>{
  if(readingBusy.current){setSourceMessage('已有笔记操作正在确认，请保留当前输入并稍后重试。');return false;}
  const origin=captureReadingOwner(id),asset=papers.find(p=>p.paperVersionId===slot)??null;
  if(!origin||slot!=='brief'&&!asset)return false;
  readingBusy.current=true;
  try{
   if(!await noteHost.prepareReading()){setSourceMessage('草稿或组合输入尚未确认，比较笔记尚未绑定。');return false;}
   if(!origin.current())throw Error('Comparison source changed');
   const note=noteId?noteHost.notes.find(n=>n.id===noteId):await noteHost.createNote((slot==='brief'?'共同问题与比较口径':'比较 · '+asset!.fileName).slice(0,300),slot==='brief'?undefined:slot,comparisonTemplate(slot==='brief'?'brief':'paper'));
   if(!note)throw Error('Missing comparison note');
   const latest=origin.current();if(!latest||!command(bindCompareNote(latest,slot,note,asset,'cn_'+crypto.randomUUID().replaceAll('-',''))))throw Error('Comparison binding not accepted');
   return true;
  }catch{setSourceMessage('比较笔记绑定尚未确认；已有正文、草稿和已创建笔记保留，请核对资料库与保存状态，避免重复新建。');return false;}
  finally{readingBusy.current=false;}
 }

 const [selectedNote,setSelectedNote]=useState(''),[recoveryOpen,setRecoveryOpen]=useState(true);
 const selectedNoteRecord=noteHost.notes.find(n=>n.id===selectedNote)??noteHost.notes[0];
 const saveWebReading=useCallback((reading:WebToolState)=>{if(reading.has_focus)setFocusedViewId(reading.view_id);const v=docRef.current.view_instances.find(x=>x.view_id===reading.view_id);if(!v)return false;const old=v.local_state as Record<string,unknown>,next={...old,url:reading.url,content_scale:reading.content_scale,scroll_left:reading.scroll_left,scroll_top:reading.scroll_top,...(!reading.loading&&!reading.error&&reading.title?.trim()?{page_title:reading.title.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,300),page_title_url:reading.url}:{})};if(JSON.stringify(old)===JSON.stringify(next))return true;return command({type:'UpdateViewState',view_id:v.view_id,local_state:next});},[command]);
 const current=papers.find(p=>p.paperVersionId===selectedId)??papers[0];
 const resource=current?{entity_id:current.paperVersionId,entity_type:'paper_version',binding:'fixed' as const,revision:1,paper_version_id:current.paperVersionId,asset_sha256:current.sha256}:undefined;
 const reveal=useCallback((view:ToolViewInstance,readerNavigation=false)=>{const latest=getDocument();if(!latest)return false;if(latest.presentation!=='canvas'&&!researchReady(false,true,true,true)){setSourceMessage('请先保存或确认研究输入，再定位或切换视图。');return false;}if(readerNavigation&&latest.presentation==='focus')return latest.focus_view_id===view.view_id||command({type:'SetPresentation',presentation:'focus',focus_view_id:view.view_id});if(latest.presentation==='focus'&&!command({type:'SetPresentation',presentation:'canvas',focus_view_id:null}))return false;if(latest.presentation==='docked'){const layout=reconcileDock(latest.dock_layout,latest.view_instances.filter(v=>v.tool_type!=='web'));const activate=(node:import('./dock-layout').DockTree):import('./dock-layout').DockTree=>node.kind==='slot'?node.view_ids.includes(view.view_id)?{...node,active_view_id:view.view_id}:node:{...node,first:activate(node.first),second:activate(node.second)};if(layout)return command({type:'SetDockLayout',dock_layout:activate(layout)});return false;}const viewport=viewportToReveal(view.rect,latest.viewport,extent());if(viewport.x!==latest.viewport.x||viewport.y!==latest.viewport.y)return command({type:'SetViewport',viewport});return true;},[command,getDocument,extent]);
 const append=useCallback((raw:ToolViewInstance,automatic:boolean,readerNavigation=false)=>{const latest=getDocument();if(!latest)return false;if(automatic&&latest.presentation!=='canvas'&&!(readerNavigation?researchReady(true,true,true,true):researchReady())){setSourceMessage('请先保存或确认研究输入，再打开其他内容。');return false;}try{const view=automatic?{...raw,rect:{...raw.rect,...findVacantPosition(raw.rect,latest.view_instances,latest.viewport,extent())}}:{...raw,rect:placeWithoutOverlap(raw.rect,latest.view_instances)};const accepted=command({type:'OpenResourceView',view});if(accepted&&automatic&&reveal(view,readerNavigation)===false)return false;return accepted;}catch(error){setSourceMessage(String((error as Error).message));return false;}},[command,getDocument,extent,reveal]);
 const place=useCallback((view:ToolViewInstance,automatic=false)=>{const current=placementState.current;if(!current.document||['loading','read_only','closing'].includes(current.status)){setSourceMessage(current.status==='read_only'?'布局只读，未创建笔记或新视图。请使用支持此布局的版本，或从健康研究包恢复新项目。':'工作区尚未就绪或正在关闭，未创建笔记或新视图。请稍后重试。');return;}if(view.tool_type==='web'){void appCommands.dispatch({id:'tools.browser'}).then(result=>{if(result.status==='rejected')setSourceMessage(result.message);});return;}if(view.tool_type==='note'&&!view.resource_refs.some(r=>r.entity_type==='note')){const originProject=appContext.current.projectKey,originWorkspace=current.document.workspace_id;void noteHost.createNote('新建笔记').then(note=>{if(note&&(!placementPresence.current.alive||!placementPresence.current.active||appContext.current.projectKey!==originProject||getDocument()?.workspace_id!==originWorkspace)){setSourceMessage('原项目笔记已保存，未放到其他项目画布；请回原项目笔记库查看。');return;}if(note&&(noteHost.isComposing()||noteHost.isPreparingAttachment())){setSourceMessage('笔记已保存，当前正在组词或处理图片，暂未打开新视图；可从笔记库继续，不要重新新建。');return;}if(note&&!append({...view,resource_refs:[{entity_id:note.id,entity_type:'note',binding:'live',revision:note.revision}]},automatic))setSourceMessage('笔记已确认保存，视图未放入画布；可从笔记库打开这篇已保存笔记，不要重复新建。');});return;}append(view,automatic);},[append,noteHost.createNote,appCommands]);
 async function openDuplicatedNote(note:NoteRecord,message?:string,readerNavigation=false){
  await noteHost.refreshNotes(note.id);setSelectedNote(note.id);const latest=getDocument();if(!latest)throw Error('Workspace unavailable');
  const existing=latest.view_instances.find(v=>v.tool_type==='note'&&v.resource_refs.some(r=>r.entity_type==='note'&&r.entity_id===note.id));
  if(existing){if(reveal(existing,readerNavigation)===false)throw Error('Saved note reveal refused');}else if(!append(createCanvasTool('note',{x:0,y:0},{entity_id:note.id,entity_type:'note',binding:'live',revision:note.revision}),true,readerNavigation))throw Error('Copy saved; view not confirmed');
  await flush();setSourceMessage(message??('独立副本「'+note.title+'」已保存，可与原稿分别编辑。'));
 }
 async function copyAnnotationNote(entry?:AnnotationRecord){
  const origin={project:appContext.current.projectKey,workspace:getDocument()?.workspace_id},owner='annotation-note-copy';
  const current=()=>placementPresence.current.alive&&placementPresence.current.active&&origin.project===appContext.current.projectKey&&origin.workspace===getDocument()?.workspace_id;
  if(!current()||!beginProtectedLeave(owner)){setSourceMessage('请先保存当前批注草稿或处理正在保存的操作，再复制来源笔记。');return;}
  try{if(!await noteHost.prepareReading()||!current())return;const ok=entry?await annotationNoteCopy.copy({annotationId:entry.id,expectedRevision:entry.revision}):await annotationNoteCopy.retry();if(!ok||!current())return;const note=annotationNoteCopy.get().note;if(!note)return;await refreshGeneratedMapEvidence(evidence);if(!current())return;await openDuplicatedNote(note,'已打开独立来源笔记。个人评论与原文引用分开，后续可独立编辑；原批注保持。');}
  catch{setSourceMessage('笔记副本可能已保存，但打开尚未确认。请保留原批注，在笔记库查看；再次点击同一批注会重用原副本。');}
  finally{cancelProtectedLeave(owner);}
 }
 async function openOutlineNote(note:NoteRecord){
  const origin=outlineOrigin.current,active=()=>origin&&origin.projectKey===appContext.current.projectKey&&origin.workspaceId===getDocument()?.workspace_id&&placementPresence.current.alive&&placementPresence.current.active;
  if(!active())throw Error('Original project unavailable');
  const snapshot=await window.paperbusWorkspace.snapshot();if(!active())throw Error('Project changed');
  const current=snapshot.notes.find(n=>n.id===note.id);if(!current)throw Error('Outline unavailable');
  await openDuplicatedNote(current,'来源大纲已保存并打开；可改小标题、写理解，点击引用回看原文。');
 }
 async function prepareOutline(){
  const expected=appContext.current.projectKey;
  const ready=()=>Boolean(expected&&expected===appContext.current.projectKey&&placementPresence.current.alive&&placementPresence.current.active&&getDocument()&&['saved','saving'].includes(placementState.current.status)&&researchReady()&&!aiMaps.leaving&&aiMaps.prepareLeave()&&!evidenceQuestion.leaving&&evidenceQuestion.prepareLeave()&&!evidenceMapGeneration.leaving&&evidenceMapGeneration.prepareLeave()&&!generatedHtml.leaving&&generatedHtml.prepareLeave()&&!aiReading.leaving&&aiReading.prepareLeave()&&!noteDuplicate.getSnapshot().leaving&&noteDuplicate.prepareLeave()&&bibliography.isLeaveReady());
  const ok=ready()&&await noteHost.prepareReading()&&ready();if(ok&&expected){outlineOrigin.current={projectKey:expected,workspaceId:getDocument()!.workspace_id};}return ok;
 }
 async function openQuestionNote(result:Extract<QuestionAdoptResult,{status:'adopted'|'already_adopted'}>){if(placementState.current.status==='error')await retry();const snapshot=await window.paperbusWorkspace.snapshot(),note=snapshot.notes.find(n=>n.id===result.noteId);if(!note||note.paper_version_id!==result.paperVersionId)throw Error('Understanding note unavailable');await openDuplicatedNote(note);setSourceMessage('已打开独立理解笔记；外部 Agent 候选仍未核验，可点击引用返回原文。');}
 async function placeAnswerCandidate(sourceNoteId:string,targetNoteId:string,placementId:string){
  const capturedProject=appContext.current.projectKey,owner='web-candidate-'+placementId;webReturnNavigation.current=true;
  const active=()=>placementPresence.current.active&&placementPresence.current.alive&&appContext.current.projectKey===capturedProject;
  let acquired=false;try{
   if(!active()||!beginProtectedLeave(owner))throw Error('请先完成其他保存或采用操作，再放入笔记。');acquired=true;
   if(!await noteHost.prepareReading()||!active())throw Error('请先确认当前笔记草稿或结束输入法组词。');
   const snapshot=await window.paperbusWorkspace.snapshot(),target=snapshot.notes.find(n=>n.id===targetNoteId&&n.lifecycle==='active');
   if(!active()||!target||!noteOriginOf(target,id=>snapshot.notes.find(n=>n.id===id)).eligibleForSearch||hasProtectedNoteContent(target.body.root))throw Error('目标笔记当前不可编辑；原回答保持，请选择个人笔记。');
   const source=await window.paperbusWorkspace.readManualAnswer({noteId:sourceNoteId});if(!active()||source.status!=='ready'||source.noteId!==sourceNoteId)throw Error('只读原答尚未确认，未插入目标笔记。');
   await openDuplicatedNote(target,'正在把候选放到此笔记末尾。');if(!active())throw Error('项目已切换，未插入旧来源。');
   const view=getDocument()?.view_instances.find(v=>v.tool_type==='note'&&v.resource_refs.some(r=>r.entity_type==='note'&&r.entity_id===targetNoteId));if(!view)throw Error('目标视图未就绪，原答保持，请重试。');
   await noteHost.insertCandidate(view.view_id,{noteId:sourceNoteId,record:source.record,placementId},()=>active()&&Boolean(getDocument()?.view_instances.some(v=>v.view_id===view.view_id&&v.resource_refs.some(r=>r.entity_type==='note'&&r.entity_id===targetNoteId))));
   setSourceMessage('AI 候选已放入笔记末尾并确认保存；仍未核验，可撤销或整块删除。');
  }finally{if(acquired)cancelProtectedLeave(owner);webReturnNavigation.current=false;}
 }
 async function openArtifact(artifact:PaperArtifactRecord){if(!current||artifact.paper_version_id!==current.paperVersionId||artifact.asset_sha256!==current.sha256)throw Error('Wrong paper');const snapshot=await window.paperbusWorkspace.snapshot(),note=snapshot.notes.find(n=>n.id===artifact.note_id);if(!note)throw Error('Note unavailable');await noteHost.refreshNotes();if(!append(artifactNoteView(artifact,note,{x:0,y:0}),true))throw Error('View not opened');}
 const onHtmlLocal=useCallback((id:string,patch:Record<string,unknown>)=>{const view=getDocument()?.view_instances.find(v=>v.view_id===id);if(!view||view.tool_type!=='html')return false;const local={...view.local_state as Record<string,unknown>,...patch};if(JSON.stringify(local)===JSON.stringify(view.local_state))return true;return command({type:'UpdateViewState',view_id:id,local_state:local});},[command,getDocument]);
 async function openHtml(item:HtmlMetadata){if(!current||item.paper_version_id!==current.paperVersionId||item.asset_sha256!==current.sha256)throw Error('Wrong paper');if(!append(htmlResourceView(item,{x:0,y:0}),true))throw Error('HTML view not opened');}
 async function dropMap(ticket:string,point:{x:number;y:number}){const result=await placeMapFromTicket(ticket,point,window.paperbusWorkspace,{context:()=>{const d=getDocument();return{instance:placementInstance,workspaceId:d?.workspace_id??'',active:placementPresence.current.alive&&placementPresence.current.active,canvas:d?.presentation==='canvas',writable:['saved','saving'].includes(placementState.current.status)};},acquire:beginProtectedLeave,release:cancelProtectedLeave,prepare:async()=>{if(!await noteHost.prepareReading())return false;await refreshGeneratedMapEvidence(evidence);await annotations.refresh();return true;},append:view=>append(view,false),flush});if(placementPresence.current.alive&&placementPresence.current.active)setSourceMessage(result.message);}
 async function dropExternalFiles(files:File[],point:{x:number;y:number},directory=false){
  const owner='files-drop-'+crypto.randomUUID().replaceAll('-',''),before=getDocument();
  if(dropStarting.current||!before||!placementPresence.current.alive||!placementPresence.current.active||['read_only','loading','closing','error'].includes(placementState.current.status)||!beginProtectedLeave(owner)){setSourceMessage('工作区或另一项保存正在处理，请等待回执后再拖入；原件未改。');return;}
  dropStarting.current=true;setDropBusy(true);setDropBatch(null);
  const api=window.paperbusWorkspace;
  try{
   if(!await noteHost.prepareReading())throw Error('Draft pending');const project=await api.getProjectContext();
   const controller=new ExternalDropController({context:()=>({instance:placementPresence.current.alive&&placementPresence.current.active?placementInstance:'inactive',projectKey:project.path_key,workspaceId:getDocument()?.workspace_id??'closed'}),toCanvas:p=>p,
    start:files=>api.importDroppedDocuments(files),
    wait:async(jobId,onProgress)=>{let failures=0;for(let i=0;i<3600;i++){await new Promise(r=>setTimeout(r,250));try{const next=await api.importPdfBatch({job_id:jobId});if(!('job_id'in next)||next.job_id!==jobId)throw Error('Wrong import receipt');failures=0;onProgress(next);if(next.status!=='running')return next;}catch(error){if(++failures>=3)throw error;}}throw Error('Import receipt timeout');},
    cancel:async jobId=>{const next=await api.importPdfBatch({job_id:jobId,cancel:true});if(!('job_id'in next)||next.job_id!==jobId)throw Error('Cancel not confirmed');return next;},
    previewPackage:async files=>({status:await packageDrop.current?.(files)?'preview':'error'}),
    onProgress:batch=>{if(placementPresence.current.alive)setDropBatch(batch);},
    place:async(paper,position)=>{const now=await api.getProjectContext(),document=getDocument();if(now.path_key!==project.path_key||document?.workspace_id!==before.workspace_id||!placementPresence.current.alive||!placementPresence.current.active)return{status:'error'};
     const library=await api.listResourceLibrary();if(library.status!=='ready')return{status:'error'};const meta=library.resources.find(r=>r.entity_id===paper.paperVersionId&&r.entity_type==='paper_version');if(!meta)return{status:'error'};
     const resolved=await api.resolveLibraryResource({resource:{entity_id:meta.entity_id,entity_type:'paper_version',revision:meta.revision},paperVersionId:paper.paperVersionId,intent:'new_view',canvasPoint:position}),confirmed=await api.getProjectContext();
     if(resolved.status!=='ready'||!resolved.paper||resolved.paper.sha256!==paper.sha256||resolved.paper.assetId!==paper.assetId||confirmed.path_key!==project.path_key||getDocument()?.workspace_id!==before.workspace_id||!placementPresence.current.active||!placementPresence.current.alive)return{status:'error'};
     if(!append(libraryResourceView(resolved,position),false))return{status:'error'};try{await flush();return{status:'placed'};}catch{return{status:'pending_layout'};}
    }});externalDrop.current=controller;const result=await controller.drop({files,screenPoint:point,directory});if(placementPresence.current.alive){setSourceMessage(result.message);if('batch'in result)setDropBatch(result.batch);}await onRefresh();setArtifactEpoch(n=>n+1);
  }catch{if(placementPresence.current.alive)setSourceMessage('拖入结果尚未全部确认，原文件保持；请刷新资料库核对已有原件，勿重复导入。');}
  finally{externalDrop.current=null;dropStarting.current=false;cancelProtectedLeave(owner);if(placementPresence.current.alive)setDropBusy(false);}
 }
 async function copyLibraryResource(request:ResourceOpenRequest){
  if(noteDuplicate.getSnapshot().leaving||!noteDuplicate.prepareLeave()||!await noteHost.prepareReading())throw Error('Copy or note pending');const context=await window.paperbusWorkspace.getProjectContext(),r=await window.paperbusWorkspace.resolveLibraryResource(request),after=await window.paperbusWorkspace.getProjectContext();if(context.path_key!==after.path_key||r.status!=='ready'||!r.note)throw Error('Note source unavailable');if(noteDuplicate.getSnapshot().leaving)throw Error('Copy protection busy');await noteDuplicate.copy(r.note,openDuplicatedNote);const result=noteDuplicate.getSnapshot();if(result.unconfirmed||!result.savedCopy)throw Error('Copy receipt pending');setArtifactEpoch(n=>n+1);
 }
 async function openLibraryComparison(ids:[string,string]){
  const owner='library-compare-'+crypto.randomUUID().replaceAll('-','');if(!beginProtectedLeave(owner))throw Error('Busy');try{if(!await noteHost.prepareReading())throw Error('Draft save pending');const snapshot=await window.paperbusWorkspace.snapshot(),sources=ids.map(id=>snapshot.papers.find(p=>p.paperVersionId===id));if(sources.some(p=>!p))throw Error('Missing paper');const view=createCanvasTool('compare',{x:0,y:0});view.resource_refs=sources.map(p=>({entity_id:p!.paperVersionId,entity_type:'paper_version',binding:'fixed',revision:1,paper_version_id:p!.paperVersionId,asset_sha256:p!.sha256}));view.local_state={...view.local_state as object,selected_entity_ids:[...ids]};if(!append(view,true))throw Error('View unavailable');await flush();}finally{cancelProtectedLeave(owner);}
 }
 async function openLibraryResource(request:ResourceOpenRequest,binding?:ComparisonOriginalBinding,readerNavigation=false){
  const owner='library-open-'+crypto.randomUUID().replaceAll('-',''),before=getDocument();if(!before||!placementPresence.current.active||!beginProtectedLeave(owner,readerNavigation,readerNavigation))throw Error('Workspace busy');
  try{
   if(!await noteHost.prepareReading())throw Error('Note save pending');
   const project=await window.paperbusWorkspace.getProjectContext();assertComparisonOriginalBinding(binding,project);
   const resolved=await window.paperbusWorkspace.resolveLibraryResource(request);if(resolved.status!=='ready')throw Error(resolved.message);assertComparisonOriginalBinding(binding,project,resolved);
   const currentProject=await window.paperbusWorkspace.getProjectContext(),now=getDocument();if(!placementPresence.current.alive||!placementPresence.current.active||project.path_key!==currentProject.path_key||now?.workspace_id!==before.workspace_id)throw Error('Project changed');
   const view=libraryResourceView(resolved,request.canvasPoint??{x:0,y:0});
   if(request.intent==='open'&&!request.canvasPoint){const existing=now.view_instances.find(v=>v.tool_type===view.tool_type&&v.resource_refs.some(r=>r.entity_id===resolved.resource.entity_id)&&(!binding||v.resource_refs.some(r=>r.entity_id===binding.paperVersionId&&r.asset_sha256===binding.assetSha256))&&(!(view.tool_type==='pdf'&&resolved.resource.entity_type==='paper_version')||(v.local_state as Record<string,unknown>).mode==='original'));if(existing){if(!reveal(existing,readerNavigation))throw Error('Existing view not revealed');setSourceMessage('已定位现有窗口；需要对照时可拖入或选择“再开一个独立视图”。');return;}}
   if(!append(view,!request.canvasPoint,readerNavigation))throw Error('View not opened');
   try{await flush();setSourceSuccessMessage('已再开独立视图；原资源共享，关闭视图不会删除资料。');}catch{setSourceMessage('视图已加入，布局保存尚未确认；请保留窗口并重试布局保存，不要重复打开。');}
  }finally{cancelProtectedLeave(owner);}
 }
 function sourceProblem(message:string){setSourceMessage(message);return message;}
 function openOriginalById(id:string,pageIndex?:number,assetSha256?:string):string|undefined{
  const paper=papers.find(p=>p.paperVersionId===id);
  if(!paper)return sourceProblem('该阅读成果的原文目前不在活动资料库。请在回收站还原原文。');
  if(assetSha256!==undefined&&assetSha256!==paper.sha256)
   return sourceProblem('该成果绑定的原件版本与当前资料不一致，请核对原件版本。');
  if(pageIndex!==undefined&&(!Number.isInteger(pageIndex)||pageIndex<0||
   !Number.isInteger(paper.pageCount)||paper.pageCount<1||pageIndex>=paper.pageCount||
   paper.source?.status==='ready'&&['png','jpeg'].includes(paper.source.format)))
   return sourceProblem('讲解指定的原文页码超出当前文档范围或无法核对，原阅读窗口保持。');
  const existing=getDocument()?.view_instances.find(view=>
   view.resource_refs.some(ref=>ref.entity_type==='paper_version'&&ref.entity_id===id&&
    (pageIndex===undefined&&assetSha256===undefined||ref.asset_sha256===paper.sha256))&&
   ['pdf','image'].includes(view.tool_type)&&
   (view.tool_type==='image'||(view.local_state as Record<string,unknown>).mode==='original'));
  const position=pageIndex===undefined?null:{
   page_index:pageIndex,pdf_page_offset:0,scroll_left:0,scroll_top:0,selection:null,source_highlight:null,source_jump:null,
  };
  if(existing){
   if(position&&!command({type:'UpdateViewState',view_id:existing.view_id,
    local_state:{...existing.local_state as Record<string,unknown>,...position}}))
    return sourceProblem('原文页定位尚未保存，保留当前阅读现场。');
   if(!reveal(existing))return sourceProblem('原文位置已准备，视图切换尚未确认。请先保存当前输入后重试。');
   return;
  }
  const view=paper.source?.status==='ready'&&['png','jpeg'].includes(paper.source.format)
   ?imageResourceView(paper,{x:0,y:0})
   :createCanvasTool('pdf',{x:0,y:0},{
    entity_id:id,entity_type:'paper_version',binding:'fixed',revision:1,
    paper_version_id:id,asset_sha256:paper.sha256,
   });
  if(position)view.local_state={...view.local_state as Record<string,unknown>,...position};
  if(!append(view,true))return sourceProblem('原文窗口尚未打开，当前阅读成果保持。');
 }
 function openMapSource(view:ToolViewInstance,source:SourceLocation):string|undefined{
  const record=mapHost.get(view.view_id).record;
  const binding=record&&'paper_bindings'in record?record.paper_bindings.find(p=>p.key===source.paperKey):null;
  if(!binding)return sourceProblem('这条来源未绑定可核对的原文，请核对成果包中的原件绑定。');
  if(source.locator.kind!=='page'){
   const location=source.locator.kind==='section'?source.locator.section:
    '第 '+source.locator.from+'–'+source.locator.to+' 行';
   return sourceProblem('来源位置：'+location+'。当前阅读副本不能精确定位此位置，请对照原文核查。');
  }
  return openOriginalById(binding.paper_version_id,source.locator.pageIndex,binding.asset_sha256);
 }
 async function openMap(map:PaperMapRecord){if(!current||map.paper_version_id!==current.paperVersionId||map.asset_sha256!==current.sha256)throw Error('Wrong paper');const ref={entity_id:current.paperVersionId,entity_type:'paper_version',binding:'fixed' as const,revision:1,paper_version_id:current.paperVersionId,asset_sha256:current.sha256};if(!append(resourceMapView(createCanvasTool('pdf',{x:0,y:0},ref),map),true))throw Error('Map view not opened');}
 async function createMap(){if(!current)throw Error('Missing paper');const snapshot=await window.paperbusWorkspace.snapshot(),result=await window.paperbusWorkspace.createPaperMap({paperVersionId:current.paperVersionId,assetSha256:current.sha256,title:('证据图 · '+current.fileName).slice(0,300),graph:{version:1,nodes:[],edges:[]},expectedRevision:snapshot.revision,requestId:'map_create_'+crypto.randomUUID().replaceAll('-','')});if(!('map'in result))throw Error(result.message);setArtifactEpoch(n=>n+1);await openMap(result.map);}
 async function bindMapInReader(id:string,map:PaperMapRecord){if(readingBusy.current)throw Error('阅读窗口正在确认其他操作，请稍后重试。');readingBusy.current=true;try{await bindExistingMap({selected:map,current:()=>{const view=getDocument()?.view_instances.find(v=>v.view_id===id),paper=papers.find(p=>p.paperVersionId===view?.resource_refs.find(r=>r.entity_type==='paper_version')?.entity_id);return view&&paper?{view,paper}:null;},canSwitch:view=>mapHost.canRemove(view.view_id)&&(!(view.local_state as Record<string,unknown>).map_resource||mapHost.get(view.view_id).status==='ready'),prepareNotes:noteHost.prepareReading,acquire:beginProtectedLeave,release:cancelProtectedLeave,api:window.paperbusWorkspace,flush,command});}finally{readingBusy.current=false;}}
 async function registerMap(id:string){const owner=getDocument()?.view_instances.find(v=>v.view_id===id),asset=papers.find(p=>p.paperVersionId===owner?.resource_refs.find(r=>r.entity_type==='paper_version')?.entity_id),old=owner&&readEvidenceMap(owner,asset??null).document;if(!owner||!asset||!old)throw Error('Legacy map not available');const graph=graphFromReadingMap(old),snapshot=await window.paperbusWorkspace.snapshot(),result=await window.paperbusWorkspace.createPaperMap({paperVersionId:asset.paperVersionId,assetSha256:asset.sha256,title:('证据图 · '+asset.fileName).slice(0,300),graph,expectedRevision:snapshot.revision,requestId:'map_register_'+crypto.randomUUID().replaceAll('-','')});if(!('map'in result))throw Error(result.message);setArtifactEpoch(n=>n+1);const latest=getDocument()?.view_instances.find(v=>v.view_id===id),read=latest&&readEvidenceMap(latest,asset).document;if(!latest||!read||JSON.stringify(graphFromReadingMap(read))!==JSON.stringify(graph)){setSourceMessage('图已登记；期间的新改动留在旧图，请从导图目录打开成果。');return;}const bound=resourceMapView(latest,result.map),resource=bound.resource_refs.find(r=>r.entity_type==='paper_map')!;if(!command({type:'BindMapResource',view_id:id,resource,viewport:read.viewport}))throw Error('Binding not confirmed');}

 function openExistingNote(){if(!selectedNoteRecord)return;place(createCanvasTool('note',{x:0,y:0},{entity_id:selectedNoteRecord.id,entity_type:'note',binding:'live',revision:selectedNoteRecord.revision}),true);}
 async function restoreNote(item:RestorableDraft){if(!await noteHost.prepareReading())return;if(!await noteHost.restoreDraft(item)){setRecoveryOpen(true);return;}const latest=getDocument(),reading=latest?readingOwner(latest.view_instances,item.identity.view_id):null,comparing=latest?compareNoteOwner(latest.view_instances,item.identity.view_id):null;if(reading&&reading.binding.note_id===item.identity.note_id){command({type:'UpdateViewState',view_id:reading.owner.view_id,local_state:{...reading.owner.local_state as Record<string,unknown>,mode:reading.mode}});reveal(reading.owner);}else if(comparing&&comparing.binding.note_id===item.identity.note_id){const local=comparing.owner.local_state as Record<string,any>;command({type:'UpdateViewState',view_id:comparing.owner.view_id,local_state:{...local,comparison_tab:'notes',selected_entity_ids:comparing.slot==='brief'?local.selected_entity_ids:[...new Set([...local.selected_entity_ids,comparing.slot])]}});reveal(comparing.owner);}else if(!latest?.view_instances.some(v=>v.view_id===item.identity.view_id)){const note=noteHost.notes.find(n=>n.id===item.identity.note_id);if(note&&item.identity.base_revision<=note.revision){const view=createCanvasTool('note',{x:90,y:90},{entity_id:note.id,entity_type:'note',binding:'live',revision:note.revision});place({...view,view_id:item.identity.view_id},true);}}setRecoveryOpen(true);}
 useEffect(()=>{const paper=papers.find(p=>p.paperVersionId===selectedId)??papers[0];if(automaticReadingReady&&firstReadingState.status==='idle'&&paper&&state.status==='saved'&&!state.persisted&&state.document&&!doc.view_instances.length)void startFirstReading(paper);},[papers,selectedId,state.status,state.persisted,state.document,doc.view_instances.length,firstReading,firstReadingState.status,automaticReadingReady]);
 async function openBrowserView(id: string, sourceId = webFocus) {
  if (browserSwitchBusy.current || sourceId === id) return;
  const { projectKey: project, workspaceId } = appContext.current;
  const sameWorkspace = () => placementPresence.current.alive && placementPresence.current.active &&
   appContext.current.projectKey === project && getDocument()?.workspace_id === workspaceId;
  const hasTarget = () => getDocument()?.view_instances.some(view => view.view_id === id && view.tool_type === 'web');
  if (!sameWorkspace() || !hasTarget()) return;
  browserSwitchBusy.current = true;
  let parked = false;
  try {
   if (sourceId && beforeWebClose.current) {
    if (!await beforeWebClose.current()) {
     if (sameWorkspace()) setSourceMessage('原浏览器现场未确认，未切换或关闭。');
     return;
    }
    parked = true;
   }
   if (!sameWorkspace()) return;
   await flush();
   if (!sameWorkspace()) return;
   if (!hasTarget()) {
    if (parked) setWebFocus(current => current === sourceId ? null : current);
    setSourceMessage('要切换的标签已经关闭。可从工具栏恢复其余网页。');
    return;
   }
   setWebFocus(current => current === sourceId ? id : current);
  } catch {
   if (!sameWorkspace()) return;
   if (parked) setWebFocus(current => current === sourceId ? null : current);
   setSourceMessage('浏览器切换尚未确认，原网页与布局保留。');
  } finally {
   browserSwitchBusy.current = false;
  }
 }
 function add(type:ToolKind){const view=createCanvasTool(type,{x:0,y:0},type==='pdf'?resource:undefined);if(type==='web'){const current=getDocument();if(!current)return;const placed={...view,rect:{...view.rect,...findVacantPosition(view.rect,current.view_instances,current.viewport,extent())}};if(command({type:'OpenResourceView',view:placed}))void flush().then(()=>openBrowserView(view.view_id)).catch(()=>setSourceMessage('浏览器视图已加入，布局尚未确认；请先保存后再打开。'));}else place(view,true);}
 async function openEvidenceRecycle(entry:EvidenceRecord){
  if(recyclingEvidence.current)return;
  const owner='excerpt-recycle-'+entry.id;
  if(noteHost.isComposing()||noteHost.isPreparingAttachment()||!beginProtectedLeave(owner)){
   setSourceMessage('请先完成当前输入、保存或提问回执，再回收摘录。');return;
  }
  recyclingEvidence.current=true;
  const project=appContext.current.projectKey;
  try{
   if(!await noteHost.prepareReading())throw Error('Draft pending');
   await flush();await refreshGeneratedMapEvidence(evidence);await annotations.refresh();
   if(!placementPresence.current.active||!project||project!==appContext.current.projectKey)throw Error('Project changed');
   const current=evidence.getSnapshot().items.find(item=>item.id===entry.id&&item.revision===entry.revision&&item.anchor.paper_version_id===entry.anchor.paper_version_id&&item.anchor.asset_sha256===entry.anchor.asset_sha256);
   if(!current)throw Error('Excerpt changed');
   cancelProtectedLeave(owner);
   if(!resourceLifecycle.reset())throw Error('Another recovery pending');
   setRecycleEvidence(current);
   await resourceLifecycle.preview(current.id,'deleted');
  }catch{setSourceMessage('摘录回收尚未开始，请核对当前来源和保存状态后重试。');}
  finally{cancelProtectedLeave(owner);recyclingEvidence.current=false;}
 }
 function beginAnnotation(anchor:unknown){const owner='annotation-create';if(!beginProtectedLeave(owner))return false;cancelProtectedLeave(owner);if(!annotations.begin(anchor))return false;setSidebarVisible(true);setTab('evidence');return true;}
 const openSource=useCallback((entry:EvidenceRecord)=>{try{const paper=papers.find(p=>p.paperVersionId===entry.anchor.paper_version_id)??null;const opened=append(createSourceView(entry,paper,{x:0,y:0}),true);setSourceMessage(opened?'已打开并定位独立来源视图。':'当前布局无法打开新视图，来源记录保留。');return opened;}catch(error){setSourceMessage(String((error as Error).message));return false;}},[papers,append]);
 useNativeNoteEvents({api:window.paperbusWorkspace,scope:()=>({projectKey:appContext.current.projectKey,workspaceId:getDocument()?.workspace_id??null,active:placementPresence.current.alive&&placementPresence.current.active,writable:['saved','saving'].includes(placementState.current.status)}),acquire:beginProtectedLeave,release:cancelProtectedLeave,prepare:noteHost.prepareReading,refresh:noteHost.refreshNotes,open:openSource,notice:setSourceMessage});
 const selectedResearch=(doc.research_context as ResearchGoalSelection|null|undefined)??null;
 const selectResearch=useCallback((context:ResearchGoalSelection|null)=>{if(!command({type:'SetResearchContext',context}))setSourceMessage('研究目标选择尚未保存，请保留现场并重试。');void refreshResearch();},[command,refreshResearch]);
 async function closeResearch(){if(!researchReady()){setSourceMessage('请先保存或明确放弃目标、筛选和比较中的本地输入。');return;}await refreshResearch();if(!researchReady()){setSourceMessage('返回准备期间产生了新输入，请先保存；研究窗口已保留。');return;}setResearchOpen(false);researchGoalsRef.current=null;setSearchDossierFocus(null);}
 async function openResearch(canContinue:()=>boolean=()=>true){if(!researchReady()){setSourceMessage('请先保存当前研究输入，再打开目标管理。');return false;}if(!await noteHost.prepareReading()||!canContinue())return false;await refreshResearch();if(!canContinue())return false;setResearchOpen(true);return true;}
 function openResearchPaper(id:string){if(!researchReady()){setSourceMessage('请先保存目标中的输入，再打开原文。');return;}const p=papers.find(p=>p.paperVersionId===id);if(!p||!setSelectedId(id))return;append(createCanvasTool('pdf',{x:0,y:0},{entity_id:p.paperVersionId,entity_type:'paper_version',binding:'fixed',revision:1,asset_sha256:p.sha256}),true);setResearchOpen(false);researchGoalsRef.current=null;setSearchDossierFocus(null);}
 // 检索命中 → 研究目标/专题：只认研究库里的真实记录，切换走既有表单门禁，慢响应按令牌丢弃。
 async function navigateSearchTarget(hit:SearchHit):Promise<boolean|string|void>{
  let navigationToken=0;
  const outcome=await navigateToSearchTarget({
   canNavigate:()=>researchReady(),
   beginNavigation:()=>{navigationToken=++searchNavigationToken.current;return navigationToken;},
   isCurrent:token=>token===searchNavigationToken.current,
   listTargets:()=>window.paperbusWorkspace.listResearchGoals(),
   currentSelection:()=>(docRef.current.research_context as ResearchGoalSelection|null|undefined)??null,
   liveSession:()=>researchGoalsRef.current,
   persistSelection:selection=>{const ok=command({type:'SetResearchContext',context:selection});if(ok)void refreshResearch();return ok;},
   focusDossier:id=>setSearchDossierFocus(id),
   openPanel:()=>openResearch(()=>searchNavigationToken.current===navigationToken),
   report:message=>setSourceMessage(message)
  },hit);
  if(outcome.status==='blocked')return outcome.message;
  if(outcome.status==='selected'||outcome.status==='unchanged')return true;
 }
 const openSearchHit=useCallback((hit:SearchHit,query:string):boolean|string|void|Promise<boolean|string|void>=>{
  if(hit.noteId){
   const note=noteHost.notes.find(item=>item.id===hit.noteId);
   if(!note){void noteHost.refreshNotes();return '笔记命中暂不在当前列表，请刷新后重试。';}
   const existing=docRef.current.view_instances.find(view=>view.tool_type==='note'&&view.resource_refs.some(ref=>ref.entity_type==='note'&&ref.entity_id===note.id));
   const view=existing??createCanvasTool('note',{x:0,y:0},{entity_id:note.id,entity_type:'note',binding:'live',revision:note.revision});
   const opened=existing?reveal(existing):append(view,true);
   if(!opened)return '笔记视图尚未打开，请先确认当前保存状态。';
   if(hit.field==='note_body'&&query)pendingSearchFind.current={viewId:view.view_id,query};
   return true;
  }
  if(hit.kind==='goal'||hit.kind==='dossier')return navigateSearchTarget(hit);
  const paper=papers.find(item=>item.paperVersionId===hit.paperVersionId)??null;
  try{
   const view=searchSourceView(hit,paper);
   return append(view,true)||'原文视图尚未打开，请先确认当前保存状态。';
  }catch(error){
   return error instanceof Error?error.message:'无法定位这条检索来源，请刷新检索后重试。';
  }
 },[noteHost.notes,noteHost.refreshNotes,append,reveal,papers,command]); const openExperimentPaper=useCallback((paperVersionId:string)=>{const paper=papers.find(p=>p.paperVersionId===paperVersionId);if(!paper){setSourceMessage('实验绑定论文不在当前资料库；任务与结果保留。');return;}const existing=docRef.current.view_instances.find(v=>v.tool_type==='pdf'&&v.resource_refs.some(r=>r.entity_type==='paper_version'&&r.entity_id===paper.paperVersionId));if(existing){reveal(existing);setSourceMessage('已定位实验绑定论文视图。');return;}const ref={entity_id:paper.paperVersionId,entity_type:'paper_version' as const,binding:'fixed' as const,revision:1,paper_version_id:paper.paperVersionId,asset_sha256:paper.sha256};const opened=append(createCanvasTool('pdf',{x:0,y:0},ref),true);setSourceMessage(opened?'已打开实验绑定论文视图。':'当前布局无法打开绑定论文视图；任务与结果保留。');},[papers,reveal,append]);
 const openResearchEvidence=useCallback((id:string)=>{const item=evidence.getSnapshot().items.find(e=>e.id===id);if(item)openSource(item);else setSourceMessage('当前摘录暂不可用，原矩阵引用保留。');},[evidence,openSource]);
 // 张量核对 → 独立笔记：论文身份只认表单里选中的那一篇，回执与刷新走真实 noteHost。
 const insertTensorNoteToLibrary=useCallback(async(payload:TensorNotePayload):Promise<TensorNoteResult>=>{
  const result=await insertTensorNote(
   {saveNote:input=>window.paperbusWorkspace.saveNote(input),refreshNotes:async noteId=>{await noteHost.refreshNotes(noteId,true);}},
   payload,
   papers.map(p=>p.paperVersionId),
  );
  if(result.status==='saved'){
   // 该笔记已有打开的视图就定位过去；否则已通过 noteHost 刷进可达列表。
   const target=getDocument()?.view_instances.find(v=>v.tool_type==='note'&&v.resource_refs.some(r=>r.entity_type==='note'&&r.entity_id===result.noteId));
   if(target)reveal(target);
  }
  return result;
 },[papers,noteHost.refreshNotes,getDocument,reveal]);

 const selectionNoteTargets=useMemo(()=>[...doc.view_instances.filter(v=>v.tool_type==='note'),...embeddedNotes.filter(n=>(n.owner.local_state as Record<string,unknown>).mode===n.mode).map(n=>n.view),...comparisonNotes.filter(n=>n.visible).map(n=>n.view)].map((v,i)=>({viewId:v.view_id,label:(noteHost.notes.find(n=>n.id===v.resource_refs[0]?.entity_id)?.title??'笔记')+' · 视图 '+(i+1)})),[doc.view_instances,embeddedNotes,comparisonNotes,noteHost.notes]);
 const selectionTargetsNow=useRef(selectionNoteTargets);selectionTargetsNow.current=selectionNoteTargets;
 const [referenceEntry,setReferenceEntry]=useState<EvidenceRecord|null>(null);
 const showReadingReferences=useCallback(async(selection:import('../tools/PdfTool').PdfEvidenceSelection)=>{const entry=await findSelectionEvidence(evidence,selection.anchor);if(!placementPresence.current.alive||!placementPresence.current.active||appContext.current.projectKey!==projectKey)return;if(!entry){setSourceMessage('这段选区尚未保存为摘录。先点摘录或放入笔记，再查看引用位置。');return;}setReferenceEntry(entry);},[evidence,projectKey]);
 const openReferencedNote=async(id:string)=>{if(appContext.current.projectKey!==projectKey||!placementPresence.current.active)throw Error('项目已切换，请在当前项目重新查看引用。');const owner='backlink-'+id;if(!beginProtectedLeave(owner))throw Error('请先确认进行中的保存或采用回执。');try{if(!await noteHost.prepareReading())throw Error('请先保存当前草稿或结束输入法组合。');const currentProject=appContext.current.projectKey,snapshot=await window.paperbusWorkspace.snapshot();if(currentProject!==projectKey||currentProject!==appContext.current.projectKey||!placementPresence.current.active)throw Error('项目已切换，未打开旧笔记。');const note=snapshot.notes.find(n=>n.id===id);if(!note)throw Error('这份笔记已回收或当前不可用，请重新检查引用位置。');await openDuplicatedNote(note,'已打开引用这段原文的笔记。');const view=getDocument()?.view_instances.find(v=>v.tool_type==='note'&&v.resource_refs.some(r=>r.entity_type==='note'&&r.entity_id===id));if(view&&referenceEntry)await revealNoteCitation({viewId:view.view_id,evidenceId:referenceEntry.id,active:()=>appContext.current.projectKey===projectKey&&placementPresence.current.active});setReferenceEntry(null);}finally{cancelProtectedLeave(owner);}};
 const saveReadingSelection=useCallback(async(selection:import('../tools/PdfTool').PdfEvidenceSelection)=>{await saveSelectionEvidence(evidence,selection.anchor);return true;},[evidence]);
 const insertReadingSelection=useCallback(async(selection:import('../tools/PdfTool').PdfEvidenceSelection,target:string|null,image?:NoteImageAsset)=>{
  const stillHere=()=>placementPresence.current.alive&&placementPresence.current.active&&appContext.current.projectKey===projectKey;
  if(!stillHere())return{ok:false,message:'项目已切换，未修改笔记；原选区保留。'};
  const paper=papers.find(p=>p.paperVersionId===selection.anchor.paper_version_id);let opened=false;
  const result=await placeSelectionInNote(evidence,selection.anchor,paper?.fileName??'原件',target,{
   available:id=>stillHere()&&selectionTargetsNow.current.some(item=>item.viewId===id),
   insert:(id,entry)=>noteHost.insertCitation(id,entry),
   create:async(title,paperVersionId,body)=>{
    if(!await noteHost.prepareReading()||!stillHere())return null;
    const note=await noteHost.createNote(title,paperVersionId,body);if(!note)return null;
    if(stillHere())opened=append(createCanvasTool('note',{x:0,y:0},{entity_id:note.id,entity_type:'note',binding:'live',revision:note.revision}),true);
    return note;
   },
  },image);
  const message=result.status==='created'&&!opened?'笔记正文与出处已保存；当前布局未打开视图，可从资料库或笔记列表再次打开。':result.message;
  setSourceMessage(message);return{ok:result.status!=='error',message};
 },[evidence,papers,projectKey,noteHost.insertCitation,noteHost.createNote,noteHost.prepareReading,append]);
 const prepareReadingQuestion=useCallback(async(selection:import('../tools/PdfTool').PdfEvidenceSelection,kind:ReadingQuestionKind,phrase:string,concern?:string)=>{
  const result=await prepareReadingQuestionDraft(evidenceQuestion,anchor=>saveSelectionEvidence(evidence,anchor),selection.anchor,kind,phrase,concern);
  if(result.status==='blocked'){setSourceMessage(result.sourceSaved?'来源已保存，请先确认当前问题操作后再继续。':'请先确认当前未完成的问题操作，原选区保留。');return false;}
  setTab('evidence');setSidebarVisible(true);setSourceMessage(result.keptExisting?'此处已有你的问题，已打开原稿；没有用模板替换。核对后再复制或导出，尚未发送。':'已在摘录中准备带原文位置的疑问；请核对问题后再复制或导出给外部 Agent，尚未发送。');return true;
 },[evidence,evidenceQuestion]);
 const[readingNoteOpening]=useState(()=>new ReadingNoteOpeningSession({create:paper=>noteHost.createNote(('阅读笔记 · '+paper.fileName).slice(0,300),paper.paperVersionId),read:async()=>(await window.paperbusWorkspace.snapshot()).notes,open:note=>openDuplicatedNote(note,'本篇阅读笔记已保存并打开；正文独立，可从资料库再次找到。',true),context:()=>placementPresence.current.alive&&placementPresence.current.active&&appContext.current.projectKey?appContext.current.projectKey+'/'+(getDocument()?.workspace_id??''):null}));
 const readingGoals=useRef(new Map<string,import('../../shared/reading-continuity').ReadingCheckpoint['goal']>());
 function readingGoalKey(paper:PaperAsset){return JSON.stringify([appContext.current.projectKey,getDocument()?.workspace_id??null,paper.paperVersionId,paper.sha256]);}
 const[readingContinuity]=useState(()=>new ReadingContinuitySession(uiRecovery,()=>placementPresence.current.alive&&placementPresence.current.active?appContext.current.projectKey:null));
 const readingContinuityState=useSyncExternalStore(readingContinuity.subscribe,readingContinuity.getSnapshot,readingContinuity.getSnapshot);
 useEffect(()=>{if(!uiApplied||!state.document||!focusedViewId)return;const view=state.document.view_instances.find(v=>v.view_id===focusedViewId),paper=papers.find(p=>view?.resource_refs.some(r=>r.entity_type==='paper_version'&&r.entity_id===p.paperVersionId)),goal=paper?(readingGoals.current.get(readingGoalKey(paper))??(checkpointForPaper(uiRecoveryState.state.reading_checkpoints,uiRecoveryState.state.reading_checkpoint,paper.paperVersionId,paper.sha256)?.goal??'overview')):'overview';readingContinuity.capture(checkpointFromView(view,paper,goal));},[focusedViewId,state.document,uiApplied,readingContinuity,projectKey,papers]);
 useEffect(()=>{const stop=window.paperbusWorkspace.onBeforeClose(()=>readingContinuity.flush()),final=window.paperbusWorkspace.onFinalizeClose?.(()=>!readingContinuity.getSnapshot().pending&&!uiRecovery.get().pending);return()=>{stop();final?.();readingContinuity.dispose();};},[readingContinuity,uiRecovery]);

 async function openReadingJourney(){if(noteHost.isComposing()||noteHost.isPreparingAttachment()||evidenceQuestion.busy){setSourceMessage('请先完成当前输入或图片处理，再打开阅读工作台；内容保持。');return;}setJourneyOpen(true);}
 async function readingNavigation(job:(active:()=>boolean)=>Promise<boolean>){
  const project=appContext.current.projectKey,workspace=getDocument()?.workspace_id,active=()=>!!project&&appContext.current.projectKey===project&&getDocument()?.workspace_id===workspace&&placementPresence.current.alive&&placementPresence.current.active;
  if(!active()||!await readingContinuity.flush()||evidenceQuestion.recovery&&!await evidenceQuestion.recovery.flush()||!active())return false;
  const owner='reader_'+crypto.randomUUID().replaceAll('-','');if(!beginProtectedLeave(owner,true,true))return false;
  try{if(!await noteHost.prepareReading()||!active())return false;return await job(active);}finally{cancelProtectedLeave(owner);}
 }
 async function resumeLastReading(saved:import('../../shared/reading-continuity').ReadingCheckpoint){
  const resumed=await readingNavigation(async active=>{const ui=uiRecovery.get().state,checkpoint=checkpointForPaper(ui.reading_checkpoints,ui.reading_checkpoint,saved.paperVersionId,saved.assetSha256)??saved,paper=papers.find(p=>p.paperVersionId===checkpoint.paperVersionId);if(!paper)throw Error('Reading source unavailable');const result=await resumeReading({checkpoint,paper,api:window.paperbusWorkspace,getDocument,active,prepare:async()=>true,append:view=>append(view,true,true),reveal:view=>reveal(view,true),flush});if(!active())return false;rememberReading(result.view.view_id);readingGoals.current.set(readingGoalKey(paper),checkpoint.goal);readingContinuity.capture(checkpointFromView(result.view,paper,checkpoint.goal));if(result.status==='layout_pending'){setSourceMessage('原文视图已经加入，布局保存尚未确认；请重试原位置，软件会定位已有视图。');return false;}if(!await readingContinuity.flush())return false;return true;});if(resumed)setSelectedId(saved.paperVersionId);return resumed;
 }
 function readingEvidence(source:import('../../shared/evidence-question-api').QuestionSource){const entry=evidence.getSnapshot().items.find(e=>e.lifecycle==='active'&&e.id===source.evidenceId&&e.revision===source.expectedEvidenceRevision&&e.anchor.paper_version_id===source.paperVersionId&&e.anchor.asset_sha256===source.assetSha256),paper=papers.find(p=>p.paperVersionId===source.paperVersionId&&p.sha256===source.assetSha256);if(!entry||!paper||!sourceAnchorForView(entry.anchor,paper,entry.anchor.page_index))throw Error('Reading question source unavailable');return{entry,paper};}
 async function openReadingQuestionSource(source:import('../../shared/evidence-question-api').QuestionSource){return readingNavigation(async active=>{const{entry,paper}=readingEvidence(source);if(!active())return false;const view=createSourceView(entry,paper,{x:0,y:0});if(!append(view,true,true))return false;rememberReading(view.view_id);await flush();return active();});}
 async function continueReadingQuestion(source:import('../../shared/evidence-question-api').QuestionSource){
  const project=appContext.current.projectKey,workspace=getDocument()?.workspace_id,active=()=>!!project&&appContext.current.projectKey===project&&getDocument()?.workspace_id===workspace&&placementPresence.current.alive&&placementPresence.current.active;
  if(!active()||!await readingContinuity.flush()||evidenceQuestion.recovery&&!await evidenceQuestion.recovery.flush()||!await noteHost.prepareReading()||!active())return false;
  readingEvidence(source);if(!await evidenceQuestion.continueReadingQuestion(source)||!active())return false;readingEvidence(source);setTab('evidence');setSidebarVisible(true);return true;
 }
 async function openReadingNote(note:NoteRecord){return readingNavigation(async active=>{const snapshot=await window.paperbusWorkspace.snapshot(),current=snapshot.notes.find(n=>n.id===note.id&&n.lifecycle==='active');if(!current||!active())return false;await openDuplicatedNote(current,'已打开这篇阅读笔记，原正文保持。',true);return active();});}
 async function createReadingNote(){const paper=current;if(!paper)return false;return readingNavigation(async active=>{if(!active())return false;return await readingNoteOpening.run(paper)&&active();});}
 function changeReadingGoal(paperId:string,goal:import('../../shared/reading-continuity').ReadingCheckpoint['goal']){
  const paper=papers.find(item=>item.paperVersionId===paperId),ui=uiRecovery.get().state;
  if(paper)readingGoals.current.set(readingGoalKey(paper),goal);
  const saved=paper?checkpointForPaper(ui.reading_checkpoints,ui.reading_checkpoint,paperId,paper.sha256):null;
  if(saved)readingContinuity.capture({...saved,goal,at:new Date().toISOString()});
 }

 const liveDecisionPapers=useRef(papers);liveDecisionPapers.current=papers;
 function quicklookDecision(view:ToolViewInstance,paper:PaperAsset|null){
  if(!paper||!view.resource_refs.some(ref=>ref.entity_type==='paper_version'&&ref.entity_id===paper.paperVersionId&&ref.asset_sha256===paper.sha256))return undefined;
  const source={paperVersionId:paper.paperVersionId,assetSha256:paper.sha256};
  const workspaceId=doc.workspace_id;
  const current=()=>Boolean(projectKey)&&placementPresence.current.alive&&placementPresence.current.active&&appContext.current.projectKey===projectKey&&appContext.current.workspaceId===workspaceId&&liveDecisionPapers.current.some(item=>item.paperVersionId===source.paperVersionId&&item.sha256===source.assetSha256);
  return {source,ui:uiRecovery,
   onSave:(value:ReadingDecisionChoice)=>saveReadingDecision({ui:uiRecovery,source,value,current}),
   onRetry:async()=>current()&&await uiRecovery.retry()&&current()};
 }
 const render=useCallback((view:ToolViewInstance)=>{
  if(view.tool_type==='image')return <ImageTool view={view} paper={papers.find(p=>p.paperVersionId===view.resource_refs.find(r=>r.entity_type==='paper_version')?.entity_id)??null} onCommand={toolCommand}/>;
  if(view.tool_type==='html')return <HtmlTool onReturnToReading={relatedHtml.canReturn(view.view_id)?()=>relatedHtml.returnFrom(view.view_id):undefined} onOpenOriginal={openOriginalById} view={view} api={window.paperbusWorkspace} group={htmlCaptures} onLocal={onHtmlLocal}/>;
  if(view.tool_type==='pdf'){const asset=papers.find(p=>p.paperVersionId===view.resource_refs.find(r=>r.entity_type==='paper_version')?.entity_id)??null,mode=(view.local_state as Record<string,unknown>).mode;return <PdfTool quicklookDecision={quicklookDecision(view,asset)} savedAnnotations={annotations} savedEvidence={evidence} onAnnotate={selection=>beginAnnotation(selection.anchor)} onShowReferences={showReadingReferences} noteTargets={selectionNoteTargets} onInsertSelection={insertReadingSelection} readingDefinitions={symbolReview} readingHelpApi={window.paperbusWorkspace} onQuestion={prepareReadingQuestion} showClose={false} view={view} asset={asset} onCommand={action=>action.type==='RemoveView'?canvasCommand(action):command(action)} onModeChange={mode=>changeReadingMode(view.view_id,mode)} readingContent={(mode==='skim'||mode==='deep')?<ReadingNotePanel key={mode} owner={view} mode={mode} asset={asset} notes={noteHost.notes} activeView={embeddedNotes.find(n=>n.owner.view_id===view.view_id&&n.mode===mode)?.view} onBind={id=>bindReading(view.view_id,mode,id)} renderNote={noteHost.renderNote}/>:mode==='canvas'?<ResourceMapReader onOpenSource={source=>openMapSource(view,source)} key={view.view_id} owner={view} asset={asset} evidence={evidence} host={mapHost} api={window.paperbusWorkspace} catalogEpoch={artifactEpoch} onBindExisting={map=>bindMapInReader(view.view_id,map)} onRegister={()=>registerMap(view.view_id)} onOpen={openSource} onLegacyUpdate={map=>{const latest=getDocument()?.view_instances.find(v=>v.view_id===view.view_id);if(!latest||readEvidenceMap(latest,asset).status!=='ready')return false;try{return command(mapViewCommand(latest,map));}catch{return false;}}}/>:undefined} onEvidence={saveReadingSelection}/>;}
  if(view.tool_type==='note')return noteHost.renderNote(view);
  if(view.tool_type==='web')return <WebToolCard view={view} onCommand={toolCommand} onOpen={id=>void openBrowserView(id)}/>;
  if(view.tool_type==='compare')return <CompareTool view={view} papers={papers} session={evidence} onCommand={toolCommand} onOpen={openSource} onOpenPaper={source=>openComparisonOriginal({source,api:window.paperbusWorkspace,open:openLibraryResource,active:()=>placementPresence.current.alive&&placementPresence.current.active})} onPrepare={async()=>researchReady()&&await noteHost.prepareReading()} onExport={()=>exportComparison(view.view_id)} renderMatrix={<ResearchMatrixHost view={view} api={window.paperbusWorkspace} papers={papers} snapshot={researchSnapshot} selected={selectedResearch} onCommand={toolCommand} onOpenEvidence={openResearchEvidence} onHandle={matrixHandle}/>} renderNotes={<CompareNotesPanel owner={view} papers={papers} notes={noteHost.notes} activeViews={comparisonNotes.filter(n=>n.owner.view_id===view.view_id)} onBind={(slot,id)=>bindComparison(view.view_id,slot,id)} renderNote={noteHost.renderNote}/>}/>;
  if(view.tool_type==='symbol')return <SymbolReviewTool view={view} papers={papers} session={symbolReview} onCommand={toolCommand} onOpen={openSource}/>;
  if(view.tool_type==='compute')return <ComputeTool key={view.view_id} leaveRegistry={toolLeaves} view={view} onCommand={toolCommand} onPersist={flush}/>;
  if(view.tool_type==='chart')return <ChartDigitizerTool key={view.view_id} view={view} papers={papers} session={chartDigitizer} onCommand={toolCommand} onPersist={flush}/>;
  if(view.tool_type==='proposal'){const versions=[...new Set(doc.view_instances.filter(v=>v.tool_type==='pdf').map(v=>v.resource_refs.find(r=>r.entity_type==='paper_version')?.entity_id).filter((id):id is string=>!!id))],notes=[...new Set(doc.view_instances.filter(v=>v.tool_type==='note').map(v=>v.resource_refs.find(r=>r.entity_type==='note')?.entity_id).filter((id):id is string=>!!id))];return <ProposalPanel key={view.view_id} leaveRegistry={toolLeaves} viewId={view.view_id} api={window.paperbusProposal!} initialDraft={(view.local_state as Record<string,unknown>).review_draft} onDraft={draft=>{const live=getDocument()?.view_instances.find(v=>v.view_id===view.view_id);return Boolean(live&&command({type:'UpdateViewState',view_id:view.view_id,local_state:{...live.local_state as Record<string,unknown>,review_draft:draft}}));}} onPersist={flush} onBusyChange={proposalBusyChanged} scope={{paperVersionIds:versions,noteIds:notes,paperLabels:Object.fromEntries(papers.map(p=>[p.paperVersionId,p.fileName])),noteLabels:Object.fromEntries(noteHost.notes.map(n=>[n.id,n.title]))}} onOpenTarget={id=>{const target=findProposalTargetView(doc.view_instances,id);if(!target){setSourceMessage(PROPOSAL_TARGET_MISSING);return;}if(!reveal(target)){setSourceMessage('目标笔记视图尚未定位，请确认当前布局和保存状态后重试；提案内容保持。');return;}setSourceMessage(PROPOSAL_TARGET_OPENED + ' ' + target.view_id);}}/>;}
  if(view.tool_type==='experiment'){const patch=(value:Record<string,unknown>)=>{const live=getDocument()?.view_instances.find(v=>v.view_id===view.view_id);return Boolean(live&&command({type:'UpdateViewState',view_id:view.view_id,local_state:{...live.local_state as Record<string,unknown>,...value}}));};return <ExperimentPanel key={view.view_id} leaveRegistry={toolLeaves} viewId={view.view_id} api={window.paperbusExperiment} papers={papers.map(p=>({paperVersionId:p.paperVersionId,sha256:p.sha256,fileName:p.fileName}))} initialSelected={String((view.local_state as Record<string,unknown>).selected_task_id??'')} initialDraft={(view.local_state as Record<string,unknown>).form_draft} onDraft={value=>patch({form_draft:value})} onPersist={flush} onSelected={id=>{patch({selected_task_id:id});}} onOpenPaper={openExperimentPaper}/>;}
  if(view.tool_type==='tensor_check')return <TensorCheckTool view={view} papers={papers} session={tensorCheck} onCommand={toolCommand} onPersist={flush} persistence={{status:state.status,pending:state.pending}} onInsertNote={insertTensorNoteToLibrary} noteTargets={noteHost.notes.map(n=>({noteId:n.id,title:n.title,revision:n.revision,body:n.body,paperVersionId:n.paper_version_id??''}))}/>;
  return <div className="wb-tool-pending"><span className={'wb-pending-icon wb-kind-'+view.tool_type}><WorkbenchIcon name={view.tool_type} size={30}/></span><h3>{tools.find(t=>t.id===view.tool_type)?.title??'工具视图'}</h3><p>这个工具暂未启用，可以先安排窗口位置。</p><p>可移动、调整大小，或关闭此视图。</p><span className="wb-pending-label">内容功能尚未启用</span></div>;
 },[doc.workspace_id,projectKey,uiRecovery,selectionNoteTargets,showReadingReferences,insertReadingSelection,saveReadingSelection,prepareReadingQuestion,relatedHtml,relatedHtmlState,papers,command,evidence,noteHost.renderNote,openSource,embeddedNotes,getDocument,mapEpoch,mapHost,artifactEpoch,exportComparison,comparisonNotes,noteHost.notes,noteHost.prepareReading,htmlCaptures,onHtmlLocal,researchSnapshot,selectedResearch,openResearchEvidence,matrixHandle,openExperimentPaper,tensorCheck,insertTensorNoteToLibrary,proposalBusyChanged,flush,state.status,state.pending]);
 function insertSource(viewId:string,entry:EvidenceRecord){
  if(!docRef.current.view_instances.some(v=>v.view_id===viewId&&v.tool_type==='note')&&!embeddedNotes.some(n=>n.view.view_id===viewId&&(n.owner.local_state as Record<string,unknown>).mode===n.mode)&&!comparisonNotes.some(n=>n.view.view_id===viewId&&n.visible)){setSourceMessage('目标笔记视图已关闭，请重新选择。');return;}
  const paper=papers.find(p=>p.paperVersionId===entry.anchor.paper_version_id);
  const label=`${paper?.fileName??'原件'} · 第${entry.anchor.page_index+1}页`.slice(0,500);
  const result=noteHost.insertCitation(viewId,{id:entry.id,label,quote:entry.anchor.quote??''});
  setSourceMessage(result.ok?'已插入目标笔记草稿；点击笔记里的“保存”提交正文。':result.message);
 }

 async function preparePackageExport(attempt:PackagePreparationAttempt){if(webFocus&&(!captureWebReading.current||!await captureWebReading.current()))return false;return prepareResearchPackage({attempt,webActive:()=>false,flushParse:()=>parsePanel.prepareExport(),acquire:owner=>beginProtectedLeave(owner,true,true),release:cancelProtectedLeave,captureHtml:()=>htmlCaptures.capture(),flushMaps:()=>mapHost.flush(),flushNotes:()=>noteHost.preparePackage(),flushDock:()=>!dockFlush.current||dockFlush.current(),flushEvidence:()=>evidence.flush(),flushLayout:flush,bibliographyReady:()=>bibliography.prepareLeave(),researchReady:()=>researchReady(true,true,true,true),notify:setSourceMessage});}
 async function prepareProjection(){if(!evidenceOutline.prepareLeave()||evidenceOutline.getSnapshot().leaving){setSourceMessage('请先确认来源大纲的保存或打开结果，再切换布局。');return false;}if(aiMapPreparation.current||!aiMaps.prepareLeave()){setSourceMessage('请先确认当前 AI 证据图任务回执，再切换布局。');return false;}if(!researchReady(false,true,true,true)){setSourceMessage('请先保存目标或比较中的本地输入，再切换布局。');return false;}if(!await htmlCaptures.capture()){setSourceMessage('HTML 阅读位置尚未确认，请稍后重试。');return false;}if(!await mapHost.flush()){setSourceMessage('导图仍有未确认稿，请保留窗口并重试或查看副本。');return false;}if(dockFlush.current&&!dockFlush.current()){setSourceMessage('停靠布局尚未确认，保持当前工作区。');return false;}if(!await noteHost.prepareProjection())return false;try{await flush();if(!researchReady(false,true,true,true)){setSourceMessage('布局准备期间产生了新研究输入，请先保存；当前布局保留。');return false;}return !noteHost.isComposing();}catch{setSourceMessage('布局保存未确认，保持当前工作区。');return false;}}
 async function switchProjection(next:'canvas'|'docked',template?:'horizontal'|'vertical'|'writing'){
  if(switching)return;setSwitching(true);try{if(!await prepareProjection())return;const current=getDocument();if(!current)return;
   if(next==='docked'){let layout=template?makeDockTemplate(template,current.view_instances.filter(v=>v.tool_type!=='web')):reconcileDock(current.dock_layout,current.view_instances.filter(v=>v.tool_type!=='web'));if(!layout){setSourceMessage('先从工具箱放置文献或笔记，再选择对照布局。');return;}if(template)layout=dockToTree(treeToDock(layout,current.view_instances.filter(v=>v.tool_type!=='web'),title,extent()),current.dock_layout,current.view_instances.filter(v=>v.tool_type!=='web'));if(!command({type:'SetDockLayout',dock_layout:layout}))return;}
   command({type:'SetPresentation',presentation:next,focus_view_id:null});setSourceMessage('');
  }finally{setSwitching(false);}
 }
 async function focusDock(id:string){if(!await prepareProjection())return;const current=getDocument(),view=current?.view_instances.find(v=>v.view_id===id);if(!view)return;command({type:'UpdateViewState',view_id:id,local_state:{...view.local_state as Record<string,unknown>,focus_return_presentation:'docked'}});if(command({type:'SetPresentation',presentation:'focus',focus_view_id:id}))rememberReading(id);}
 async function removeDock(id:string){canvasCommand({type:'RemoveView',view_id:id});}
 const closeHost=useRef({current:getDocument,remove:command,prepare:async(_view:ToolViewInstance)=>false});closeHost.current={...closeHost.current,current:getDocument,remove:command,prepare:async(view:ToolViewInstance)=>{
   if(!mapHost.canRemove(view.view_id))return false;
   if(view.tool_type==='html')return htmlCaptures.captureView(view.view_id);
   if(view.tool_type==='web'){if(webFocus===view.view_id){if(beforeWebClose.current&&!await beforeWebClose.current())return false;setWebFocus(null);}return true;}
   if(['compute','proposal','experiment'].includes(view.tool_type))return toolLeaves.prepare(view);
   if(view.tool_type==='symbol')return symbolReview.prepareViewLeave(view.view_id);
   if(view.tool_type==='chart')return chartDigitizer.prepareViewLeave(view.view_id);
   if(view.tool_type==='tensor_check')return tensorCheck.prepareViewLeave(view.view_id);
   if(['note','pdf','compare','image'].includes(view.tool_type)){if(view.tool_type==='compare'&&[...researchMatrices.current.entries()].some(([key,h])=>key.startsWith(view.view_id+':')&&!h.prepareToLeave().ok))return false;const ids=[...(view.tool_type==='note'?[view.view_id]:[]),...embeddedNotes.filter(n=>n.owner.view_id===view.view_id).map(n=>n.view.view_id),...comparisonNotes.filter(n=>n.owner.view_id===view.view_id).map(n=>n.view.view_id)];return !ids.length||await noteHost.prepareViews(ids);}return researchReady();
 }};const[viewCloser]=useState(()=>new ViewCloseCoordinator({current:()=>closeHost.current.current(),prepare:view=>closeHost.current.prepare(view),remove:c=>closeHost.current.remove(c)}));
 relatedHost.current={current:getDocument,prepare:async ids=>{for(const id of ids){const view=getDocument()?.view_instances.find(v=>v.view_id===id);if(!view||!await closeHost.current.prepare(view))return false;}return true;},open:meta=>{const view=htmlResourceView(meta,{x:0,y:0});if(!append(view,true))return null;setFocusedViewId(view.view_id);return view.view_id;},remember:(id,origin)=>{const parsed=HtmlReadingReturnSchema.safeParse({version:1,...origin});return parsed.success&&onHtmlLocal(id,{reading_return:parsed.data});},flush,validSource:origin=>placementPresence.current.alive&&placementPresence.current.active&&matchesReadingReturn(getDocument(),origin),restore:async origin=>{if(getDocument()?.presentation!==origin.presentation&&!await prepareProjection())return false;if(!relatedHost.current.validSource?.(origin))return false;const current=getDocument()!,owner=current.view_instances.find(v=>v.view_id===origin.ownerId)!;if(owner.tool_type==='pdf'&&origin.mode&&['original','skim','deep','canvas'].includes(origin.mode)&&!rawCommand({type:'UpdateViewState',view_id:owner.view_id,local_state:{...owner.local_state as Record<string,unknown>,mode:origin.mode}}))return false;if(origin.readingPosition){const latest=getDocument()!,patch={...origin.readingPosition};delete patch.note_presentation;const embedded=updateReadingState(latest.view_instances,origin.sourceViewId,patch)??updateCompareNoteState(latest.view_instances,origin.sourceViewId,patch);if(embedded){if(!rawCommand(embedded))return false;}else{const source=latest.view_instances.find(v=>v.view_id===origin.sourceViewId);if(!source||!rawCommand({type:'UpdateViewState',view_id:source.view_id,local_state:{...source.local_state as Record<string,unknown>,...patch}}))return false;}}if((current.presentation!==origin.presentation||current.focus_view_id!==origin.focusViewId)&&!rawCommand({type:'SetPresentation',presentation:origin.presentation,focus_view_id:origin.focusViewId}))return false;if(origin.presentation==='docked'){const latest=getDocument()!,layout=activateDockView(latest.dock_layout,latest.view_instances,origin.ownerId);if(!layout||!rawCommand({type:'SetDockLayout',dock_layout:layout}))return false;}if(!rawCommand({type:'SetViewport',viewport:{...origin.viewport}}))return false;setFocusedViewId(origin.ownerId);focusedInnerView.current={ownerId:origin.ownerId,viewId:origin.sourceViewId};try{await flush();}catch{setSourceMessage('已返回来源阅读；布局保存尚未确认，请保留窗口重试保存。');}return true;},notify:setSourceMessage};

 const deletionOps=useRef({current:getDocument,close:(id:string,before:(view:ToolViewInstance)=>Promise<boolean>)=>viewCloser.close(id,before),command,flush,writable:()=>placementPresence.current.alive&&placementPresence.current.active&&['saved','saving'].includes(placementState.current.status),notify:setSourceMessage});
 deletionOps.current={current:getDocument,close:(id,before)=>viewCloser.close(id,before),command,flush,writable:()=>placementPresence.current.alive&&placementPresence.current.active&&['saved','saving'].includes(placementState.current.status),notify:setSourceMessage};
 const[deletions]=useState(()=>new ResourceDeletionCoordinator(window.paperbusWorkspace,deletionRecovery,{current:()=>deletionOps.current.current(),close:(id,before)=>deletionOps.current.close(id,before),command:c=>deletionOps.current.command(c),flush:()=>deletionOps.current.flush(),writable:()=>deletionOps.current.writable(),notify:message=>deletionOps.current.notify(message)}));deletionBridge.current=deletions;
 async function requestCloseView(id: string) {
  const origin = document.activeElement;
  const originatedInStage = Boolean(origin && stage.current?.contains(origin));
  const result = await viewCloser.close(id);
  if (result === 'blocked') {
   setHtmlCloseOffer(viewCloser.savedPositionOffer(id));
   setSourceMessage('此窗口仍有未确认输入或位置，原内容保留。');
  } else if (result === 'changed') {
   setSourceMessage('窗口绑定已变化，未关闭其他来源。');
  } else if (result === 'closed') {
   setHtmlCloseOffer(current => current?.viewId === id ? null : current);
   setSourceSuccessMessage('视图已关闭，资料仍在库中。可撤销恢复这个窗口。');
   const active = document.activeElement;
   if (!active || active === document.body || (active === origin && originatedInStage)) {
    stage.current?.focus({preventScroll:true});
   }
  }
  return result === 'closed';
 }
 useEffect(()=>{if(htmlCloseOffer&&!doc.view_instances.some(v=>v.view_id===htmlCloseOffer.viewId))setHtmlCloseOffer(null);},[doc.view_instances,htmlCloseOffer]);
 async function closeBrowserTab(id:string){const wasActive=webFocus===id,result=await viewCloser.close(id);if(result!=='closed')return false;if(wasActive){const next=getDocument()?.view_instances.find(v=>v.tool_type==='web'&&v.view_id!==id);if(next)await openBrowserView(next.view_id,null);}return true;}
 async function undoRecycledResource(){
  if(!resourceLifecycle.beginLeave('resource-undo'))return false;
  let restored=false;
  try{
   const undoResourceId=resourceUndo.resourceId;
   restored=await resourceUndo.undo();
   setSourceMessage(resourceUndo.get().message);
   if(restored){
    await onRefresh();
    await noteHost.refreshNotes(undefined,true);
    await refreshGeneratedMapEvidence(evidence);
    await annotations.refresh();
    setArtifactEpoch(n=>n+1);
    const record=[...deletionRecovery.get().records].reverse().find(r=>r.phase==='applied'&&r.resource_id===undoResourceId);
    if(record)await deletions.restoreWindows(record.id);
    stage.current?.focus({preventScroll:true});
   }
   return restored;
  }catch{
   if(restored){
    setSourceMessage('资料还原已确认，但相关列表或窗口恢复未完成。请刷新或重开项目核对，不要重复还原资料。');
    return true;
   }
   setSourceMessage(resourceUndo.get().message||'还原回执尚未确认，原请求保留；请核对后重试。');
   return false;
  }finally{resourceLifecycle.cancelLeave('resource-undo');}
 }
 async function runCanvasHistory(direction:'undo'|'redo'){if(direction==='undo'&&resourceUndo.get().available&&resourceUndo.get().at>=historyState().undoAt)return undoRecycledResource();const before=historyState(),docBefore=getDocument(),id=before[direction],view=id?docBefore?.view_instances.find(v=>v.view_id===id):null,kind=direction==='undo'?before.undoKind:before.redoKind,identity=view?JSON.stringify([docBefore?.workspace_id,view.tool_type,view.state_version,view.resource_refs]):null;if(view&&kind==='RemoveView'&&!await closeHost.current.prepare(view)){setSourceMessage('相关窗口的位置或输入尚未确认，关闭类撤销保持；可先正常关闭并处理该窗口的提示。');return false;}const current=getDocument(),latest=current?.view_instances.find(v=>v.view_id===id);if(historyState().version!==before.version||identity&&JSON.stringify([current?.workspace_id,latest?.tool_type,latest?.state_version,latest?.resource_refs])!==identity){setSourceMessage('等待期间窗口绑定或画布历史已变化，请重新选择撤销或重做。');return false;}return historyAction(direction);}
 function toolCommand(action:ViewCommand){return action.type==='RemoveView'?canvasCommand(action):command(action);}
 const focusEpoch=useRef(0);
 async function scopedCanvasFocus(action:Extract<ViewCommand,{type:'SetPresentation'}>){
  const epoch=++focusEpoch.current,before=getDocument();if(!before)return false;const ids=[...new Set([before.focus_view_id,action.presentation==='focus'?action.focus_view_id:null].filter((id):id is string=>!!id))];
  if(action.presentation==='focus'){const target=before.view_instances.find(v=>v.view_id===action.focus_view_id);if(target?.tool_type==='web'){await openBrowserView(target.view_id);return true;}}
  for(const id of ids){const view=before.view_instances.find(v=>v.view_id===id);if(view&&!await closeHost.current.prepare(view)){if(epoch===focusEpoch.current)setSourceMessage('此窗口的输入或阅读位置尚未保存，聚焦操作暂时保留。');return false;}}
  const current=getDocument();if(!placementPresence.current.alive||epoch!==focusEpoch.current||!current||current.workspace_id!==before.workspace_id||ids.some(id=>JSON.stringify(current.view_instances.find(v=>v.view_id===id)?.resource_refs)!==JSON.stringify(before.view_instances.find(v=>v.view_id===id)?.resource_refs)))return false;
  if(action.presentation==='focus'){const view=current.view_instances.find(v=>v.view_id===action.focus_view_id);if(!view)return false;rawCommand({type:'UpdateViewState',view_id:view.view_id,local_state:{...view.local_state as Record<string,unknown>,focus_return_presentation:'canvas'}});}
  const applied=rawCommand(action);if(applied&&action.presentation==='focus'&&action.focus_view_id)rememberReading(action.focus_view_id);return applied;
 }
 function canvasCommand(action:ViewCommand){if(action.type==='SetPresentation'){const current=getDocument(),returnView=current?.view_instances.find(v=>v.view_id===current.focus_view_id);if(current?.presentation==='canvas'&&action.presentation==='focus'||current?.presentation==='focus'&&(returnView?.local_state as Record<string,unknown>)?.focus_return_presentation!=='docked'&&['focus','canvas'].includes(action.presentation)){void scopedCanvasFocus(action);return false;}}if(action.type==='RemoveView'){void requestCloseView(action.view_id);return false;}if(action.type==='SetPresentation'&&htmlCaptures.size){void htmlCaptures.capture().then(ok=>{if(ok)applyCanvasCommand(action);else setSourceMessage('HTML 阅读位置尚未确认，请稍后重试。');});return false;}return applyCanvasCommand(action);}
 function applyCanvasCommand(action:ViewCommand){if(action.type==='RemoveView'){const target=getDocument()?.view_instances.find(v=>v.view_id===action.view_id);if(!target)return false;const local=target.local_state as Record<string,unknown>;if(target.tool_type==='image'||target.tool_type==='pdf'&&local.mode==='original'&&!embeddedNotes.some(n=>n.owner.view_id===target.view_id)&&mapHost.canRemove(target.view_id))return command(action);}if(action.type!=='SetCanvasRect'&&action.type!=='SetViewport'&&!researchReady(false,action.type==='SetPresentation',action.type==='SetPresentation',action.type==='SetPresentation')){setSourceMessage(!tensorCheck.prepareLeave()?'张量核对中有正在写入或未确认的输入；请先保存输入、等待写入完成或核对原请求回执，再调整布局或关闭视图。':!(action.type==='SetPresentation'?chartDigitizer.prepareProjection():chartDigitizer.prepareLeave())?'图表取数中有未提交的标定、点集或请求；请先保存取数记录，或在没有进行中请求时明确重新取数，再调整布局或关闭视图。':'研究工具、资料检查、目标或比较中有未确认输入；请先保存或确认回执后再调整布局或关闭视图。');return false;}const current=getDocument();if(action.type==='RemoveView'&&!mapHost.canRemove(action.view_id)){setSourceMessage('本地导图稿尚未确认，请先保留副本或重试。');return false;}if(action.type==='SetPresentation'&&action.presentation==='focus'){const view=current?.view_instances.find(v=>v.view_id===action.focus_view_id);if(view)command({type:'UpdateViewState',view_id:view.view_id,local_state:{...view.local_state as Record<string,unknown>,focus_return_presentation:current?.presentation==='docked'?'docked':'canvas'}});}
  if(action.type==='RemoveView'&&current?.view_instances.some(v=>v.view_id===action.view_id&&v.tool_type==='compare')){void noteHost.prepareReading().then(ok=>{if(ok&&researchReady())command(action);else setSourceMessage('请先完成输入或确认草稿保存，再关闭比较视图。');});return false;}
  if(action.type==='SetPresentation'&&action.presentation==='canvas'&&current?.presentation==='focus'){const view=current.view_instances.find(v=>v.view_id===current.focus_view_id);if((view?.local_state as Record<string,unknown>)?.focus_return_presentation==='docked')return command({...action,presentation:'docked'});}
  return command(action);
 }
 useEffect(()=>{if(doc.presentation!=='docked')return;try{const layout=reconcileDock(doc.dock_layout,canvasViews);if(JSON.stringify(layout)!==JSON.stringify(doc.dock_layout))command({type:'SetDockLayout',dock_layout:layout});}catch{setSourceMessage('停靠格式无法解析，原布局保留；可返回自由画布。');}},[doc.presentation,doc.dock_layout,doc.view_instances,command]);
 const mapTitleKey=JSON.stringify(doc.view_instances.filter(v=>v.tool_type==='pdf'&&(v.local_state as Record<string,unknown>).map_resource!==undefined).map(v=>[v.view_id,boundMapTitle(v,mapHost.get(v.view_id).record)]));
 // Title subscriptions follow title data, rather than every viewport event.
 const title=useCallback((view:ToolViewInstance)=>{const local=view.local_state as Record<string,unknown>;if(view.tool_type==='image'){const p=papers.find(p=>p.paperVersionId===view.resource_refs.find(r=>r.entity_type==='paper_version')?.entity_id);return paperLabel(p?.paperVersionId,p?.fileName??'图片原件');}if(view.tool_type==='html')return String(local.html_title??'交互 HTML');if(view.tool_type==='pdf'){const p=papers.find(p=>p.paperVersionId===view.resource_refs.find(r=>r.entity_type==='paper_version')?.entity_id),file=paperLabel(p?.paperVersionId,p?.fileName??'选择 PDF 原件');return local.mode==='canvas'&&local.map_resource!==undefined?'导图 · '+(boundMapTitle(view,mapHost.get(view.view_id).record)??file):file;}return view.tool_type==='proposal'?'外部提案审阅':view.tool_type==='note'?(noteHost.notes.find(n=>n.id===view.resource_refs[0]?.entity_id)?.title??'笔记'):(tools.find(t=>t.id===view.tool_type)?.title??'工具');},[papers,noteHost.notes,mapHost,mapTitleKey,displayPapers]);
 async function startFirstReading(paper:PaperAsset,automatic=true){
  const owner='first-reading-'+crypto.randomUUID();if(!beginProtectedLeave(owner)){setSourceMessage('请先确认正在进行的保存，再打开原文与笔记。');return;}
  try{await firstReading.start(paper,automatic);if(firstReading.getSnapshot().status==='ready')setSourceMessage('');}finally{cancelProtectedLeave(owner);}
 }
 async function retryFirstReading(){const owner='first-reading-retry-'+crypto.randomUUID();if(!beginProtectedLeave(owner)){setSourceMessage('请先确认正在进行的保存，再重试阅读。');return;}try{await firstReading.retry();}finally{cancelProtectedLeave(owner);}}
 async function openReadingWorkspace(){
  if(switching||firstReadingState.status==='busy')return;
  if(!beginProtectedLeave('reading-entry')){setSourceMessage('请先确认正在进行的保存，再打开阅读工作台。');return;}
  try{
   if(firstReadingState.status==='error'){await firstReading.retry();return;}
   const latest=getDocument();if(!latest)return;
   if(!latest.view_instances.length){if(current)await firstReading.start(current,false);else setSourceMessage('先从顶部导入一份资料，原文与独立笔记会直接打开。');return;}
   let view=latest.view_instances.find(v=>v.tool_type==='pdf'&&v.resource_refs.some(r=>r.entity_type==='paper_version'&&r.entity_id===current?.paperVersionId))??latest.view_instances.find(v=>v.tool_type==='pdf');
   if(!view&&resource){view=createCanvasTool('pdf',{x:0,y:0},resource);if(!append(view,true))return;}
   if(!view){setSourceMessage('先导入资料或从工具箱放置阅读器。');return;}
   await switchProjection('docked');reveal(view);
  }finally{cancelProtectedLeave('reading-entry');}
 }
 const focusedWeb=doc.view_instances.find(v=>v.view_id===webFocus&&v.tool_type==='web');
 useEffect(() => { if (webFocus && !focusedWeb) setWebFocus(current => current === webFocus ? null : current); }, [webFocus, focusedWeb]);
 const matchedViews=searchViews(canvasViews,viewQuery,title);
 useSyncExternalStore(appCommands.subscribe,appCommands.getSnapshot,appCommands.getSnapshot);
 appContext.current={projectKey,workspaceId:doc.workspace_id,focusedViewId:doc.view_instances.some(v=>v.view_id===focusedViewId)?focusedViewId:null};
 // The outer window may contain multiple independent readers or editors.
 // Resolving again after an await also catches a rebind with the same view ID.
 const menuChildren=useRef({embeddedNotes,comparisonNotes});
 menuChildren.current={embeddedNotes,comparisonNotes};
 function currentMenuTarget(){
  const scope=appContext.current,live=getDocument(),rawInner=focusedInnerView.current;
  if(!scope.projectKey||!live||live.workspace_id!==scope.workspaceId||!placementPresence.current.alive||!placementPresence.current.active)return null;
  const outer=live.view_instances.find(view=>view.view_id===scope.focusedViewId);if(!outer)return null;
  const state=outer.local_state as Record<string,unknown>;
  const inner=rawInner?.ownerId===outer.view_id&&rawInner.viewId!==outer.view_id?rawInner.viewId:null;
  let target=outer,bindingIdentity:unknown=null;
  if(inner){
   if(outer.tool_type==='pdf'){
    const current=readingOwner(live.view_instances,inner);
    const derived=menuChildren.current.embeddedNotes.find(item=>item.owner.view_id===outer.view_id&&item.view.view_id===inner);
    if(!current||current.owner.view_id!==outer.view_id||current.mode!==state.mode||!derived||derived.note.id!==current.binding.note_id)return null;
    target=derived.view;
    bindingIdentity=[current.mode,current.binding.note_id,current.binding.paper_version_id,current.binding.asset_sha256,current.binding.artifact_id];
   }else if(outer.tool_type==='compare'){
    const current=compareNoteOwner(live.view_instances,inner);
    const derived=menuChildren.current.comparisonNotes.find(item=>item.owner.view_id===outer.view_id&&item.view.view_id===inner&&item.visible);
    if(!current||current.owner.view_id!==outer.view_id||state.comparison_tab!=='notes'||!derived||derived.note.id!==current.binding.note_id)return null;
    if(current.slot!=='brief'&&(!Array.isArray(state.selected_entity_ids)||!state.selected_entity_ids.includes(current.slot)))return null;
    target=derived.view;
    bindingIdentity=[current.slot,current.binding.note_id,current.binding.paper_version_id,current.binding.asset_sha256];
   }else return null;
  }
  const references=(view:ToolViewInstance)=>view.resource_refs.map(ref=>[ref.entity_type,ref.entity_id,ref.binding,ref.binding==='fixed'?ref.revision:null,ref.paper_version_id,ref.asset_sha256]);
  const identity=JSON.stringify([scope.projectKey,live.workspace_id,outer.view_id,outer.tool_type,outer.state_version,references(outer),state.mode,state.comparison_tab,inner,references(target),bindingIdentity]);
  return {outer,target,identity};
 }
 const[commandPalette,setCommandPalette]=useState<{commands:AppCommandId[];scope:AppCommandState['scope'];targetViewId:string|null}|null>(null),[pendingPalette,setPendingPalette]=useState<AppCommand|null>(null);
 const runAppCommand=(id:AppCommandId)=>{void appCommands.dispatch({id}).then(r=>{if(r.status==='rejected')setSourceMessage(r.message);});};
 const menuReady=()=>!pdfImportState.open&&!recycleAnnotation&&annotations.prepareLeave()&&evidenceOutline.prepareLeave()&&!evidenceOutline.getSnapshot().leaving&&!!projectKey&&!commandPalette&&relatedHtmlState.phase==='idle'&&placementPresence.current.alive&&placementPresence.current.active&&!recycleEvidence&&!vaultRecoveryOpen&&!agentTaskOpen&&!journeyOpen&&!advancedOpen&&!researchOpen&&!desktopHelp&&!projectPanel&&!exportTarget&&!projectActionBusy&&!dropBusy&&!switching&&!!getDocument()&&!['loading','read_only','closing','error','conflict'].includes(placementState.current.status);
 useEffect(()=>{const stops:(()=>void)[]=[],bind=(id:AppCommandId,run:()=>AppCommandRunResult|Promise<AppCommandRunResult>,available=menuReady,requiresTarget=false)=>stops.push(appCommands.register(id,{run,available,requiresTarget}));
  bind('help.commands',()=>{const context=appContext.current;if(!context.projectKey||!context.workspaceId)return false;setCommandPalette({commands:appCommands.available().filter(id=>id!=='help.commands'),scope:{projectKey:context.projectKey,workspaceId:context.workspaceId},targetViewId:context.focusedViewId});});
  bind('file.new',()=>setProjectPanel('new'));bind('file.import',()=>importAction.current?importAction.current():false);bind('file.package',()=>packageChooseAction.current?packageChooseAction.current():false);
  for(const[id,kind]of[['file.open','open'],['file.backup','export'],['file.restore','restore']]as const)bind(id,async()=>{if(!projectAction.current)return false;setProjectPanel('package');setProjectActionBusy(true);try{await projectAction.current(kind);}finally{setProjectActionBusy(false);}});
  bind('edit.undo',()=>runCanvasHistory('undo'),()=>menuReady()&&canvasKeyboard.current&&(!!state.canUndo||resourceUndoState.available));bind('edit.redo',()=>runCanvasHistory('redo'),()=>menuReady()&&canvasKeyboard.current&&!!state.canRedo);
  bind('view.close',async()=>{const id=appContext.current.focusedViewId;if(!id)return false;return getDocument()?.view_instances.find(v=>v.view_id===id)?.tool_type==='web'?closeBrowserTab(id):requestCloseView(id);},()=>menuReady()&&!!getDocument()?.view_instances.some(v=>v.view_id===appContext.current.focusedViewId),true);
  const selectReadingTarget = {status:'rejected', message:'请先选中要操作的阅读对象，再执行命令。'} as const;
  const readingTargetChanged = {status:'rejected', message:'阅读对象已变化，请选中要操作的窗口后重试。已有内容保留。'} as const;
  bind('file.save', async () => {
   const target = currentMenuTarget();
   if (!target) return selectReadingTarget;
   const owner = 'menu-save-'+crypto.randomUUID().replaceAll('-','');
   if (!beginProtectedLeave(owner)) return false;
   try {
    if (!await noteHost.prepareReading()) return false;
    if (currentMenuTarget()?.identity !== target.identity) return readingTargetChanged;
    const noteView = target.target.tool_type === 'note' ? target.target.view_id : null;
    if (noteView && !await noteHost.submitView(noteView)) return false;
    if (!await htmlCaptures.capture() || !await mapHost.flush() || !await parsePanel.flushRecovery()) return false;
    if (captureWebReading.current && !await captureWebReading.current()) return false;
    if (dockFlush.current && !dockFlush.current()) return false;
    await evidence.flush();
    await flush();
    setSourceMessage('当前编辑与工作现场已确认保存；其他独立视图的未提交正文仍按各自草稿保留。');
    return true;
   } finally {
    cancelProtectedLeave(owner);
   }
  }, menuReady, true);
  bind('file.export', async () => {
   const target = currentMenuTarget();
   if (!target) return selectReadingTarget;
   if (!await noteHost.prepareReading()) return false;
   const confirmed = currentMenuTarget();
   if (!confirmed || confirmed.identity !== target.identity) return readingTargetChanged;
   setExportTarget(structuredClone(confirmed.target));
   return true;
  }, () => menuReady() && !!getDocument()?.view_instances.find(view =>
   view.view_id === appContext.current.focusedViewId && ['note','pdf','image','html','compare'].includes(view.tool_type)), true);
  bind('file.agent',()=>setAgentTaskOpen(true));bind('help.agent',()=>setAgentTaskOpen(true));bind('file.rename',()=>renameProjectAction.current?.(),()=>menuReady()&&!!renameProjectAction.current);bind('edit.projectFind',()=>setSearchOpen(true));
  bind('edit.find', async () => {
   const snapshot = currentMenuTarget();
   if (!snapshot) return selectReadingTarget;
   const {outer, target} = snapshot;
   if (!['pdf','note','compare'].includes(outer.tool_type)) {
    return {status:'rejected', message:'这个工具暂不支持当前内容查找。可按 Ctrl+Shift+F 检索项目资料。'};
   }
   if (!await noteHost.prepareViews([target.view_id])) return false;
   if (currentMenuTarget()?.identity !== snapshot.identity) return readingTargetChanged;
   setContentFind(old => ({viewId:target.view_id, epoch:(old?.epoch??0)+1,
    label:outer.tool_type==='pdf' && target.view_id===outer.view_id?'当前已显示PDF页':'当前阅读正文'}));
   return true;
  }, menuReady, true);
  bind('view.sidebar',()=>setSidebarVisible(v=>!v));bind('view.canvas',()=>switchProjection('canvas'));bind('view.horizontal',()=>switchProjection('docked','horizontal'));bind('view.vertical',()=>switchProjection('docked','vertical'));bind('view.writing',()=>switchProjection('docked','writing'));
  bind('view.focus',async()=>{const before=getDocument(),id=readingTarget(before?.view_instances??[],appContext.current.focusedViewId===null?lastReadingView.current:before?.view_instances.find(v=>v.view_id===appContext.current.focusedViewId)?.tool_type==='web'?lastReadingView.current:appContext.current.focusedViewId);if(!id){setTab('views');setSidebarVisible(true);setSourceMessage('请在“已打开”选择一个阅读窗口再聚焦。');return false;}rememberReading(id);if(before?.presentation==='canvas')return scopedCanvasFocus({type:'SetPresentation',presentation:'focus',focus_view_id:id});if(!await prepareProjection()||getDocument()?.workspace_id!==before?.workspace_id||!getDocument()?.view_instances.some(v=>v.view_id===id))return false;return canvasCommand({type:'SetPresentation',presentation:'focus',focus_view_id:id});},menuReady,true);
  bind('view.return',async()=>{if(!await prepareProjection())return false;return canvasCommand({type:'SetPresentation',presentation:'canvas',focus_view_id:null});});
  bind('view.all',async()=>{if(!await prepareProjection())return false;const current=getDocument();if(!current?.view_instances.length)return false;const views=current.view_instances.filter(v=>v.tool_type!=='web');if(!views.length)return false;const minX=Math.min(...views.map(v=>v.rect.x)),minY=Math.min(...views.map(v=>v.rect.y)),maxX=Math.max(...views.map(v=>v.rect.x+v.rect.width)),maxY=Math.max(...views.map(v=>v.rect.y+v.rect.height)),box=extent(),cx=(minX+maxX)/2,cy=(minY+maxY)/2,zoom=Math.max(.2,Math.min(2,(box.width-80)/Math.max(1,maxX-minX),(box.height-80)/Math.max(1,maxY-minY),1e7/(Math.max(Math.abs(cx),Math.abs(cy))+1000)));return command({type:'SetViewport',viewport:{...current.viewport,x:Math.max(-1e7,Math.min(1e7,box.width/2-cx*zoom)),y:Math.max(-1e7,Math.min(1e7,box.height/2-cy*zoom)),zoom}});});
  bind('tools.browser',()=>{const id=browserResumeTarget(getDocument()?.view_instances??[],lastBrowser.current);if(id)void openBrowserView(id);else add('web');});
  for(const[id,type]of[['tools.note','note'],['tools.compare','compare'],['tools.symbol','symbol'],['tools.chart','chart'],['tools.tensor','tensor_check'],['tools.compute','compute'],['tools.experiment','experiment']] as const)bind(id,()=>add(type));
  for(const[id,kind]of[['help.start','start'],['help.shortcuts','shortcuts'],['help.about','about'],['help.feedback','feedback']] as const)bind(id,()=>setDesktopHelp(kind),()=>!pdfImportState.open&&!commandPalette&&placementPresence.current.active&&!recycleEvidence&&!vaultRecoveryOpen&&!agentTaskOpen&&!journeyOpen&&!advancedOpen&&!researchOpen&&!desktopHelp&&!projectPanel&&!exportTarget&&!projectActionBusy&&!dropBusy);
  return()=>{for(const stop of stops)stop();};
 });
 useEffect(()=>{if(!projectKey||typeof window.paperbusWorkspace.setAppCommandState!=='function')return;const next:AppCommandState={scope:{projectKey,workspaceId:doc.workspace_id},focusedViewId:appContext.current.focusedViewId,available:appCommands.available()},encoded=JSON.stringify(next);if(encoded===menuPublished.current)return;menuPublished.current=encoded;void window.paperbusWorkspace.setAppCommandState(next).catch(()=>{if(menuPublished.current===encoded)menuPublished.current='';});});
 useEffect(()=>{if(!pendingPalette||commandPalette)return;const request=pendingPalette;setPendingPalette(null);void appCommands.dispatch(request).then(r=>{if(r.status==='rejected')setSourceMessage(r.message);});},[pendingPalette,commandPalette,appCommands]);
 useEffect(()=>{const handler=(event:KeyboardEvent)=>{const action=commandPaletteKey(event);if(!action||Array.from(document.querySelectorAll('[role="dialog"],[role="alertdialog"]')).some(el=>!el.closest('[hidden]')&&getComputedStyle(el).display!=='none'))return;const id=action==='palette'?'help.commands':'help.start';if(!appCommands.available().includes(id))return;event.preventDefault();runAppCommand(id);};window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler);});
 useEffect(()=>{const key=(event:KeyboardEvent)=>{if(event.defaultPrevented||event.isComposing||event.keyCode===229||!workspaceHistoryScope(event.target))return;if(!(event.ctrlKey||event.metaKey)||event.altKey)return;const direction=event.key.toLowerCase()==='y'||event.key.toLowerCase()==='z'&&event.shiftKey?'redo':event.key.toLowerCase()==='z'?'undo':null;if(!direction)return;event.preventDefault();event.stopPropagation();void runCanvasHistory(direction);};window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true);});
 function focusMenuTarget(target:EventTarget){if(!(target instanceof Element))return;if(target.closest('.pb-command-palette')){if(canvasKeyboard.current){canvasKeyboard.current=false;refreshCommandScope(v=>v+1);}return;}if(target.closest('.pb-current-find')){if(canvasKeyboard.current){canvasKeyboard.current=false;refreshCommandScope(v=>v+1);}return;}const scope=workspaceHistoryScope(target);if(canvasKeyboard.current!==scope){canvasKeyboard.current=scope;refreshCommandScope(v=>v+1);}if(target.matches('.wb-canvas-host'))return;const innerId=target.closest('[data-view-id]')?.getAttribute('data-view-id'),el=target.closest('[data-canvas-view],[data-dock-view]'),id=el?.getAttribute('data-canvas-view')??el?.getAttribute('data-dock-view')??null;focusedInnerView.current=id&&innerId?{ownerId:id,viewId:innerId}:null;if(id){setFocusedViewId(id);if(getDocument()?.view_instances.find(v=>v.view_id===id)?.tool_type!=='web')lastReadingView.current=id;}}
 return <PaperDisplayContext.Provider value={displayPapers}><PdfScrollLinkProvider scope={JSON.stringify([projectKey,doc.workspace_id])}><PersistentToolProvider views={canvasViews} renderTool={render} onInteraction={focusMenuTarget}><div className="research-wb" onFocusCapture={e=>focusMenuTarget(e.target)} onPointerDownCapture={e=>focusMenuTarget(e.target)}>
  {commandPalette&&<CommandPalette commands={commandPalette.commands} onClose={()=>setCommandPalette(null)} onChoose={id=>{const targeted=['file.save','file.export','view.focus','view.close','edit.find'].includes(id);setPendingPalette({id,scope:commandPalette.scope,...(targeted&&commandPalette.targetViewId?{targetViewId:commandPalette.targetViewId}:{})});setCommandPalette(null);}}/>}
  <RelatedHtmlDialog session={relatedHtml}/>
  {journeyOpen&&<ReadingJourneyDialog decisions={uiRecoveryState.state.reading_decisions} papers={papers} notes={noteHost.notes} paperId={current?.paperVersionId??''} onSelect={id=>setSelectedId(id)} api={window.paperbusWorkspace} onOpen={request=>openLibraryResource(request,undefined,true)} onClose={()=>setJourneyOpen(false)} onAgent={()=>{setJourneyOpen(false);setAgentTaskOpen(true);}} onNote={createReadingNote} onGoalChange={changeReadingGoal} continuity={{checkpoint:uiRecoveryState.state.reading_checkpoint??null,checkpoints:uiRecoveryState.state.reading_checkpoints,marks:uiRecoveryState.state.reading_question_marks??[],evidence:evidence.getSnapshot().items,questions:evidenceQuestion,pending:readingContinuityState.pending||uiRecoveryState.pending,message:readingContinuityState.message,onResume:resumeLastReading,onSource:openReadingQuestionSource,onContinue:continueReadingQuestion,onMark:(source,value)=>readingContinuity.mark(source,value),onOpenNote:openReadingNote,onRetry:()=>readingContinuity.flush(true)}}/>}
  <RetainedLazyMount active={advancedOpen}><div hidden={!advancedOpen} className={advancedOpen?'pb-agent-backdrop':undefined}><section ref={advancedDialog} tabIndex={-1} className="pb-agent-dialog wb-research-dialog" role={advancedOpen?'dialog':undefined} aria-modal={advancedOpen?true:undefined} aria-label="研究工具与笔记"><header><div><h2>研究工具与笔记</h2><p>当前论文：{paperLabel(current?.paperVersionId,current?.fileName??'尚未选择')}</p></div><button type="button" onClick={closeAdvanced}>返回阅读</button></header>{sourceMessage&&<p role="status">{sourceMessage}</p>}<details className="wb-tool-section"><summary>笔记管理与导出</summary><div className="wb-note-library"><PaperArtifactShelf paper={current??null} epoch={artifactEpoch} onOpen={openArtifact}/><label>选择要管理的笔记<select aria-label="已有笔记" value={selectedNoteRecord?.id??''} onChange={e=>setSelectedNote(e.target.value)}>{noteHost.notes.map(n=><option key={n.id} value={n.id}>{n.title}</option>)}</select></label><button onClick={openExistingNote} disabled={!selectedNoteRecord}>再开笔记视图</button><NativeNoteLaunch noteId={selectedNoteRecord?.id} api={window.paperbusWorkspace} onPrepare={noteHost.prepareReading}/><NoteDuplicatePanel note={selectedNoteRecord??null} session={noteDuplicate} onCopied={openDuplicatedNote} onRefresh={noteHost.refreshNotes}/><NoteMarkdownExport noteId={selectedNoteRecord?.id} revision={selectedNoteRecord?.revision}/><NoteOfficeExport noteId={selectedNoteRecord?.id} revision={selectedNoteRecord?.revision}/>{noteHost.recovery.length>0&&<button onClick={()=>setRecoveryOpen(true)}>待恢复草稿 {noteHost.recovery.length}</button>}</div>{noteHost.notice&&<p className="wb-evidence-status" role="status">{noteHost.notice}</p>}{recoveryOpen&&<NoteDraftRecovery items={noteHost.recovery.map(item=>({...item,hasLiveView:doc.view_instances.some(v=>v.view_id===item.identity.view_id)||embeddedNotes.some(n=>n.view.view_id===item.identity.view_id)||comparisonNotes.some(n=>n.view.view_id===item.identity.view_id)}))} noteTitleOf={id=>noteHost.notes.find(n=>n.id===id)?.title} onRestore={item=>{void restoreNote(item)}} onSaveAsCopy={item=>void noteHost.saveAsCopy(item)} onDiscard={item=>void noteHost.discardDraft(item)} onDismiss={()=>setRecoveryOpen(false)}/>}
</details><details className="wb-tool-section"><summary>阅读成果与外部Agent</summary>   <AiReadingPanel paper={current??null} session={aiReading} onAdopted={async result=>{await noteHost.refreshNotes(result.noteId);setArtifactEpoch(n=>n+1);}}/>   <ResourceUsesPanel api={window.paperbusWorkspace} epoch={artifactEpoch} lifecycleSession={resourceLifecycle} onApplied={async()=>{await onRefresh();await noteHost.refreshNotes(undefined,true);await refreshResearch(true);await refreshGeneratedMapEvidence(evidence);await annotations.refresh();setArtifactEpoch(n=>n+1);}}/><PaperVersionPanel key={current?.paperVersionId??'no-version'} paper={current??null} papers={papers} api={window.paperbusWorkspace} onSelect={id=>{setSelectedId(id);}} onRefresh={onRefresh}/><OriginalSourcePanel paper={current??null} api={window.paperbusWorkspace}/><BibliographyPanel paper={current??null} session={bibliography}/><QualityPanel paper={current??null} session={quality}/><ParsePanel paper={current??null} session={parsePanel} evidence={evidence.getSnapshot().items} onOpenPage={anchor=>{const rep=anchor as EvidenceRecord['anchor'];const existing=evidence.getSnapshot().items.find(e=>e.anchor.paper_version_id===rep.paper_version_id);if(existing)openSource({...existing,anchor:rep});}}/><GeneratedHtmlPanel paper={current??null} notes={noteHost.notes} session={generatedHtml} onPrepare={noteHost.prepareReading} onRefresh={()=>noteHost.refreshNotes()} onGenerated={async()=>{setArtifactEpoch(n=>n+1);}}/><PaperHtmlShelf paper={current??null} api={window.paperbusWorkspace} onOpen={openHtml} onExport={exportHtml} epoch={artifactEpoch}/><EvidenceMapGenerationPanel paper={current??null} session={evidenceMapGeneration} onPrepare={prepareEvidenceMapGeneration} onGenerated={async()=>{await refreshGeneratedMapEvidence(evidence);await annotations.refresh();setArtifactEpoch(n=>n+1);}}/><AiMapPanel paper={current??null} session={aiMaps} onPrepare={prepareAiMapOperation} onAdopted={refreshAiMapShelf}/><PaperMapShelf paper={current??null} api={window.paperbusWorkspace} epoch={artifactEpoch} confirmed={confirmedMapShelf} onInvalidateConfirmation={invalidateConfirmedMapShelf} onOpen={openMap} onCreate={createMap}/><div className="wb-panel-section-title wb-library-title">项目资料 <span>{papers.length} 份</span></div><div className="wb-resource-list">{papers.length?papers.map(p=><button key={p.paperVersionId} className={'wb-resource'+(current?.paperVersionId===p.paperVersionId?' is-active':'')} onClick={()=>setSelectedId(p.paperVersionId)} draggable onDragStart={e=>{if(!setSelectedId(p.paperVersionId)){e.preventDefault();return;}e.dataTransfer.setData('application/x-paperbus-tool','pdf');e.dataTransfer.effectAllowed='copy';}}><span className="wb-resource-pdf"><WorkbenchIcon name="pdf" size={18}/></span><span><strong>{p.fileName}</strong><small>{p.source?.status==='ready'?({png:'PNG',jpeg:'JPEG',txt:'TXT',md:'Markdown',docx:'DOCX'}[p.source.format])+' 原件 · 阅读副本':'PDF 原件'} · {p.pageCount} 页</small></span><span className="wb-resource-dot"/></button>):<div className="wb-library-empty"><WorkbenchIcon name="folder" size={24}/><p>还没有文献</p><small>导入 PDF，或把原件拖到顶部导入区</small></div>}</div><div className="wb-sidebar-tip"><span>随手搭建你的研究空间</span><p>同一工具可多次放置。关闭窗口不会删除资料。</p></div></details></section></div></RetainedLazyMount>
  {pdfImportState.open&&<PdfAnnotationImportDialog session={pdfAnnotationImport} onView={()=>{setTab('evidence');setSidebarVisible(true);}} onDeferred={setSourceMessage} onLocate={(paper,page)=>{if(placementPresence.current.alive&&placementPresence.current.active)openOriginalById(paper.paperVersionId,page,paper.sha256);}}/>}
  {htmlCloseOffer&&<HtmlCloseRecovery offer={htmlCloseOffer} onRetry={()=>void requestCloseView(htmlCloseOffer.viewId)} onCancel={()=>setHtmlCloseOffer(null)} onClose={()=>{if(viewCloser.closeUsingSavedPosition(htmlCloseOffer)){setHtmlCloseOffer(null);setSourceMessage('已关闭这个HTML窗口，原成果仍在资料库；可撤销找回窗口。');}else{setHtmlCloseOffer(null);setSourceMessage('窗口或保存状态已变化，未执行过期的关闭选择，请重新关闭核对。');}}}/>} 
  {contentFind&&<CurrentContentFind {...contentFind} onClose={()=>setContentFind(null)}/>}
  <WriterRecoveryPanel enabled={state.status==='error'||state.status==='conflict'} api={window.paperbusWorkspace} onRecovered={retry}/>

  <header className="wb-appbar"><div className="wb-logo"><span className="wb-logo-mark"><WorkbenchIcon name="grid" size={19}/></span><b>PaperBus</b><span className="wb-brand-tag">RESEARCH WORKSPACE</span></div><div className="wb-project-path"><ProjectIdentity onRegisterRename={bindRenameAction}/></div><div className="wb-appbar-right"><button type="button" aria-label="项目健康与恢复" onClick={()=>setVaultRecoveryOpen(true)} className={'wb-storage'+(recovered?' is-recovered':'')} data-testid="workspace-recovery-status" aria-live="polite" title={recovered?'已读取上一完整提交，当前正文写入已暂停。原始文件保留；请检查恢复状态，或从已有研究包恢复为新项目。':'文献与笔记保存在本机。'}><i/>{recovered?'上一完整提交 · 正文只读':'本地工作区'}</button><button data-testid="open-research-goals" onClick={()=>void openResearch()}>研究目标</button><button disabled={switching||firstReadingState.status==='busy'} onClick={()=>void openReadingJourney()}><WorkbenchIcon name="folder" size={15}/>阅读路线</button></div></header>
  <div hidden={!projectPanel} className={projectPanel?'pb-agent-backdrop':undefined}><section ref={projectDialog} tabIndex={-1} className="pb-agent-dialog" role={projectPanel?'dialog':undefined} aria-modal={projectPanel?true:undefined} aria-label="项目操作"><header><h2>{projectPanel==='new'?'新建研究项目':'项目备份与恢复'}</h2><button type="button" disabled={projectActionBusy} onClick={closeProject}>关闭</button></header><div hidden={projectPanel!=='new'}><NewResearchProject expanded={projectPanel==='new'}/></div><div hidden={projectPanel!=='package'}><ResearchPackageActions onRegisterRun={bindProjectAction} onPrepare={preparePackageExport} onFinished={attempt=>cancelProtectedLeave(attempt.owner)}/></div></section></div>
  {exportTarget&&<ExportCurrentArtifact view={exportTarget} noteRevision={noteHost.notes.find(note=>note.id===exportTarget.resource_refs.find(ref=>ref.entity_type==='note')?.entity_id)?.revision} papers={papers} title={title(exportTarget)} onClose={()=>setExportTarget(null)} onHtml={exportHtml} onCompare={exportComparison}/>}

  <NoteCreationNotice state={noteHost.creationState} onRetry={async()=>{const origin=appContext.current.projectKey,workspaceId=getDocument()?.workspace_id,note=await noteHost.retryCreation();if(!note)return;if(!placementPresence.current.alive||!placementPresence.current.active||appContext.current.projectKey!==origin||getDocument()?.workspace_id!==workspaceId){setSourceMessage('原项目笔记已确认保存，未打开到其他项目；请回原项目笔记库查看。');return;}try{if(!await noteHost.prepareReading())throw Error('Current editing not ready');await openDuplicatedNote(note,'原新建已确认保存并打开，没有重复创建。');}catch{setSourceMessage('笔记已确认保存，当前视图尚未打开；请从笔记库查看已保存内容，不要重新创建。');}}}/>
  {desktopHelp&&<DesktopHelp shortcuts={uiRecoveryState.state.canvas_shortcuts} onShortcuts={async map=>uiRecovery.update({canvas_shortcuts:map})&&await uiRecovery.retry()} kind={desktopHelp} onClose={()=>setDesktopHelp(null)}/>}
  {agentTaskOpen&&<PrepareAgentTaskDialog recovery={uiRecovery} recoveryStatus={uiRecoveryState.status} papers={papers} initialPaperId={current?.paperVersionId} onClose={()=>setAgentTaskOpen(false)}/>}
  <WorkbenchToolbar searchReady={menuReady()} presentation={doc.presentation} sidebarVisible={sidebarVisible} onSidebar={()=>runAppCommand('view.sidebar')} onCommand={runAppCommand} onDock={()=>void switchProjection('docked')} switching={switching} browserOpen={Boolean(focusedWeb)}><ReadingPackageImportPreview compact onRegisterChoose={bindPackageChoose} onDropReady={bindPackageDrop} onImported={async()=>{await onRefresh();await noteHost.refreshNotes();setArtifactState(s=>({epoch:s.epoch+1}));}}/><ImportQueue compact onRegisterStart={bindImportAction} onComplete={batch=>{onRefresh();const imported=batch.items.find(item=>item.status==='imported'&&item.paper)?.paper??batch.items.find(item=>item.status==='duplicate'&&item.paper)?.paper;if(imported){if(!setSelectedId(imported.paperVersionId))return;const c=placementState.current;if(c.document&&(c.persisted||c.document.view_instances.length))void firstReading.start(imported);}}}/></WorkbenchToolbar><ProjectIdentityNotice status={projectIdentityStatus} onRetry={retryProjectIdentity}/>
  {['busy','error'].includes(firstReadingState.status)&&firstReadingState.message&&<div className="wb-first-reading-status" role="status" data-testid="first-reading-status" data-state={firstReadingState.status}>{firstReadingState.message}{firstReadingState.status==='error'&&<button onClick={()=>void retryFirstReading()}>重试打开阅读</button>}</div>}
  {Boolean(evidenceQuestion.recovery?.getSnapshot().entries.length)&&<button className="wb-recovery-notice" data-testid="manual-answer-recovery-notice" onClick={()=>setTab('evidence')}>本项目有 {evidenceQuestion.recovery!.getSnapshot().entries.length} 份回答恢复稿，前往摘录核对</button>}
  <div className="wb-main"><aside id="research-sidebar" className="wb-toolbox" style={sidebarVisible?{width:visualSidebarWidth,minWidth:visualSidebarWidth,flexShrink:0}:{display:'none'}} aria-label="工具箱"><div className="wb-panel-tabs"><button aria-selected={tab==='library'} onClick={()=>setTab('library')}>资料库</button><button aria-selected={tab==='tools'} onClick={()=>setTab('tools')}>工具</button><button aria-selected={tab==='views'} onClick={()=>setTab('views')}>已打开 <span>{canvasViews.length}</span></button><button aria-selected={tab==='evidence'} onClick={()=>setTab('evidence')}>摘录</button></div>
   <div hidden={tab!=='library'}><DeletionRecoveryPanel journal={deletionRecovery} coordinator={deletions} session={resourceLifecycle} onRefresh={async()=>{await onRefresh();await noteHost.refreshNotes(undefined,true);await refreshGeneratedMapEvidence(evidence);await annotations.refresh();setArtifactEpoch(n=>n+1);}}/><ResourceLibrary readingDecisions={uiRecoveryState.state.reading_decisions} onSelectPaper={id=>{if(papers.some(p=>p.paperVersionId===id))setSelectedId(id);else setSourceMessage('该成果的原文目前不可用，未切换到另一篇论文；请先还原或导入匹配原文。');}} onCleanupBusy={proposalBusyChanged} onPrepareDelete={resource=>deletions.prepareDelete(resource)} api={window.paperbusWorkspace} epoch={artifactEpoch+papers.length} onOpen={openLibraryResource} onCompare={openLibraryComparison} onCopy={copyLibraryResource} lifecycleSession={resourceLifecycle} onChanged={async()=>{await onRefresh();await noteHost.refreshNotes(undefined,true);await refreshGeneratedMapEvidence(evidence);await annotations.refresh();setArtifactEpoch(n=>n+1);stage.current?.focus({preventScroll:true});}}/></div>{tab==='tools'?<><button type="button" onClick={()=>runAppCommand('file.new')}>新建研究项目…</button><div className="wb-panel-section-title">工具箱 <span>拖入画布</span></div><WorkbenchToolPalette tools={tools} onActivate={kind=>{const id=({web:'tools.browser',note:'tools.note',compare:'tools.compare',symbol:'tools.symbol',chart:'tools.chart',tensor_check:'tools.tensor',compute:'tools.compute',experiment:'tools.experiment'} as Partial<Record<ToolKind,AppCommandId>>)[kind];if(id)runAppCommand(id);else add(kind);}}/>
<div className="wb-sidebar-actions"><button type="button" onClick={()=>void openReadingJourney()}>阅读路线<small>原文、主线、关键解释与来源</small></button><button type="button" onClick={()=>setAdvancedOpen(true)}>研究工具与笔记…<small>按需查看成果、处理资料或导出笔记</small></button></div></>:tab==='views'?<div className="wb-instance-list"><label className="wb-instance-search">搜索已打开视图<input aria-label="搜索已打开视图" maxLength={200} placeholder="标题、工具或视图 ID" value={viewQuery} onChange={event=>setViewQuery(event.target.value)}/></label><p className="wb-instance-count">{matchedViews.length} / {canvasViews.length} 个视图</p>{!matchedViews.length&&<p className="wb-instance-empty">{viewQuery.trim()?'没有匹配的实例，试试其他标题或工具名。':'画布还没有工具，从工具箱放置一个开始。'}</p>}{matchedViews.map(v=><div key={v.view_id} data-testid={'instance-row-'+v.view_id}><WorkbenchIcon name={v.tool_type} size={17}/><span><strong>{title(v)}</strong><small>视图 {doc.view_instances.findIndex(item=>item.view_id===v.view_id)+1} · {Math.round(v.rect.width)} × {Math.round(v.rect.height)}</small></span><button aria-label={`定位 ${v.view_id}`} title="在画布中定位，倍率不变" onClick={()=>reveal(v)}><WorkbenchIcon name="arrow" size={13}/></button><button aria-label={`聚焦 ${v.view_id}`} onClick={()=>doc.presentation==='docked'?void focusDock(v.view_id):canvasCommand({type:'SetPresentation',presentation:'focus',focus_view_id:v.view_id})}><WorkbenchIcon name="expand" size={13}/></button><button aria-label={`移除 ${v.view_id}`} onClick={()=>canvasCommand({type:'RemoveView',view_id:v.view_id})}><WorkbenchIcon name="close" size={13}/></button></div>)}</div>:null}<div hidden={tab!=='evidence'}><AnnotationShelf onImportPdf={()=>{if(!current){setSourceMessage('请先在资料库选择一篇PDF。');return;}if(!annotations.prepareLeave()||annotations.leaving||!placementPresence.current.alive||!placementPresence.current.active){setSourceMessage('请先确认当前批注草稿或保存，再读取PDF原批注。');return;}if(pdfAnnotationImport.open(current)&&pdfAnnotationImport.get().status==='idle')void pdfAnnotationImport.scan();}} noteCopy={annotationNoteCopy} onCopyNote={entry=>void copyAnnotationNote(entry)} onRetryCopy={()=>void copyAnnotationNote()} session={annotations} papers={papers} onOpen={entry=>{try{const paper=papers.find(p=>p.paperVersionId===entry.anchor.paper_version_id)??null;return append(createSourceView(entry,paper,{x:0,y:0}),true);}catch(error){setSourceMessage(String((error as Error).message));return false;}}} onRecycle={entry=>{if(annotations.prepareLeave())setRecycleAnnotation(entry);}}/><EvidenceShelf onAnnotate={entry=>{if(!beginAnnotation(entry.anchor))setSourceMessage('请先处理当前批注草稿或其他保存，再新建另一条。');}} onRecycle={openEvidenceRecycle} outline={evidenceOutline} onOutlinePrepare={prepareOutline} onOutlineOpen={openOutlineNote} candidateNotes={noteHost.notes} onPlaceCandidate={placeAnswerCandidate} onReferences={setReferenceEntry} session={evidence} papers={papers} onOpen={openSource} noteTargets={selectionNoteTargets.map(item=>({id:item.viewId,label:item.label}))} onInsert={insertSource} questionSession={evidenceQuestion} onQuestionSaved={openQuestionNote}/>{sourceMessage&&<p className="wb-evidence-status" role="status">{sourceMessage}</p>}</div>
   <div className="wb-toolbox-footer"><WorkbenchIcon name="arrow" size={14}/><span>拖放创建 · 标题移动 · 边角缩放</span></div>
  </aside>{sidebarVisible&&<SidebarResizeHandle width={visualSidebarWidth} preferredWidth={sidebarWidth} maximumWidth={sidebarPresentationWidth(workbenchWidth,520,Boolean(webFocus))} onChange={setSidebarWidth} onCommit={width=>uiRecovery.update({sidebar_width:width})}/>}<main className="wb-stage" ref={stage} tabIndex={-1} aria-label="研究工作区">{dropBatch&&<section className="wb-files-drop-receipt nodrag nowheel nopan" aria-label="画布拖入回执"><details open={dropBusy}><summary>拖入资料：{dropBatch.items.filter(i=>i.status==='imported').length} 成功 · {dropBatch.items.filter(i=>i.status==='duplicate').length} 已在库中 · {dropBatch.items.filter(i=>i.status==='error').length} 失败 · {dropBatch.finished}/{dropBatch.total}</summary><ul>{dropBatch.items.map(i=><li key={i.id}><strong>{i.file_name}</strong>：{({queued:'等待',importing:'导入中',imported:'已保存',duplicate:'已在库中',error:'失败',cancelled:'已取消'})[i.status]}{i.message&&<span> · {i.message}</span>}</li>)}</ul></details>{dropBatch.status==='running'&&<button type="button" onClick={()=>void externalDrop.current?.cancel().catch(()=>setSourceMessage('取消回执未确认，请保留窗口后重试。'))}>取消等待项</button>}{!dropBusy&&<><button type="button" onClick={()=>{void window.paperbusWorkspace.importPdfBatch({job_id:dropBatch.job_id}).then(async r=>{if('job_id'in r)setDropBatch(r);await onRefresh();setArtifactEpoch(n=>n+1);}).catch(()=>setSourceMessage('读取回执尚未确认，原件保持。'));}}>刷新回执与资料库</button><button type="button" onClick={()=>setDropBatch(null)}>收起</button></>}</section>}<OperationFeedback message={sourceMessage} transient={sourceTransient} onDismiss={()=>setSourceMessage('' )} onUndo={resourceUndoState.available?()=>void undoRecycledResource():state.canUndo&&historyState().undoKind==='OpenResourceView'?()=>void runCanvasHistory('undo'):undefined}/>{state.document&&(doc.presentation==='docked'?<DockWorkspace workspace={dockDocument} renderTool={render} titleFor={title} onCommand={command} onFocus={id=>void focusDock(id)} onRemove={id=>void removeDock(id)} onFlushReady={callback=>{dockFlush.current=callback;}} isComposing={noteHost.isComposing}/>:<WorkbenchCanvas emptyContent={!welcomeDismissed?<WorkspaceWelcome hasResources={papers.length>0||noteHost.notes.length>0} disabled={!menuReady()} onCommand={runAppCommand} onLibrary={()=>{setTab('library');setSidebarVisible(true);}} onDismiss={()=>setWelcomeDismissed(true)}/>:undefined} currentViewId={lastReadingView.current} onActiveViewChange={rememberReading} onChooseReading={()=>{setTab('views');setSidebarVisible(true);}} shortcuts={uiRecoveryState.state.canvas_shortcuts} onHistory={direction=>void runCanvasHistory(direction)} canUndo={state.canUndo} canRedo={state.canRedo} workspace={doc} onCommand={canvasCommand} renderTool={render} titleFor={title} resource={resource} onPlace={place} onFilesDropRejected={setSourceMessage} onFilesDrop={(files,point,directory)=>{void dropExternalFiles(files,point,directory);}} onLibraryDrop={request=>{void openLibraryResource(request).catch(()=>setSourceMessage('资料未能放到画布，原成果保留；请刷新资料库后重试。'));}} onMapDrop={(ticket,point)=>void dropMap(ticket,point)}/>)}{state.document&&!canvasViews.length&&<div className="wb-canvas-welcome"><span className="wb-welcome-icon"><WorkbenchIcon name="grid" size={25}/></span><small>MAKE ROOM FOR YOUR IDEAS</small><h1>从一篇文献，开始研究</h1><p>从顶部导入资料，直接打开原文与独立笔记。<br/>也可以从左侧拖入工具，自由搭建工作区。</p><button onClick={()=>add('pdf')}><WorkbenchIcon name="plus" size={16}/>放置 PDF 阅读器</button><span className="wb-welcome-shortcut">或者先从顶部导入一篇文献</span></div>}</main>{focusedWeb&&<ReadingErrorBoundary key={focusedWeb.view_id} surface="web"><BrowserWorkbenchPanel searchEngine={uiRecoveryState.state.browser_search_engine??'baidu'} onSearchEngineChange={engine=>uiRecovery.update({browser_search_engine:engine})} views={doc.view_instances.filter(v=>v.tool_type==='web')} onSelectTab={id=>void openBrowserView(id)} onNewTab={()=>add('web')} onCloseTab={id=>void closeBrowserTab(id)} bookmarks={uiRecoveryState.state.browser_bookmarks??defaultBrowserBookmarks} onBookmarksChange={items=>uiRecovery.update({browser_bookmarks:items})} key={focusedWeb.view_id} view={focusedWeb} flush={flush} onNotice={setSourceMessage} onReading={saveWebReading} onDismiss={()=>setWebFocus(null)} onCloseReady={save=>{beforeWebClose.current=save;}} onSnapshotReady={save=>{captureWebReading.current=save;}} occluded={pdfImportState.open||Boolean(recycleAnnotation)||Boolean(referenceEntry)||Boolean(webSelection)||agentTaskOpen||journeyOpen||advancedOpen||researchOpen||!!desktopHelp||!!projectPanel||!!exportTarget||searchOpen||!!contentFind||vaultRecoveryOpen} onFraction={fraction=>{const current=getDocument()?.view_instances.find(v=>v.view_id===focusedWeb.view_id);if(current)command({type:'UpdateViewState',view_id:current.view_id,local_state:{...current.local_state as object,browser_panel_fraction:fraction}});}}/></ReadingErrorBoundary>}{!focusedWeb&&doc.view_instances.some(v=>v.tool_type==='web')&&<BrowserRail count={doc.view_instances.filter(v=>v.tool_type==='web').length} onRestore={()=>runAppCommand('tools.browser')} onClose={()=>{void (async()=>{for(const view of getDocument()?.view_instances.filter(v=>v.tool_type==='web')??[]){if(!await closeBrowserTab(view.view_id))break;}})();}}/>}</div>
  {referenceEntry&&<EvidenceBacklinks entry={referenceEntry} api={window.paperbusWorkspace} onClose={()=>setReferenceEntry(null)} onOpenNote={openReferencedNote}/>}{webSelection&&<WebSelectionReturnDialog notes={noteHost.notes} onPlaceCandidate={placeAnswerCandidate} capture={webSelection} evidence={evidence.getSnapshot().items} session={evidenceQuestion} onDismiss={()=>{webSelectionNow.current=null;setWebSelection(null);}} onSaved={async result=>{webReturnNavigation.current=true;try{await openQuestionNote(result);}finally{webReturnNavigation.current=false;}}}/>}
  {searchOpen&&<SearchPanel api={window.paperbusWorkspace} onOpenHit={openSearchHit} onClose={()=>{searchNavigationToken.current+=1;setSearchOpen(false);const pending=pendingSearchFind.current;pendingSearchFind.current=null;if(pending)setContentFind(old=>({viewId:pending.viewId,epoch:(old?.epoch??0)+1,label:'当前笔记',initialQuery:pending.query}));}}/>}
  {researchOpen&&<div className="research-desk-backdrop"><section className="research-desk" role="dialog" aria-modal="true" aria-label="研究目标与文献筛选"><header><div><h2>研究目标与文献筛选</h2><p>复用已有文献，为每个课题保留独立用途与筛选理由。</p></div><button data-testid="close-research-goals" onClick={()=>void closeResearch()}>保存后返回工作台</button></header>{sourceMessage&&<p role="status" style={{padding:"8px 20px",margin:0}}>{sourceMessage}</p>}<div className="research-desk-body"><ResearchGoalsPanel api={window.paperbusWorkspace} recoveryApi={window.paperbusWorkspace} papers={papers} focusedDossierId={searchDossierFocus} initialSelection={selectedResearch} onSelectionChange={selectResearch} onOpenPaper={openResearchPaper} sessionRef={researchGoalsRef}/></div></section></div>}
  {['error','conflict','read_only'].includes(uiRecoveryState.status)&&<section className="wb-source-message" role="status"><p>{uiRecoveryState.message||'界面恢复尚未确认，旧文件保留。'}</p>{uiRecoveryState.status!=='read_only'&&<button onClick={()=>void uiRecovery.retry()}>{uiRecoveryState.readConfirmed?'重试界面输入保存':'重新读取界面现场'}</button>}{uiRecoveryState.readConfirmed&&<details><summary>本地输入副本（未确认时可先复制保留）</summary><textarea readOnly aria-label="界面本地恢复副本" value={JSON.stringify(uiRecoveryState.state,null,2)} rows={8}/></details>}</section>}
  {recycleAnnotation&&<AnnotationRecycleDialog entry={recycleAnnotation} session={resourceLifecycle} onClose={()=>setRecycleAnnotation(null)} onApplied={async()=>{await annotations.refresh();await onRefresh();setArtifactEpoch(n=>n+1);}}/>}
  {recycleEvidence&&<EvidenceRecycleDialog entry={recycleEvidence} session={resourceLifecycle} onClose={()=>setRecycleEvidence(null)} onApplied={async()=>{await refreshGeneratedMapEvidence(evidence);await annotations.refresh();await onRefresh();setArtifactEpoch(n=>n+1);}}/>}
  <CanvasSaveFeedback state={state} onRetry={retry}/>{vaultRecoveryOpen&&<VaultRecoveryPanel onRefresh={onRefresh} api={window.paperbusWorkspace} onClose={()=>setVaultRecoveryOpen(false)}/>}
  {state.status==='conflict'&&state.code==='STALE_CANVAS_REVISION'&&<ConflictResolutionNotice subject="布局" onResolve={async()=>{if(!await noteHost.prepareProjection())return false;const ok=await resolveCanvasConflict();if(ok)setSourceMessage('已保留双方布局副本，并保存本窗口的布局操作。');return ok;}}/>}
  {noteHost.draftState.status==='conflict'&&noteHost.draftState.code==='STALE_DRAFT_GENERATION'&&<ConflictResolutionNotice subject="草稿" onResolve={noteHost.resolveDraftConflict}/>}
  <footer className="wb-statusbar">{annotationState.draft&&<button type="button" title={"本机保留的批注草稿 · 第 "+(annotationState.draft.anchor.page_index+1)+" 页"} onClick={()=>{setSidebarVisible(true);setTab('evidence');requestAnimationFrame(()=>stage.current?.closest('.research-wb')?.querySelector<HTMLTextAreaElement>('.pb-annotation-editor textarea')?.focus({preventScroll:true}));}}>继续编辑批注</button>}<span><i/>数据保存在本机</span><span>{papers.length} 份原件 <b>·</b> {canvasViews.length} 个文献视图</span><span data-testid="note-draft-state">{['error','conflict'].includes(noteHost.draftState.status)?'草稿未保存，本地保留':noteHost.draftState.status==='read_only'?'草稿只读':noteHost.draftState.pending>0?'草稿保存中…':noteHost.draftState.persisted?'草稿已保存':'草稿就绪'}{['error','conflict'].includes(noteHost.draftState.status)&&noteHost.draftState.pending>0&&<button data-testid="retry-note-drafts" disabled={noteHost.retryPending} onClick={()=>void noteHost.retryDrafts()}>重试草稿保存</button>}</span><span className="wb-status-right" data-testid="workbench-persistence" data-state={state.status}>{state.status==='saved'?(state.persisted?'布局已保存':'画布就绪'):state.status==='saving'?'正在保存布局…':state.status==='error'?(state.document?'布局未保存，当前修改仍保留':'布局尚未读取，原文件保留'):state.status==='conflict'?'布局冲突，当前修改仍保留':state.status==='read_only'?'布局只读，原文件保留':state.status==='closing'?'正在关闭…':'正在恢复布局…'}</span></footer>
 </div></PersistentToolProvider></PdfScrollLinkProvider></PaperDisplayContext.Provider>;
}

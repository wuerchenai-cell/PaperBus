import type {AssetRecoveryApi} from './asset-recovery-api';
import type {PdfReadingExportApi} from './pdf-reading-export-api';
import type {UiProblemApi} from './ui-problem-api';
import type {EvidenceOutlineApi} from './evidence-outline-api';
import type{StorageCleanupApi}from'./storage-cleanup-api';
import type {ConflictCopyApi} from './conflict-copy-api';
import type {VaultRecoveryApi} from './vault-recovery-api';
import type {WorkbenchUiApi} from './workbench-ui-api';
import type {DeletionRecoveryApi} from './deletion-recovery-api';
import type {AppCommandApi} from './app-command';
import type {ProjectDisplayApi} from './project-display-api';
import type {AgentGuideApi} from './agent-guide-api';
import type {ResourceLibraryApi} from './resource-library-api';
import type {ReadingPackageApi} from './reading-package-api';
import type {PackageImportOrigin} from './package-import-api';
import type{PaperVersionApi}from'./paper-version-api';
import type{NativeNoteWorkspacePort}from'./native-note-window-port';
import type{ResourceLifecycleApi}from'./resource-lifecycle-api';
import type {WriterRecoveryApi} from './writer-recovery-api';
import type{ResourceReferenceApi}from'./resource-reference-api';
import type{AiMapUiApi}from'./ai-map-ui-api';
import type{ResearchRecoveryApi}from'./research-recovery-api';
import type{ResearchComparisonApi}from'./research-comparison-api';
import type{ResearchGoalApi}from'./research-goal-api';
import type {SearchApi} from './search-api';
import type{SymbolReviewApi}from'./symbol-review-api';
import type{SymbolRecoveryApi}from'./symbol-recovery-api';
import type{TensorCheckApi}from'./tensor-check-api';
import type{ChartDigitizerApi}from'./chart-digitizer-api';
import type{DocumentQualityApi}from'./document-quality-api';
import type{ParseApi}from'./parse-api';
import type{OfficeExportApi}from'./office-export-api';
import type{ParseRecoveryApi}from'./parse-recovery-api';
import type{ManualAnswerApi}from'./manual-answer-api';
import type{ManualAnswerRecoveryApi}from'./manual-answer-recovery-api';
import type{ManualQuestionApi}from'./manual-question-api';
import type{EvidenceQuestionApi}from'./evidence-question-api';
import type{EvidenceMapGenerationApi}from'./evidence-map-generation-api';
import type{HtmlExportApi}from'./html-export-api';
import type{GeneratedHtmlApi}from'./generated-html-api';
import type{ComparisonExportApi}from'./comparison-export-api';
import type{AiProvenance,AiReadingApi}from'./ai-reading-api';
import type{NoteDuplicateApi}from'./note-duplicate-api';
import type{BibliographyApi}from'./bibliography-api';
import type{OriginalSourceApi,PaperSourceInfo}from'./source-api';
import type{PaperHtmlApi}from'./html-artifact-api';
import type{PaperMapApi}from'./map-artifact-api';
import type { EntityHeader, VersionedBody, EvidenceAnchor } from "./domain";
import type { ImportBatchSnapshot } from './import-api';
import type {CanvasApi} from './canvas-api';
import type {DraftsApi} from './draft-api';
import type {EvidenceApi} from './evidence-api';
import type {WebToolApi} from './web-tool-api';
import type {WebSelectionApi} from './web-selection-api';
import type {NoteImageApi} from './note-image-api';
import type {NoteHistoryApi} from './note-history-api';
import type {FormulaOcrApi} from './formula-ocr-api';
import type {ExportApi} from './export-api';
import type{ResearchPackageApi}from'./research-package-api';
import type{ProjectCreationApi}from'./project-create-api';
import type{PaperArtifactApi}from'./paper-artifact-api';
import type{ProjectContext}from'./project-context';
import type{ComputeApi}from'./compute-api';

export interface NoteCopyOrigin {
  version: 1;
  note_id: string;
  note_revision: number;
  source_commit_id: string;
  note_object_sha256: string;
}
import type{ManualAnswerRecord}from'./manual-answer-api';
export interface NoteRecord extends EntityHeader {
  package_import?:PackageImportOrigin;
  manual_answer?:ManualAnswerRecord;
  entity_type: "note";
  title: string;
  note_scope: "standalone" | "paper" | "goal" | "dossier";
  body: VersionedBody;
  ai_provenance?: AiProvenance;
  copied_from?: NoteCopyOrigin;
  paper_version_id?: string;
  goal_id?: string;
  dossier_id?: string;
}
export interface PaperAsset {
  source?:PaperSourceInfo;
  paperId: string;
  paperVersionId: string;
  assetId: string;
  sha256: string;
  fileName: string;
  pageCount: number;
}
export type ReadingMode = "original" | "skim" | "deep" | "canvas";
export interface ReaderView {
  pageIndex: number;
  zoom: number;
}
export interface SaveNoteResult {
  status: "saved" | "conflict" | "error";
  note?: NoteRecord;
  message?: string;
  code?:string;
}
export interface SaveNoteInput {
  /** Creation only; canonical paper-scoped notes retain this binding on edits. */
  paperVersionId?:string;
  noteId?: string;
  title: string;
  body: VersionedBody;
  expectedRevision: number;
  idempotencyKey: string;
}
export interface WorkspaceSnapshot {
  /** Derived presentation only; never persisted as a second note authority. */
  noteOrigins?:Record<string,import('../domain/notes/note-origin').NoteOrigin>;
  compatibility?: {readOnly:true;code:'CANONICAL_FORMAT_READ_ONLY';unsupportedEntityIds:string[];invalidTimestampEntityIds?:string[]};
  revision: number;
  notes: NoteRecord[];
  papers: PaperAsset[];
  recovered: boolean;
}
export interface BrowserRequest {
  action:
    | "open"
    | "navigate"
    | "back"
    | "forward"
    | "reload"
    | "close"
    | "bounds"
    | "overlay"
    | "focus";
  url?: string;
  bounds?: { x: number; y: number; width: number; height: number };
  overlay?: boolean;
  nativeFocus?: boolean;
}
export interface BrowserState {
  visible: boolean;
  url: string;
  title: string;
  loading: boolean;
  error: string | null;
}
import type {AnnotationApi} from "./annotation-api";
import type {PdfAnnotationImportApi} from "./pdf-annotation-import-api";
import type {NoteConnectionsApi} from './note-connections-api';
export interface WorkspaceApi extends NoteConnectionsApi, PdfAnnotationImportApi, AnnotationApi, AssetRecoveryApi, PdfReadingExportApi, EvidenceOutlineApi, UiProblemApi, FormulaOcrApi, NoteHistoryApi, NoteImageApi, WebSelectionApi, VaultRecoveryApi, ConflictCopyApi, StorageCleanupApi, DeletionRecoveryApi, WorkbenchUiApi, AppCommandApi, ProjectDisplayApi, AgentGuideApi, ResourceLibraryApi, ReadingPackageApi, WriterRecoveryApi, PaperVersionApi, OfficeExportApi, ParseRecoveryApi, NativeNoteWorkspacePort, ComputeApi, ManualAnswerRecoveryApi, ResourceLifecycleApi, ResourceReferenceApi, AiMapUiApi, ResearchRecoveryApi, ResearchComparisonApi, ResearchGoalApi, SymbolReviewApi, ChartDigitizerApi, SymbolRecoveryApi, TensorCheckApi, EvidenceQuestionApi, ManualQuestionApi, ManualAnswerApi, EvidenceMapGenerationApi, HtmlExportApi, GeneratedHtmlApi, ComparisonExportApi, AiReadingApi, CanvasApi, DraftsApi, EvidenceApi, WebToolApi, ExportApi, ResearchPackageApi, ProjectCreationApi, PaperArtifactApi, PaperMapApi, PaperHtmlApi, OriginalSourceApi, BibliographyApi, NoteDuplicateApi, DocumentQualityApi, ParseApi, SearchApi {
  getProjectContext():Promise<ProjectContext>;
  snapshot(): Promise<WorkspaceSnapshot>;
  importLocalBatch(input?:{job_id:string;cancel?:boolean}):Promise<ImportBatchSnapshot|{status:'cancelled'}>;
  importDocumentBatch(input?:{job_id:string;cancel?:boolean}):Promise<ImportBatchSnapshot|{status:'cancelled'}>;
  importTextBatch(input?:{job_id:string;cancel?:boolean}):Promise<ImportBatchSnapshot|{status:'cancelled'}>;
  importDroppedDocuments(files:File[]):Promise<ImportBatchSnapshot>;
  importPdfBatch(input?:{job_id:string;cancel?:boolean}):Promise<ImportBatchSnapshot|{status:'cancelled'}>;
  importDroppedPdfs(files:File[]):Promise<ImportBatchSnapshot>;
  importPdf(): Promise<{
    status: "imported" | "cancelled" | "error";
    paper?: PaperAsset;
    message?: string;
  }>;
  readAsset(assetId: string): Promise<Uint8Array>;
  saveNote(input: SaveNoteInput): Promise<SaveNoteResult>;
  browser(request: BrowserRequest): Promise<BrowserState>;
  /** Read-only native browser lifecycle updates; returns an unsubscribe function. */
  onBrowserState?(listener: (state: BrowserState) => void): () => void;
  loadLayout(): Promise<{ ratio: number }>;
  saveLayout(input: { ratio: number }): Promise<void>;
  saveEvidence(
    anchor: EvidenceAnchor,
  ): Promise<{ status: "saved" | "error"; message?: string }>;
}
declare global {
  interface Window {
    paperbusWorkspace: WorkspaceApi;
  }
}

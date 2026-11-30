import {MissingAssetRecoveryService} from './store/MissingAssetRecoveryService';
import {LibraryAttachmentExportService} from './reading-packages/LibraryAttachmentExportService';
import {chooseNewExportPath} from './export/NewExportPath';
import {waitForImportsForClose} from './import/ImportCloseBarrier';
import {ResourceLibraryService} from './reading-packages/ResourceLibraryService';
import {ReadingPackageSourceRegistry} from './reading-packages/ReadingPackageSourceRegistry';
import {createApplicationMenu} from './menu/createApplicationMenu';
import {AppCommandStateSchema,type AppCommandState} from '../shared/app-command';
import {WorkbenchUiStore} from './workspace/WorkbenchUiStore';
import {DeletionRecoveryStore} from './resources/DeletionRecoveryStore';
import {ProjectDisplayMetadata} from './workspace/ProjectDisplayMetadata';
import {AgentGuideService} from './agent-guide/AgentGuideService';
import type {ReadingOriginalRenderers} from './reading-packages/ReadingOriginalPreparation';
import {ReadingPackagePreviewService} from './reading-packages/ReadingPackagePreviewService';
import {ReadingPackageImportService} from './reading-packages/ReadingPackageImportService';
import {ReadingPackageCatalog} from './reading-packages/ReadingPackageCatalog';
import {registerReadingPackageIpc} from './reading-packages/ReadingPackageIpc';
import {VaultStore} from './store/VaultStore';
let readingPackageImporter:ReadingPackageImportService|null=null;
let disposeReadingPackageIpc:(()=>void)|null=null;
import{NativeNoteLayoutStore}from'./notes/NativeNoteLayoutStore';
import{NativeNoteHost}from'./notes/NativeNoteHost';
import{NativeNoteWindowManager}from'./notes/NativeNoteWindowHostManager';
import {revealReadingWorkspace,requestWorkspaceClose,deliverNativeNoteEvent} from './notes/workspace-note-navigation';
import{NativeOpenSchema}from'../shared/native-note-runtime';
import{ResourceReferenceService}from'./resources/ResourceReferenceService';
import{StorageCleanupService}from'./resources/StorageCleanupService';
import{ResourceLifecycleService}from'./resources/ResourceLifecycleService';
import{AiMapDesktopService}from'./maps/AiMapDesktopService';
import{ResearchRecoveryStore}from'./research/ResearchRecoveryStore';
import{ParseRecoveryStore}from'./parse/ParseRecoveryStore';
import{ParseRecoveryExportService}from'./parse/ParseRecoveryExportService';
import{ComparisonMatrixService}from'./research/ComparisonMatrixService';
import{ResearchGoalService}from'./research/ResearchGoalService';
import{SymbolReviewService}from'./symbols/SymbolReviewService';
import{TensorCheckService}from'./tensor/TensorCheckService';
import{SymbolRecoveryStore}from'./symbols/SymbolRecoveryStore';
import{ChartDigitizerService}from'./chart/ChartDigitizerService';
import{ChartDigitizerExporter}from'./chart/ChartDigitizerExport';
import{DocumentQualityService}from'./quality/DocumentQualityService';
import{ParseService}from'./parse/ParseService';
import{LocalSearchService}from'./search/LocalSearchService';
import{ExperimentService}from'./experiments/ExperimentService';
import{EvidenceMapGenerationService}from'./maps/EvidenceMapGenerationService';
import{HtmlExportService}from'./export/HtmlExportService';
import{GeneratedHtmlService}from'./html/GeneratedHtmlService';
import{ComparisonExportService}from'./export/ComparisonExportService';
import{initializePortableStorage,finalizePortableSession}from'./storage/PortableStorage';
import{ManualAnswerService}from'./ai/ManualAnswerService';
import{registerManualAnswerIpc}from'./ai/ManualAnswerIpc';
import{ManualAnswerRecoveryService}from'./ai/ManualAnswerRecoveryService';
import{registerManualAnswerRecoveryIpc}from'./ai/ManualAnswerRecoveryIpc';
import{ManualQuestionCopyService}from'./ai/ManualQuestionCopyService';
import{registerManualQuestionIpc}from'./ai/ManualQuestionIpc';
import{EvidenceQuestionService}from'./ai/EvidenceQuestionService';
import{QuestionExportSchema,QuestionSourceSchema}from'../shared/evidence-question-api';
import {EvidenceOutlineService} from './notes/EvidenceOutlineService';
import{AiReadingService}from'./ai/AiReadingService';
import{ProposalService}from'./proposals/ProposalService';
import proposalSchema from'../shared/schemas/proposal.schema.json';
import{ProposalExportSchema}from'../shared/proposal-api';
import{AiExportSchema}from'../shared/ai-reading-api';
import{ArtifactSourceSchema}from'../shared/paper-artifact-api';
import{NoteDuplicateService}from'./notes/NoteDuplicateService';
import{OriginalSourceExportService}from'./export/OriginalSourceExportService';
import {AnnotationService} from './annotations/AnnotationService';
import {PdfAnnotationImportService} from './annotations/PdfAnnotationImportService';
let pdfAnnotationImporter:PdfAnnotationImportService|null=null;
import {PdfReadingExportService} from './export/PdfReadingExportService';
import{renderPlainTextPdf}from'./import/NativeTextPdf';
import{BibliographyService}from'./bibliography/BibliographyService';
import{BibliographyRecoveryStore}from'./bibliography/BibliographyRecoveryStore';
import{BibliographyExportService}from'./bibliography/BibliographyExportService';
import{renderDocxPdf}from'./import/NativeDocxPdf';
import{renderMarkdownPdf}from'./import/NativeMarkdownPdf';
import{PaperHtmlStore}from'./workspace/PaperHtmlStore';
import{HtmlFrameRegistry}from'./html/HtmlFrameRegistry';
import{ImportPaperHtmlSchema}from'../shared/html-artifact-api';
import{PaperMapStore}from'./workspace/PaperMapStore';
import { app, BrowserWindow, dialog, ipcMain, net, protocol, session, nativeImage, clipboard, Menu, screen, shell, type IpcMainInvokeEvent,type SaveDialogOptions } from 'electron';
import{desktopWindowBounds}from'./workspace/desktop-window-bounds';
import { open, readFile, stat } from 'node:fs/promises';
import {checkGitHubRelease} from './updates/GitHubReleaseCheck';
import {UpdateNoticeController} from './updates/UpdateNoticeController';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {randomUUID} from 'node:crypto';
import {createHash} from 'node:crypto';
import type { PdfSelection } from '../shell-api';
import {ImportPaperVersionSchema} from '../shared/paper-version-api';
import { WorkspaceService } from './workspace/WorkspaceService';
import { assertLocalCall, allowedResource } from './workspace/RequestGuard';
import entitySchema from '../shared/schemas/entities.schema.json';
import type { BrowserRequest, BrowserState } from '../shared/workspace-api';
import {PreferencesStore} from './preferences/PreferencesStore';
import {PdfImportQueue} from './import/PdfImportQueue';
import {pdfImportFailureMessage} from './import/pdf-import-failure';
import {importChooserOptions,type ImportKind} from './import/import-chooser';
import {parseImportBatchRequest} from './import/ImportBatchRequest';
import {CanvasDocumentStore} from './workspace/CanvasDocumentStore';
import {UiProblemExport} from './workspace/UiProblemExport';
import {UiProblemStore} from './workspace/UiProblemStore';
import {CanvasDiagnostics} from './workspace/CanvasDiagnostics';
import {BrowserSession} from './browser/BrowserSession';
import {DraftJournalStore} from './workspace/DraftJournalStore';
import {WebToolRegistry} from './browser/WebToolRegistry';
import {createNativeWebSurface} from './browser/NativeWebSurface';
import {WebSelectionStore} from './browser/WebSelectionStore';
import{MarkdownExportService}from'./export/MarkdownExportService';
import {ConflictCopyStore} from './workspace/ConflictCopyStore';
import {startupFailureDetails,openWorkspaceWithAssetRecovery,createStartupAssetDialogs} from './workspace/startup-failure';
import {inspectPartialVault,exportPartialVault} from './exchange/PartialVaultExport';
import {choosePartialRecords} from './workspace/partial-recovery-dialog';
import {offerStartupPackageRecovery,partialRecoveryFailure} from './workspace/startup-package-recovery';
import {prepareProfileInstance} from './workspace/ProfileInstance';
import{openOfficeExportService}from'./office-export/host-bindings';
import{FILTERS as OFFICE_FILTERS}from'./office-export/OfficeExportService';
import{ResearchPackageService}from'./exchange/ResearchPackageService';
import{ProjectCreationService}from'./exchange/ProjectCreationService';
import{PaperArtifactStore}from'./workspace/PaperArtifactStore';
import{initializeProjectProfile,launchResearchProject}from'./exchange/ProjectLauncher';
import{projectContext,projectWindowTitle}from'./workspace/ProjectContext';
import{ControlledComputeService}from'./compute/ControlledComputeService';
import type{ProjectContext}from'../shared/project-context';

const APP_URL = 'paperbus://app/index.html';
try {
  const portable = app.isPackaged ? initializePortableStorage(app,process.env,process.execPath) : null;
  if (portable) finalizePortableSession(app,portable);
  else initializeProjectProfile(app,process.env);
} catch (error) {
  const code=String((error as Error).message);
  const reason=code==='PORTABLE_LINK_NOT_ALLOWED'?'数据路径包含目录联接或符号链接，软件已停止启动，避免向其他位置写入。请先检查原有数据路径。':code==='PORTABLE_PATH_NOT_DIRECTORY'?'某个数据目录位置已被文件占用，软件已停止启动。请保留原文件，检查数据目录。':code.startsWith('PORTABLE_STORAGE_CONFIG')||code==='PORTABLE_DATA_ROOT_NOT_ABSOLUTE'||error instanceof SyntaxError?'数据位置配置无效。请检查软件旁的 PaperBus.storage.json，dataRoot 必须是完整绝对路径。不会忽略配置或创建另一套空数据。':'请检查数据目录是否可写，再重新打开。';
  dialog.showErrorBox('无法准备本地数据目录',reason+'\n默认位置为软件旁的 PaperBusData；若已指定数据根则使用指定位置。未回退到其他目录。\n'+code);
  app.exit(1);
}
const rendererRoot = path.join(__dirname, '../renderer');
async function runPartialRecovery(root:string):Promise<string|null>{
  let preview=await inspectPartialVault(root),ids:Awaited<ReturnType<typeof choosePartialRecords>>;
  for(;;){
    ids=await choosePartialRecords(preview);
    if(ids!=='older'&&ids!=='newer')break;
    try{
      const next=await inspectPartialVault(root,preview.depth+(ids==='older'?1:-1));
      if(next.anchorSha256!==preview.anchorSha256)throw Error('RECOVERY_STATE_CHANGED');
      preview=next;
    }catch{
      await dialog.showMessageBox({type:'warning',message:'无法确认所选修订。可以返回当前清单导出，或重新检查。',buttons:['返回清单']});
      if(ids==='older')preview={...preview,hasParent:false};
    }
  }
  if(!ids)return null;
  const choice=await dialog.showSaveDialog({title:'将选中资料导出到项目外',defaultPath:'PaperBus-找回的资料.zip',filters:[{name:'恢复资料 ZIP',extensions:['zip']}]});
  if(choice.canceled||!choice.filePath)return null;
  const saved=await exportPartialVault(root,preview,ids,choice.filePath);
  return '已导出 '+saved.count+' 项完整资料，'+saved.metadataOnly+' 项仅含记录 JSON。保存位置：'+saved.file+'。'+(saved.skipped?'另有 '+saved.skipped+' 项在复核时无法读取。':'')+'解压后查看“恢复说明.txt”。原项目保留。';
}

let mainWindow: BrowserWindow | null = null;
let showingStartupRecovery = false;
function chooseExportSave(options:SaveDialogOptions) {
  const owner=mainWindow;
  return chooseNewExportPath(options,
    selected=>owner&&!owner.isDestroyed()?dialog.showSaveDialog(owner,selected):dialog.showSaveDialog(selected),
    ()=>mainWindow===owner&&(!owner||!owner.isDestroyed()));
}
let mainCloseInProgress=false;

const updateNotice=new UpdateNoticeController<BrowserWindow>({
  lookup:async()=>{
    const currentVersion=app.getVersion();
    if (!app.isPackaged || process.platform!=='win32') return {status:'disabled',currentVersion};
    let repository:unknown=null;
    try {
      const metadata=JSON.parse(await readFile(path.join(app.getAppPath(),'package.json'),'utf8')) as {paperbusReleaseRepository?:unknown};
      repository=metadata.paperbusReleaseRepository;
    } catch {
      // Missing or invalid release metadata leaves local reading available.
    }
    return checkGitHubRelease({
      repository,currentVersion,architecture:process.arch,
      request:(input,init)=>net.fetch(input instanceof URL?input.toString():input,init),
    });
  },
  isActive:window=>mainWindow===window&&!window.isDestroyed()&&!mainCloseInProgress,
  show:async (window,notice)=>(await dialog.showMessageBox(window,{
    type:'info',title:'PaperBus · 检查更新',...notice,defaultId:0,cancelId:0,noLink:true,
  })).response,
  open:page=>shell.openExternal(page),
});

const profileInstance=prepareProfileInstance(app,()=>mainWindow,()=>mainCloseInProgress);
function installApplicationMenu(state:AppCommandState|null){
  Menu.setApplicationMenu(Menu.buildFromTemplate(createApplicationMenu(
    state,
    command=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('workspace:app-command',command);},
    ()=>mainWindow?.close(),
    ()=>!!mainWindow&&BrowserWindow.getFocusedWindow()===mainWindow,
    ()=>{if(mainWindow)void updateNotice.check('manual',mainWindow);},
  )));
  if(mainWindow&&!mainWindow.isDestroyed()){
    mainWindow.setAutoHideMenuBar(false);
    mainWindow.setMenuBarVisibility(true);
  }
  nativeNotes?.refreshMenus();
}
let nativeNotes:NativeNoteWindowManager|null=null;
let choosingPdf = false;
let workspace: WorkspaceService;
let activeProject:ProjectContext;
let importingPdf = false;
let choosingBatch = false;
let importQueue:PdfImportQueue;
let activeImportId:string|null=null;
let canvasStore:CanvasDocumentStore;
let draftStore:DraftJournalStore;
let webTools:WebToolRegistry|null=null;
const webSelections=new WebSelectionStore();
let disposeManualQuestion:(()=>void)|null=null;
let htmlFrames:HtmlFrameRegistry|null=null;let choosingHtml=false;
const closeReplies=new Map<string,(saved:boolean)=>void>();

function flushRenderer(window:BrowserWindow):Promise<boolean>{
  return new Promise(resolve=>{
    const token=randomUUID().replaceAll('-','');
    const timer=setTimeout(()=>{closeReplies.delete(token);resolve(false);},15000);
    closeReplies.set(token,saved=>{clearTimeout(timer);closeReplies.delete(token);resolve(saved);});
    window.webContents.send('workspace:canvas-before-close',{token});
  });
}
let browserController: BrowserSession | null = null;

app.setName('PaperBus');
app.enableSandbox();
protocol.registerSchemesAsPrivileged([
  { scheme: 'paperbus', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'paperbus-html', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

function verifySender(event: IpcMainInvokeEvent, args: unknown[]): BrowserWindow {
  const window = mainWindow;
  if (!window || window.isDestroyed() || args.length !== 0 ||
      event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame ||
      event.senderFrame.url !== APP_URL) throw new Error('Untrusted application request');
  return window;
}

async function choosePdf(window: BrowserWindow): Promise<PdfSelection> {
  if (choosingPdf) return { kind: 'cancelled' };
  choosingPdf = true;
  try {
    const result = await dialog.showOpenDialog(window, {
      title: '选择 PDF 文献', properties: ['openFile'],
      filters: [{ name: 'PDF 文献', extensions: ['pdf'] }],
    });
    if (result.canceled || result.filePaths.length !== 1) return { kind: 'cancelled' };
    const selected = result.filePaths[0];
    const metadata = await stat(selected);
    if (!metadata.isFile()) return { kind: 'error', message: '请选择一个 PDF 文件。' };
    const file = await open(selected, 'r');
    try {
      const header = Buffer.alloc(5);
      const { bytesRead } = await file.read(header, 0, 5, 0);
      if (bytesRead !== 5 || header.toString('ascii') !== '%PDF-') {
        return { kind: 'error', message: '选择的文件不是可识别的 PDF。' };
      }
    } finally { await file.close(); }
    // Selection is not import: no duplicate file or temporary research record is saved.
    return { kind: 'selected', name: path.basename(selected), bytes: metadata.size };
  } catch {
    return { kind: 'error', message: '无法读取所选文件，请检查文件后重试。' };
  } finally { choosingPdf = false; }
}

async function createWindow(): Promise<void> {
  const window = new BrowserWindow({
    title: projectWindowTitle(activeProject), ...desktopWindowBounds(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea),
    backgroundColor: '#f5f4ef', show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/bridge.js'),
      nodeIntegration: false, nodeIntegrationInWorker: false,
      contextIsolation: true, sandbox: true, webSecurity: true,
      webviewTag: false, allowRunningInsecureContent: false,
    },
  });
  mainWindow = window;installApplicationMenu(null);
  window.setMenuBarVisibility(true);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('will-frame-navigate',event=>{if(event.isMainFrame||!htmlFrames?.allowsNavigation(event.url))event.preventDefault();});
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  window.once('ready-to-show', () => {
    window.show();
    profileInstance.windowReady();
    void updateNotice.check('startup',window);
  });
  let allowClose=false,closing=false;
  const cancelClose=()=>{if(!window.isDestroyed()){window.webContents.send('workspace:canvas-close-cancelled');nativeNotes?.cancelChecks();}};
  const waitForImports=()=>waitForImportsForClose(async()=>{
    await Promise.all([importQueue.ready(),readingPackageImporter?.ready()]);
  },async()=>{
    if(window.isDestroyed())return false;
    const choice=await dialog.showMessageBox(window,{type:'warning',title:'导入尚未结束',message:'导入仍在处理，窗口暂未关闭。正在提交的内容不会被强行中断。可以继续等待，或保留窗口查看进度。',buttons:['保留窗口','继续等待'],defaultId:0,cancelId:0,noLink:true});
    return choice.response===1;
  });
  window.on('close',event=>{
    if(allowClose)return;
    event.preventDefault();if(closing)return;closing=true;mainCloseInProgress=true;
    void(async()=>{
      const saved=await flushRenderer(window)&&(!nativeNotes||await nativeNotes.prepareAll());
      if(saved){if(await waitForImports()){allowClose=true;window.close();}else cancelClose();return;}
      const choice=await dialog.showMessageBox(window,{type:'warning',title:'内容仍未保存',message:'部分 AI 采用回执、书目信息、副本回执、草稿或布局尚未确认保存。请保留窗口处理；强行退出可能丢失未提交内容。',buttons:['保留窗口','退出（放弃未保存内容）'],defaultId:0,cancelId:0,noLink:true});
      if(choice.response===1){if(await waitForImports()){allowClose=true;window.close();}else cancelClose();}
      else cancelClose();
    })().catch(async error=>{
      console.error('PaperBus close-save failed:',error);cancelClose();
      if(!window.isDestroyed())await dialog.showMessageBox(window,{type:'error',title:'暂未退出',message:'退出前的保存或导入状态未能确认，窗口已保留。请检查导入回执、保存状态和可用磁盘空间后重试。',buttons:['返回窗口'],defaultId:0,noLink:true}).catch(()=>undefined);
    }).finally(()=>{closing=false;mainCloseInProgress=false;});
  });
  window.on('closed', () => {
    pdfAnnotationImporter?.dispose();pdfAnnotationImporter=null;disposeManualQuestion?.();disposeManualQuestion=null;nativeNotes?.dispose();nativeNotes=null;
    workspace?.cancelFormulaRecognitionOwner();
  webTools?.dispose();webTools=null;htmlFrames?.dispose();htmlFrames=null;
    browserController?.dispose(); browserController = null;
    if (mainWindow === window) mainWindow = null;
  });
  await window.loadURL(APP_URL);
}

if(profileInstance.isOwner)app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  const vaultRoot=process.env.PAPERBUS_VAULT || path.join(app.getPath('userData'), 'vault');
  activeProject=projectContext(path.resolve(vaultRoot));
  const readingRenderers:ReadingOriginalRenderers={renderDocxPdf:input=>renderDocxPdf(input,mainWindow??undefined),renderMarkdownPdf:input=>renderMarkdownPdf(input,mainWindow??undefined),renderTextPdf:input=>renderPlainTextPdf(input,mainWindow??undefined),decodeImage:bytes=>{const image=nativeImage.createFromBuffer(bytes);return image.isEmpty()?null:image.getSize();}};
  const openedWorkspace=await openWorkspaceWithAssetRecovery(vaultRoot,()=>WorkspaceService.open(vaultRoot, entitySchema,{...readingRenderers,formulaResourcesDir:app.isPackaged?path.join(process.resourcesPath,'formula-ocr'):path.resolve(app.getAppPath(),'../offline-formula'),formulaScratchDir:path.join(app.getPath('userData'),'formula-ocr-tmp')}),createStartupAssetDialogs(dialog));
  if(!openedWorkspace){app.exit(0);return;}
  workspace=openedWorkspace;
  const workbenchUi=await WorkbenchUiStore.open(vaultRoot);
  const deletionRecovery=await DeletionRecoveryStore.open(vaultRoot);
  const projectDisplay=await ProjectDisplayMetadata.open(vaultRoot);
  const readDisplayContext=async()=>{const d=await projectDisplay.read();activeProject={...activeProject,display_name:d.name,...(d.status==='ready'?{display_revision:d.revision,display_read_only:false}:{display_read_only:true})};if(mainWindow&&!mainWindow.isDestroyed())mainWindow.setTitle(projectWindowTitle(activeProject));return activeProject;};await readDisplayContext();
  const readingSources=new ReadingPackageSourceRegistry(),readingVault=await VaultStore.openExisting(vaultRoot);
  const readingPreview=new ReadingPackagePreviewService(readingVault,readingSources,readingRenderers);
  readingPackageImporter=new ReadingPackageImportService(readingVault,readingPreview);
  disposeReadingPackageIpc=registerReadingPackageIpc(ipcMain,()=>mainWindow,()=>activeProject.path_key,{sources:readingSources,preview:readingPreview,importer:readingPackageImporter,catalog:await ReadingPackageCatalog.open(vaultRoot,entitySchema),choose:async kind=>{
    const options={title:kind==='directory'?'选择论文成果包目录（含 manifest.json）':'选择论文成果包文件',properties:[kind==='directory'?'openDirectory' as const:'openFile' as const],...(kind==='file'?{filters:[{name:'论文成果包',extensions:['paperbus-reading','zip']}]}:{})};
    const r=mainWindow?await dialog.showOpenDialog(mainWindow,options):await dialog.showOpenDialog(options);return r.canceled||r.filePaths.length!==1?null:r.filePaths[0];
  }});
  const agentGuide=new AgentGuideService({vaultRoot,projectKey:activeProject.path_key,workspace,softwareVersion:app.getVersion(),renderers:readingRenderers,chooseParent:async()=>{const owner=mainWindow;if(!owner||owner.isDestroyed())return null;const options={title:'选择工作包或制作说明的父目录（不会自动发送）',defaultPath:path.dirname(vaultRoot),properties:['openDirectory' as const]};const r=await dialog.showOpenDialog(owner,options);return r.canceled||r.filePaths.length!==1||owner.isDestroyed()||mainWindow!==owner?null:r.filePaths[0];}});
  const originalSourceExport=new OriginalSourceExportService(vaultRoot,workspace);
  const annotations=new AnnotationService(readingVault,entitySchema);
  pdfAnnotationImporter=new PdfAnnotationImportService(readingVault,entitySchema);
  const pdfReadingExport=new PdfReadingExportService(vaultRoot,readingVault);
  const paperArtifacts=await PaperArtifactStore.open(vaultRoot,entitySchema);
  const paperMaps=await PaperMapStore.open(vaultRoot,entitySchema);
  const evidenceMapGeneration=await EvidenceMapGenerationService.open(vaultRoot,entitySchema);
  const paperHtml=await PaperHtmlStore.open(vaultRoot,entitySchema);htmlFrames=new HtmlFrameRegistry(paperHtml);const htmlExporter=new HtmlExportService(vaultRoot,paperHtml);
  protocol.handle('paperbus-html',request=>htmlFrames?.respond(request.url,request.method)??new Response('Not found',{status:404}));
  const markdownExporter=await MarkdownExportService.open(vaultRoot);
  const officeExporter=await openOfficeExportService(vaultRoot,workspace);
  const generatedHtml=await GeneratedHtmlService.open(vaultRoot,entitySchema,workspace);
  const noteDuplicates=await NoteDuplicateService.open(vaultRoot,entitySchema);
  const evidenceOutline=await EvidenceOutlineService.open(vaultRoot,entitySchema);
  const aiReading=await AiReadingService.open(vaultRoot,entitySchema),evidenceQuestion=await EvidenceQuestionService.open(vaultRoot,entitySchema);let choosingAi=false;
  const proposalService=await ProposalService.open(vaultRoot,entitySchema,proposalSchema as unknown as Record<string,unknown>);let choosingProposal=false;
  const manualQuestion=await ManualQuestionCopyService.open(vaultRoot,entitySchema,{writeText:text=>clipboard.writeText(text)});
  disposeManualQuestion=registerManualQuestionIpc(ipcMain,()=>mainWindow,manualQuestion);
  webSelections.clear();
  const manualAnswer=await ManualAnswerService.open(vaultRoot,entitySchema,manualQuestion,webSelections),stopQuestion=disposeManualQuestion,stopAnswer=registerManualAnswerIpc(ipcMain,()=>mainWindow,manualAnswer);
  const manualRecovery=await ManualAnswerRecoveryService.open(vaultRoot,entitySchema,manualAnswer);manualAnswer.connectRecovery(manualRecovery);
  const stopManualRecovery=registerManualAnswerRecoveryIpc(ipcMain,()=>mainWindow,manualRecovery);
  disposeManualQuestion=()=>{webSelections.clear();stopManualRecovery();stopAnswer();stopQuestion?.();};
  const storageCleanup=new StorageCleanupService(vaultRoot);
  const resourceReferences=new ResourceReferenceService(vaultRoot),resourceLifecycle=new ResourceLifecycleService(vaultRoot,entitySchema);
  const aiMaps=new AiMapDesktopService(vaultRoot,{
    acquire:()=>{if(choosingAi)return false;choosingAi=true;return true;},release:()=>{choosingAi=false;},
    chooseParent:async()=>{const options={title:'选择 AI 证据图任务包存放位置',properties:['openDirectory']as 'openDirectory'[]};const r=mainWindow?await dialog.showOpenDialog(mainWindow,options):await dialog.showOpenDialog(options);return r.canceled||r.filePaths.length!==1?null:r.filePaths[0];},
    chooseResult:async()=>{const options={title:'预览外部 Agent 证据图结果',properties:['openFile']as 'openFile'[],filters:[{name:'PaperBus AI 证据图 JSON',extensions:['json']}]};const r=mainWindow?await dialog.showOpenDialog(mainWindow,options):await dialog.showOpenDialog(options);return r.canceled||r.filePaths.length!==1?null:r.filePaths[0];},
  });
  const researchGoals=await ResearchGoalService.open(vaultRoot,entitySchema),researchComparison=await ComparisonMatrixService.open(vaultRoot,entitySchema);
  const symbolReview=await SymbolReviewService.open(vaultRoot,entitySchema);
  const tensorCheck=await TensorCheckService.open(vaultRoot,entitySchema);
  const chartDigitizer=await ChartDigitizerService.open(vaultRoot,entitySchema);
  const chartDigitizerExporter=new ChartDigitizerExporter(chartDigitizer);
  const symbolRecovery=await SymbolRecoveryStore.open(vaultRoot);
  const documentQuality=await DocumentQualityService.open(vaultRoot,entitySchema);
  const parseService=await ParseService.open(vaultRoot,entitySchema);
  const localSearch=await LocalSearchService.open(vaultRoot);
  const computeService=await ControlledComputeService.open(vaultRoot);
  const experiment=await ExperimentService.open(vaultRoot,{
    chooseRepoRoot:async()=>{const options={title:'选择实验基准仓库（只读，不执行 hooks/安装脚本）',properties:['openDirectory']as 'openDirectory'[]};const r=mainWindow?await dialog.showOpenDialog(mainWindow,options):await dialog.showOpenDialog(options);return r.canceled||r.filePaths.length!==1?null:r.filePaths[0];},
    savePackage:async(name)=>{const options={title:'导出 PaperBus 实验包',defaultPath:name,filters:[{name:'PaperBus 实验包',extensions:['json']}]};const r=await chooseExportSave(options);return r.canceled||!r.filePath?null:r.filePath;},
    openReturn:async()=>{const options={title:'导入外部 Agent 实验返回',properties:['openFile']as 'openFile'[],filters:[{name:'PaperBus 实验返回 JSON',extensions:['json']}]};const r=mainWindow?await dialog.showOpenDialog(mainWindow,options):await dialog.showOpenDialog(options);return r.canceled||r.filePaths.length!==1?null:r.filePaths[0];},
  });
  const experimentCall=(work:()=>Promise<unknown>)=>()=>work().catch((error:any)=>({status:'error',code:String(error?.code??'EXPERIMENT_FAILED'),message:'实验包操作未完成，现场保留；请查看记录后重试。'}));
  const bibliographyRecovery=await BibliographyRecoveryStore.open(vaultRoot);
  const bibliography=await BibliographyService.open(vaultRoot,entitySchema),bibliographyExporter=new BibliographyExportService(vaultRoot,bibliography);
  const packages=new ResearchPackageService(vaultRoot,{
    savePackage:async(purpose)=>{const options={title:purpose==='recovery'?'导出上一完整提交的恢复副本':'导出可恢复研究包',defaultPath:purpose==='recovery'?'PaperBus-上一完整提交.paperbus':'PaperBus-研究项目.paperbus',filters:[{name:'PaperBus研究包',extensions:['paperbus']}]};const r=await chooseExportSave(options);return r.canceled||!r.filePath?null:r.filePath;},
    choosePackage:async()=>{const options={title:'选择PaperBus研究包',filters:[{name:'PaperBus研究包',extensions:['paperbus']}],properties:['openFile']as 'openFile'[]};const owner=mainWindow;if(!owner||owner.isDestroyed()||mainCloseInProgress)return null;const r=await dialog.showOpenDialog(owner,options);return owner.isDestroyed()||mainWindow!==owner||mainCloseInProgress||r.canceled||r.filePaths.length!==1?null:r.filePaths[0];},
    chooseParent:async()=>{const options={title:'选择恢复项目的父文件夹（将创建新目录）',properties:['openDirectory']as 'openDirectory'[]};const owner=mainWindow;if(!owner||owner.isDestroyed()||mainCloseInProgress)return null;const r=await dialog.showOpenDialog(owner,options);return owner.isDestroyed()||mainWindow!==owner||mainCloseInProgress||r.canceled||r.filePaths.length!==1?null:r.filePaths[0];},
    chooseProject:async()=>{const options={title:'打开已有PaperBus项目资料库',properties:['openDirectory']as 'openDirectory'[]};const owner=mainWindow;if(!owner||owner.isDestroyed()||mainCloseInProgress)return null;const r=await dialog.showOpenDialog(owner,options);return owner.isDestroyed()||mainWindow!==owner||mainCloseInProgress||r.canceled||r.filePaths.length!==1?null:r.filePaths[0];},
  },root=>launchResearchProject(root,{executable:process.execPath,packaged:app.isPackaged,mainEntry:__filename,environment:process.env}));
  const projectCreation=new ProjectCreationService(vaultRoot,async()=>{
    const options={title:'选择新研究项目的父文件夹（将按项目名称创建新目录）',properties:['openDirectory']as 'openDirectory'[]};
    const result=mainWindow?await dialog.showOpenDialog(mainWindow,options):await dialog.showOpenDialog(options);
    return result.canceled||result.filePaths.length!==1?null:result.filePaths[0];
  },root=>launchResearchProject(root,{executable:process.execPath,packaged:app.isPackaged,mainEntry:__filename,environment:process.env}));
  importQueue = new PdfImportQueue(workspace,{acceptDocuments:true});
  const uiProblems=new UiProblemStore(path.join(app.getPath('userData'),'diagnostics'));
  const canvasDiagnostics=new CanvasDiagnostics(path.join(app.getPath('userData'),'diagnostics'));
  canvasStore=await CanvasDocumentStore.open(vaultRoot,{onDiagnostic:event=>canvasDiagnostics.record(event)});
  const comparisonExporter=await ComparisonExportService.open(vaultRoot,workspace,canvasStore);
  draftStore=await DraftJournalStore.open(vaultRoot);
  const conflictCopies=await ConflictCopyStore.open(vaultRoot);
  nativeNotes=new NativeNoteWindowManager({canOpen:()=>!mainCloseInProgress&&Boolean(mainWindow&&!mainWindow.isDestroyed()),returnToWorkspace:()=>{revealReadingWorkspace(mainWindow);},requestQuit:()=>{requestWorkspaceClose(mainWindow);},recordUiProblem:raw=>uiProblems.record(raw),layout:await NativeNoteLayoutStore.open(vaultRoot),host:new NativeNoteHost(workspace,draftStore,request=>conflictCopies.save(request)),preloadPath:path.join(__dirname,'../preload/native-note-host-preload.js'),readManualAnswer:r=>manualAnswer.read(r),notify:event=>deliverNativeNoteEvent(mainWindow,event,APP_URL,!mainCloseInProgress)});nativeNotes.registerIpc();
  const researchRecovery=await ResearchRecoveryStore.open(vaultRoot);
  const parseRecovery=await ParseRecoveryStore.open(vaultRoot);
  const parseRecoveryExport=new ParseRecoveryExportService(vaultRoot,async()=>{const options={title:'导出未提交的解析输入副本',defaultPath:path.join(path.dirname(vaultRoot),'PaperBus-解析输入副本.json'),filters:[{name:'解析输入副本 JSON',extensions:['json']}]};const r=await chooseExportSave(options);return r.canceled||!r.filePath?null:r.filePath;});
  const preferences=new PreferencesStore(vaultRoot);
  protocol.handle('paperbus', async request => {
    const resource = allowedResource(request.url, request.method);
    if (!resource) return new Response('Not found', { status: 404 });
    try { return await net.fetch(pathToFileURL(path.join(rendererRoot, resource.slice(1))).toString()); }
    catch { return new Response('Not found', { status: 404 }); }
  });
  ipcMain.handle('paperbus:get-environment', (event, ...args: unknown[]) => {
    verifySender(event, args);
    return { version: app.getVersion(), platform: process.platform };
  });
  ipcMain.handle('paperbus:choose-pdf', (event, ...args: unknown[]) => choosePdf(verifySender(event, args)));
  const handle = (channel: string, count: number, fn: (...args: any[]) => unknown) => {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      assertLocalCall(event, mainWindow, args, count);
      return fn(...args);
    });
  };
  const libraryAttachments=new LibraryAttachmentExportService(readingVault,async filename=>{const owner=mainWindow;if(!owner||owner.isDestroyed())return null;const r=await chooseExportSave({title:'导出资料附件',defaultPath:path.join(path.dirname(vaultRoot),filename)});if(r.canceled||!r.filePath||mainWindow!==owner||owner.isDestroyed())return null;return r.filePath;});
  const uiProblemExport=new UiProblemExport(uiProblems,[vaultRoot,app.getPath('userData')],async()=>{const r=await chooseExportSave({title:'导出脱敏诊断',defaultPath:'PaperBus-界面诊断.json',filters:[{name:'脱敏诊断 JSON',extensions:['json']}]});return r.canceled||!r.filePath?null:r.filePath;});
  handle('workspace:ui-problem-export',0,()=>uiProblemExport.export());
  handle('workspace:ui-problem-record',1,raw=>uiProblems.record(raw));
  handle('workspace:ui-problem-read',0,()=>uiProblems.read());
  handle('workspace:resource-library-export',1,raw=>libraryAttachments.export(raw));
  const resourceLibrary=new ResourceLibraryService(readingVault);
  handle('workspace:resource-library-comparison',1,raw=>resourceLibrary.createComparison(raw));
  handle('workspace:deletion-recovery-load',0,()=>deletionRecovery.load());
  handle('workspace:deletion-recovery-save',1,raw=>deletionRecovery.save(raw));
  handle('workspace:workbench-ui-load',0,()=>workbenchUi.load());
  handle('workspace:workbench-ui-save',1,raw=>workbenchUi.save(raw));
  handle('workspace:app-command-state',1,raw=>{const state=AppCommandStateSchema.parse(raw);if(state.scope.projectKey!==activeProject.path_key)throw Error('APP_COMMAND_PROJECT_MISMATCH');installApplicationMenu(state);});
  handle('workspace:project-display-read',0,()=>projectDisplay.read());
  handle('workspace:project-display-rename',1,async request=>{const result=await projectDisplay.rename(request);if(result.status==='saved'){const context=await readDisplayContext();mainWindow?.webContents.send('workspace:project-display-changed',context);}return result;});
  handle('workspace:agent-capabilities',0,()=>agentGuide.getCapabilities());
  handle('workspace:agent-guide-export',0,()=>agentGuide.exportGuide());
  handle('workspace:agent-task-export',1,request=>agentGuide.export(request));
  handle('workspace:resource-library-list',0,()=>resourceLibrary.list());
  handle('workspace:resource-library-resolve',1,raw=>resourceLibrary.resolve(raw));
  handle('workspace:note-connections-list',1,raw=>workspace.listNoteConnections(raw));
  handle('workspace:note-connection-open',1,async raw=>{const owner=mainWindow,resolved=await workspace.resolveNoteConnection(raw);if(resolved.status!=='ready')return resolved;try{if(!owner||owner.isDestroyed()||mainWindow!==owner)throw Error('Owner changed');await nativeNotes!.openNoteWindow({noteId:resolved.noteId});return{status:'opened',noteId:resolved.noteId};}catch{return{status:'error',code:'NOTE_CONNECTION_OPEN_FAILED',message:'关联笔记窗口尚未打开，当前笔记和草稿保持。'};}});
  handle('workspace:open-native-note-window',1,raw=>nativeNotes!.openNoteWindow(NativeOpenSchema.parse(raw)));
  handle('workspace:snapshot', 0, () => workspace.snapshot());
  handle('workspace:writer-recovery-state',0,()=>workspace.readWriterRecovery());
  handle('workspace:vault-recovery-state',0,()=>VaultStore.inspectRecovery(vaultRoot));
  let selectingRecovery=false;
  handle('workspace:export-partial-recovery',0,async()=>{
    if(selectingRecovery)return '已有一个资料选择窗口打开。';
    selectingRecovery=true;
    try{
      if((await VaultStore.inspectRecovery(vaultRoot)).current.status!=='invalid')return '当前提交未检测到损坏，可从项目菜单备份。';
      return await runPartialRecovery(vaultRoot);
    }catch(error){return partialRecoveryFailure(error);}
    finally{selectingRecovery=false;}
  });
  handle('workspace:export-verified-recovery',1,raw=>packages.exportVerifiedRecovery(raw));
  handle('workspace:restore-verified-recovery',1,raw=>packages.restoreVerifiedRecovery(raw));
  const assetRecovery=new MissingAssetRecoveryService(await VaultStore.assetRecoverySource(vaultRoot));
  handle('workspace:asset-recovery-inspect',0,()=>assetRecovery.inspect());
  handle('workspace:asset-recovery-restore',1,raw=>{
    const owner=mainWindow,project=activeProject.path_key;
    const current=()=>!!owner&&!owner.isDestroyed()&&mainWindow===owner&&project===activeProject.path_key&&!mainCloseInProgress;
    return assetRecovery.restore(raw,async asset=>{
      if(!owner||!current())return null;
      const selected=await dialog.showOpenDialog(owner,{title:'选择与原记录完全一致的文件',properties:['openFile'],...(asset.kind==='pdf'?{filters:[{name:'PDF',extensions:['pdf']}]}:{})});
      return selected.canceled||selected.filePaths.length!==1?null:selected.filePaths[0];
    },current);
  });
  handle('workspace:conflict-copy-save',1,raw=>conflictCopies.save(raw));
  handle('workspace:writer-recover',1,input=>workspace.recoverWriter(input));
  handle('workspace:search-local',1,raw=>localSearch.search(raw));
  handle('workspace:search-rebuild',0,()=>localSearch.rebuild());
  handle('workspace:search-status',0,()=>localSearch.status());
  handle('workspace:storage-cleanup-preview',0,()=>storageCleanup.preview());
  handle('workspace:storage-cleanup-apply',1,raw=>storageCleanup.apply(raw));
  handle('workspace:resource-lifecycle-preview',1,raw=>resourceLifecycle.preview(raw));
  handle('workspace:resource-lifecycle-apply',1,raw=>resourceLifecycle.apply(raw));
  handle('workspace:resource-reference-list',0,()=>resourceReferences.listReferenceResources());
  handle('workspace:resource-reference-inspect',1,raw=>resourceReferences.inspectResourceUses(raw));
  handle('workspace:ai-map-export',1,raw=>aiMaps.exportTask(raw));
  handle('workspace:ai-map-preview',1,raw=>aiMaps.previewResult(raw));
  handle('workspace:ai-map-adopt',1,raw=>aiMaps.adopt(raw));
  handle('workspace:bibliography-recovery-load',0,()=>bibliographyRecovery.load());
  handle('workspace:bibliography-recovery-commit',1,raw=>bibliographyRecovery.commit(raw));
  handle('workspace:research-recovery-load',0,()=>researchRecovery.load());
  handle('workspace:parse-recovery-load',0,()=>parseRecovery.load());
  handle('workspace:parse-recovery-read',1,raw=>parseRecovery.read(raw));
  handle('workspace:parse-recovery-commit',1,raw=>parseRecovery.commit(raw));
  handle('workspace:parse-recovery-export',1,raw=>parseRecoveryExport.export(raw));
  handle('workspace:research-recovery-commit',1,raw=>researchRecovery.commit(raw));
  handle('workspace:note-duplicate',1,raw=>noteDuplicates.copy(raw));
  handle('workspace:research-comparison-read',1,raw=>researchComparison.read(raw));
  handle('workspace:research-comparison-save',1,raw=>researchComparison.save(raw));
  handle('workspace:research-goals-list',0,()=>researchGoals.list());
  handle('workspace:research-dossier-save',1,raw=>researchGoals.saveDossier(raw));
  handle('workspace:research-goal-save',1,raw=>researchGoals.saveGoal(raw));
  handle('workspace:research-membership-save',1,raw=>researchGoals.saveMembership(raw));
  handle('workspace:symbol-review-list',0,()=>symbolReview.list());
  handle('workspace:symbol-save',1,raw=>symbolReview.saveSymbol(raw));
  handle('workspace:symbol-mapping-save',1,raw=>symbolReview.saveMapping(raw));
  handle('workspace:symbol-cognition-save',1,raw=>symbolReview.saveCognition(raw));
  handle('workspace:symbol-review-record',1,raw=>symbolReview.recordReview(raw));
  handle('workspace:tensor-check-list',0,()=>tensorCheck.list());
  handle('workspace:tensor-check-save',1,raw=>tensorCheck.saveCheck(raw));
  handle('workspace:symbol-recovery-load',0,()=>symbolRecovery.load());
  handle('workspace:symbol-recovery-commit',1,raw=>symbolRecovery.commit(raw));
  handle('workspace:chart-digitizer-list',0,()=>chartDigitizer.list());
  handle('workspace:chart-digitizer-save',1,raw=>chartDigitizer.saveRecord(raw));
  handle('workspace:chart-digitizer-export',1,raw=>chartDigitizerExporter.export(raw,async info=>{const options={title:'另存图表取数结果（图像近似数字化）',defaultPath:info.fileName,filters:info.format==='csv'?[{name:'CSV（图像近似数字化）',extensions:['csv']}]:[{name:'JSON（图像近似数字化）',extensions:['json']}]},chosen=await chooseExportSave(options);return chosen.canceled||!chosen.filePath?null:chosen.filePath;}));
  handle('workspace:document-quality-list',0,()=>documentQuality.listDocumentQuality());
  handle('workspace:document-quality-save',1,raw=>documentQuality.saveDocumentQuality(raw));
  handle('workspace:document-quality-rollback',1,raw=>documentQuality.rollbackDocumentQuality(raw));
  handle('workspace:experiment-choose-repo',0,()=>experimentCall(()=>experiment.chooseRepo())());
  handle('workspace:experiment-list',0,()=>experiment.listTasks());
  handle('workspace:experiment-create',1,raw=>experimentCall(()=>experiment.createTask(raw))());
  handle('workspace:experiment-export',1,raw=>experimentCall(()=>experiment.exportTask(raw))());
  handle('workspace:experiment-import',1,raw=>experimentCall(()=>experiment.importReturn(raw))());
  handle('workspace:experiment-accept-plan',1,raw=>experimentCall(()=>experiment.acceptPlan(raw))());
  handle('workspace:experiment-accept-patch',1,raw=>experimentCall(()=>experiment.acceptPatch(raw))());
  handle('workspace:experiment-apply',1,raw=>experimentCall(()=>experiment.applyPatch(raw))());
  handle('workspace:experiment-undo',1,raw=>experimentCall(()=>experiment.undoApply(raw))());
  handle('workspace:experiment-record',1,raw=>experimentCall(()=>experiment.recordResults(raw))());
  handle('workspace:experiment-reject',1,raw=>experimentCall(()=>experiment.rejectReturn(raw))());
  handle('workspace:experiment-read',1,raw=>experiment.readTask(raw));
  handle('workspace:parse-run',1,raw=>parseService.runParse(raw));
  handle('workspace:parse-cancel',1,raw=>{parseService.cancelParse(String(raw));return{status:'cancel_requested'};});
  handle('workspace:parse-list',1,pv=>parseService.listParses(pv));
  handle('workspace:parse-pending-list',1,pv=>parseService.listPendingReviews(pv));
  handle('workspace:parse-pending-resolve',1,raw=>parseService.resolvePendingReview(raw));
  handle('workspace:parse-repair-propose',1,raw=>parseService.proposeAnchorRepair(raw));
  handle('workspace:parse-repair-confirm',1,raw=>parseService.confirmAnchorRepair(raw));
  handle('workspace:parse-repair-reject',1,raw=>parseService.rejectAnchorRepair(raw));
  handle('workspace:parse-repair-list',1,pv=>parseService.listAnchorRepairs(pv));
  handle('workspace:bibliography-read',1,raw=>bibliography.read(raw));
  handle('workspace:bibliography-save',1,raw=>bibliography.save(raw));
  handle('workspace:bibliography-export',1,raw=>bibliographyExporter.export(raw,async(record,format)=>{const extension=format==='bibtex'?'bib':format==='ris'?'ris':'json',label=format==='bibtex'?'BibTeX':format==='ris'?'RIS':'CSL JSON';const name='PaperBus-书目信息-'+record.fields.title.replace(/[<>:"/\\|?*]/g,'_').slice(0,70)+'.'+extension,options={title:'另存已提交书目信息（'+label+'）',defaultPath:name,filters:[{name:label,extensions:[extension]}]},chosen=await chooseExportSave(options);return chosen.canceled?null:chosen.filePath??null;}));
  handle('workspace:project-context',0,()=>readDisplayContext());
  handle('compute:templates',0,()=>computeService.templates());
  handle('compute:runs',0,()=>computeService.listRuns());
  handle('compute:prepare',1,raw=>computeService.prepare(raw));
  handle('compute:start',1,raw=>computeService.start(raw));
  handle('compute:cancel',1,raw=>computeService.cancel(raw));
  handle('compute:result',1,raw=>computeService.readResult(raw));
  handle('compute:compare',1,raw=>computeService.compare(raw));
  handle('workspace:package-export',0,async()=>{if(nativeNotes&&!await nativeNotes.prepareAll())return{status:'error',message:'独立笔记窗口仍有未确认草稿或正在输入，请完成后再导出。'};try{return await packages.export();}finally{nativeNotes?.cancelChecks();}});
  handle('workspace:package-restore',0,()=>packages.restore());
  handle('workspace:package-open-restored',1,request=>packages.openRestored(request));
  handle('workspace:package-open-project',0,()=>packages.openExisting());
  handle('workspace:project-create',1,request=>projectCreation.create(request));
  handle('workspace:project-open-created',1,request=>projectCreation.openCreated(request));
  handle('workspace:paper-html-export',1,request=>htmlExporter.export(request,async info=>{const options={title:'另存HTML阅读成果（修订 '+info.revision+'）',defaultPath:info.fileName,filters:[{name:'单文件HTML',extensions:['html','htm']}]},chosen=await chooseExportSave(options);return chosen.canceled?null:chosen.filePath??null;}));
  handle('workspace:paper-html-generate',1,request=>generatedHtml.generate(request));
  handle('workspace:paper-html-list',1,source=>paperHtml.list(source));
  handle('workspace:paper-html-frame-open',1,request=>htmlFrames!.open(request));
  handle('workspace:paper-html-frame-close',1,request=>htmlFrames!.close(request));
  handle('workspace:paper-html-import',1,async raw=>{const request=ImportPaperHtmlSchema.parse(raw);if(choosingHtml)return{status:'cancelled'};choosingHtml=true;try{const list=await paperHtml.list({paperVersionId:request.paperVersionId,assetSha256:request.assetSha256});if(list.status!=='ready')return{status:'error',code:'HTML_READ_ONLY',message:'论文或成果目录只读，原文件保留。'};const options={title:'导入单文件交互 HTML',properties:['openFile'] as ('openFile')[],filters:[{name:'单文件 UTF-8 HTML · 内置脚本/图片',extensions:['html','htm']}]};const chosen=mainWindow?await dialog.showOpenDialog(mainWindow,options):await dialog.showOpenDialog(options);if(chosen.canceled||chosen.filePaths.length!==1)return{status:'cancelled'};return await paperHtml.importFile(request,chosen.filePaths[0]);}finally{choosingHtml=false;}});
  handle('workspace:evidence-map-preview',1,source=>evidenceMapGeneration.preview(source));
  handle('workspace:evidence-map-generate',1,request=>evidenceMapGeneration.generate(request));
  handle('workspace:paper-maps-list',1,source=>paperMaps.list(source));
  handle('workspace:paper-maps-read',1,request=>paperMaps.read(request));
  handle('workspace:paper-maps-create',1,request=>paperMaps.create(request));
  handle('workspace:paper-maps-save',1,request=>paperMaps.save(request));
  handle('workspace:paper-artifacts-list',1,source=>paperArtifacts.list(source));
  handle('workspace:paper-artifacts-register',1,request=>paperArtifacts.register(request));
  handle('workspace:ai-reading-export',1,async raw=>{const request=AiExportSchema.parse(raw);if(choosingAi)return{status:'cancelled'};choosingAi=true;try{const options={title:'选择 AI 任务包存放位置',properties:['openDirectory'] as 'openDirectory'[]};const chosen=mainWindow?await dialog.showOpenDialog(mainWindow,options):await dialog.showOpenDialog(options);if(chosen.canceled||chosen.filePaths.length!==1)return{status:'cancelled'};return await aiReading.exportTask(request,chosen.filePaths[0]);}finally{choosingAi=false;}});
  handle('workspace:ai-reading-preview',1,async raw=>{const source=ArtifactSourceSchema.parse(raw);if(choosingAi)return{status:'cancelled'};choosingAi=true;try{const options={title:'预览外部 AI 阅读结果',properties:['openFile'] as 'openFile'[],filters:[{name:'PaperBus AI 结果 JSON',extensions:['json']}]};const chosen=mainWindow?await dialog.showOpenDialog(mainWindow,options):await dialog.showOpenDialog(options);if(chosen.canceled||chosen.filePaths.length!==1)return{status:'cancelled'};return await aiReading.previewResult(source,chosen.filePaths[0]);}finally{choosingAi=false;}});
  handle('workspace:ai-reading-adopt',1,raw=>aiReading.adopt(raw));
  handle('workspace:proposal-export',1,async raw=>{const request=ProposalExportSchema.parse(raw);if(choosingProposal)return{status:'cancelled'};choosingProposal=true;try{const options={title:'选择提案授权包存放位置',properties:['openDirectory'] as 'openDirectory'[]};const chosen=mainWindow?await dialog.showOpenDialog(mainWindow,options):await dialog.showOpenDialog(options);if(chosen.canceled||chosen.filePaths.length!==1)return{status:'cancelled'};return await proposalService.exportTask(request,chosen.filePaths[0]);}finally{choosingProposal=false;}});
  handle('workspace:proposal-preview',0,async()=>{if(choosingProposal)return{status:'cancelled'};choosingProposal=true;try{const options={title:'选择外部 Agent 提案 JSON',properties:['openFile'] as 'openFile'[],filters:[{name:'PaperBus 提案 JSON',extensions:['json']}]};const chosen=mainWindow?await dialog.showOpenDialog(mainWindow,options):await dialog.showOpenDialog(options);if(chosen.canceled||chosen.filePaths.length!==1)return{status:'cancelled'};return await proposalService.previewFile(chosen.filePaths[0]);}finally{choosingProposal=false;}});
  handle('workspace:proposal-accept',1,raw=>proposalService.accept(raw));
  handle('workspace:proposal-reject',1,raw=>proposalService.reject(raw));
  handle('workspace:proposal-state',0,()=>proposalService.state());
  handle('workspace:evidence-question-export',1,async raw=>{const request=QuestionExportSchema.parse(raw);if(choosingAi)return{status:'cancelled'};choosingAi=true;try{const options={title:'选择摘录提问任务包位置',properties:['openDirectory'] as 'openDirectory'[]};const chosen=mainWindow?await dialog.showOpenDialog(mainWindow,options):await dialog.showOpenDialog(options);if(chosen.canceled||chosen.filePaths.length!==1)return{status:'cancelled'};return await evidenceQuestion.exportTask(request,chosen.filePaths[0]);}finally{choosingAi=false;}});
  handle('workspace:evidence-question-preview',1,async raw=>{const source=QuestionSourceSchema.parse(raw);if(choosingAi)return{status:'cancelled'};choosingAi=true;try{const options={title:'预览外部 Agent 摘录提问结果',properties:['openFile'] as 'openFile'[],filters:[{name:'PaperBus 提问结果 JSON',extensions:['json']}]};const chosen=mainWindow?await dialog.showOpenDialog(mainWindow,options):await dialog.showOpenDialog(options);if(chosen.canceled||chosen.filePaths.length!==1)return{status:'cancelled'};return await evidenceQuestion.previewResult(source,chosen.filePaths[0]);}finally{choosingAi=false;}});
  handle('workspace:evidence-question-adopt',1,raw=>evidenceQuestion.adopt(raw));
  handle('workspace:evidence-outline-create',1,raw=>evidenceOutline.create(raw));
  handle('workspace:comparison-export',1,request=>comparisonExporter.export(request,async info=>{const options={title:'另存已提交比较材料（布局修订 '+info.canvasRevision+'）',defaultPath:'PaperBus-比较材料-'+info.viewId+'.md',filters:[{name:'Markdown',extensions:['md']}]},chosen=await chooseExportSave(options);return chosen.canceled?null:chosen.filePath??null;}));
  handle('workspace:export-note-markdown',1,request=>markdownExporter.export(request,async note=>{
    let title=note.title.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/g,'').slice(0,80);
    if(!title||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(title))title='笔记-'+note.note_id;
    const options={title:'导出已提交笔记 Markdown（revision '+note.revision+'）',defaultPath:title+'-r'+note.revision+'.md',filters:[{name:'Markdown',extensions:['md']}]};
    const result=await chooseExportSave(options);
    return result.canceled||!result.filePath?null:result.filePath;
  }));
  handle('workspace:export-note-office',1,request=>officeExporter.export(request,async note=>{
    let title=note.title.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/g,'').slice(0,80);
    if(!title||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(title))title='笔记-'+note.note_id;
    const options={title:'导出已提交笔记为 '+note.format.toUpperCase()+'（revision '+note.revision+'）',defaultPath:title+'-r'+note.revision+'.'+note.format,filters:OFFICE_FILTERS[note.format]};
    const result=await chooseExportSave(options);
    return result.canceled||!result.filePath?null:result.filePath;
  }));
  handle('workspace:annotation-note-copy',1,raw=>annotations.copyToNote(raw));
  handle('workspace:pdf-annotation-preview',1,raw=>pdfAnnotationImporter!.preview(raw));
  handle('workspace:pdf-annotation-cancel',1,raw=>pdfAnnotationImporter!.cancel(raw));
  handle('workspace:pdf-annotation-adopt',1,raw=>pdfAnnotationImporter!.adopt(raw));
  handle('workspace:annotation-list',0,()=>annotations.list());
  handle('workspace:annotation-save',1,raw=>annotations.save(raw));
  handle('workspace:evidence-list',0,()=>workspace.listEvidence());
  handle('workspace:evidence-capture',1,input=>workspace.captureEvidence(input));
  handle('workspace:drafts-load',0,()=>draftStore.load());
  handle('workspace:drafts-commit',1,input=>draftStore.commit(input));
  handle('workspace:canvas-load',0,()=>canvasStore.load());
  handle('workspace:canvas-command',1,async input=>{
    const result=await canvasStore.commit(input);
    // Cleanup cannot turn a durable layout acknowledgement into a false failure.
    if(result.status==='saved')await webTools?.reconcile().catch(()=>undefined);
    return result;
  });
  handle('workspace:canvas-close-reply',1,input=>{
    if(!input||typeof input!=='object'||Object.keys(input).some(k=>!['token','saved'].includes(k))||typeof input.token!=='string'||!/^[a-f0-9]{32}$/.test(input.token)||typeof input.saved!=='boolean')throw new Error('Invalid close confirmation');
    closeReplies.get(input.token)?.(input.saved);
  });
  const handleImportBatch=async(raw:unknown,kind:ImportKind='pdf')=>{
    const request=parseImportBatchRequest(raw);
    if(request.action==='status')return importQueue.status(request.job_id);
    if(request.action==='cancel')return importQueue.cancel(request.job_id);
    if(importingPdf||choosingBatch||(activeImportId&&importQueue.status(activeImportId).status==='running'))throw new Error('已有导入正在进行，请等待完成或取消队列。');
    if(!mainWindow)throw new Error('工作区窗口已关闭。');
    let files:string[];
    if(request.action==='choose'){
      choosingBatch=true;
      try{
        const picked=await dialog.showOpenDialog(mainWindow,importChooserOptions(kind));
        if(picked.canceled||picked.filePaths.length===0)return {status:'cancelled'};
        const checked=parseImportBatchRequest({action:'drop',paths:picked.filePaths});
        if(checked.action!=='drop')throw new Error('无效的文件选择。');
        files=checked.paths;
      }finally{choosingBatch=false;}
    }else files=request.paths;
    const batch=importQueue.start(files);activeImportId=batch.job_id;return batch;
  };
  handle('workspace:import-local',1,raw=>handleImportBatch(raw,'all'));
  handle('workspace:import-batch',1,raw=>handleImportBatch(raw));
  handle('workspace:import-documents',1,raw=>handleImportBatch(raw,'image'));
  handle('workspace:import-text',1,raw=>handleImportBatch(raw,'text'));
  handle('workspace:export-original-source',1,raw=>originalSourceExport.export(raw,async input=>{const options={title:'另存原始文献文件',defaultPath:input.fileName,filters:[{name:'原始文件',extensions:[path.extname(input.fileName).slice(1)]}]};const chosen=await chooseExportSave(options);return chosen.canceled||!chosen.filePath?null:chosen.filePath;}));
  handle('workspace:export-reading-pdf',1,raw=>{const owner=mainWindow,project=activeProject.path_key;const current=()=>mainWindow===owner&&!!owner&&!owner.isDestroyed()&&activeProject.path_key===project&&!mainCloseInProgress;return pdfReadingExport.export(raw,async input=>{if(!current())return null;const chosen=await chooseExportSave({title:'另存带摘录批注的 PDF（'+input.excerpts+' 条）',defaultPath:input.fileName,filters:[{name:'PDF',extensions:['pdf']}]});return !current()||chosen.canceled||!chosen.filePath?null:chosen.filePath;},current);});
  handle('preferences:load',0,()=>preferences.load());
  handle('preferences:update',1,patch=>preferences.update(patch));
  handle('workspace:read-asset', 1, id => workspace.readAsset(id));
  handle('workspace:write-asset',1,request=>workspace.writeAsset(request));
  handle('workspace:note-history-list',1,r=>workspace.listNoteHistory(r));
  handle('workspace:formula-recognize',1,r=>workspace.recognizeFormula(r));
  handle('workspace:formula-cancel',1,r=>workspace.cancelFormulaRecognition(r));
  handle('workspace:note-history-read',1,r=>workspace.readNoteHistory(r));
  handle('workspace:save-note', 1, async input => {const r=await workspace.saveNote(input);if(r.status==='saved'&&r.note)await nativeNotes?.notifyUpdated(r.note.id);return r;});
  handle('workspace:load-layout', 0, () => workspace.loadLayout());
  handle('workspace:save-layout', 1, input => workspace.saveLayout(input));
  handle('workspace:save-evidence', 1, anchor => workspace.saveEvidence(anchor));
  handle('workspace:web-tool',1,async request=>{
    if(!mainWindow)throw Error('No application window');
    if(!webTools){const owner=mainWindow;webTools=new WebToolRegistry(createHash('sha256').update(vaultRoot).digest('hex'),async()=>{
      const loaded=await canvasStore.load();if(loaded.status!=='ready'||!loaded.document)throw Error('当前工作区不可写，不能打开网页工具');return loaded.document.view_instances;
    },(config,notify)=>createNativeWebSurface(owner,config,notify,selection=>{
      if(mainWindow!==owner||owner.isDestroyed()||owner.webContents.isDestroyed()||owner.webContents.getURL()!==APP_URL)throw Error('当前工作区不可接收选区，请重新打开后再带回。');
      const held=webSelections.capture(selection);owner.webContents.send('workspace:web-selection',held);
    },async()=>{const result=await uiProblems.record({id:'PB-UI-'+randomUUID(),at:new Date().toISOString(),surface:'web',event:'async',kind:'Error'});if(result.status!=='saved')throw Error('UI_DIAGNOSTIC_UNAVAILABLE');}),state=>{
      if(mainWindow===owner&&!owner.isDestroyed()&&!owner.webContents.isDestroyed()&&owner.webContents.getURL()===APP_URL)owner.webContents.send('workspace:web-tool-state',state);
    });}return webTools.execute(request);
  });
  handle('workspace:browser', 1, async request => {
    if (!mainWindow || !request || typeof request !== 'object') throw new Error('Invalid browser request');
    if (!browserController) {
      const owner = mainWindow;
      browserController = new BrowserSession(() => {
        const module = require('./browser/createBrowserController') as {
          createBrowserController(window: BrowserWindow, notify?: (state: BrowserState) => void): {execute(request:BrowserRequest):Promise<BrowserState>;dispose():void};
        };
        return module.createBrowserController(owner, state => {
        if (mainWindow === owner && !owner.isDestroyed() && !owner.webContents.isDestroyed() &&
            owner.webContents.getURL() === APP_URL)
          owner.webContents.send('workspace:browser-state', state);
        });
      });
    }
    return browserController.execute(request);
  });
  handle('workspace:import-paper-version',1,async raw=>{
    const request=ImportPaperVersionSchema.parse(raw);
    if(importingPdf||choosingBatch||(activeImportId&&importQueue.status(activeImportId).status==='running'))return{status:'error',message:'已有资料导入正在进行，请等待完成后再导入版本。'};
    if(!mainWindow)return{status:'error',message:'工作区窗口已关闭。'};
    importingPdf=true;
    try{
      const snapshot=await workspace.snapshot();
      if(!snapshot.papers.some(p=>p.paperVersionId===request.paperVersionId&&p.sha256===request.expectedSha256))return{status:'error',message:'原版本不存在或摘要已变化，请重新选择资料。'};
      const selected=await dialog.showOpenDialog(mainWindow,{title:'导入同一论文的新 PDF 版本（保留旧原件与引用）',properties:['openFile'],filters:[{name:'PDF',extensions:['pdf']}]});
      if(selected.canceled||selected.filePaths.length!==1)return{status:'cancelled'};
      return await workspace.importPdfVersion(selected.filePaths[0],request);
    }catch(error){return{status:'error',message:pdfImportFailureMessage(error)??'新版本导入未确认，请核对资料列表。请检查 PDF 是否损坏、加密、超过 50 MiB，或当前工作区不可写；旧版本与引用保留。'};}
    finally{importingPdf=false;}
  });
  handle('workspace:import-pdf', 0, async () => {
    if (importingPdf || choosingBatch || (activeImportId&&importQueue.status(activeImportId).status==='running') || !mainWindow) return { status: 'cancelled' };
    importingPdf = true;
    try {
      const selected = await dialog.showOpenDialog(mainWindow, { title: '导入 PDF 文献', properties: ['openFile'], filters: [{ name: 'PDF', extensions: ['pdf'] }] });
      if (selected.canceled || selected.filePaths.length !== 1) return { status: 'cancelled' };
      return { status: 'imported', paper: await workspace.importPdfFile(selected.filePaths[0]) };
    } catch (error) { return { status: 'error', message: pdfImportFailureMessage(error)??'无法导入此 PDF。请检查文件是否损坏、加密或超过当前 50 MiB 限制。' }; }
    finally { importingPdf = false; }
  });
  await createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) void createWindow(); });
}).catch(async error => {
  console.error('PaperBus startup failed:', error);
  try {
    if (!mainWindow && activeProject?.root_path) {
      showingStartupRecovery = true;
      const pick=async (title:string,property:'openFile'|'openDirectory')=>{
        const selected=await dialog.showOpenDialog({
          title,properties:[property],
          ...(property==='openFile'?{filters:[{name:'PaperBus 研究包',extensions:['paperbus']}]}:{}),
        });
        return selected.canceled||selected.filePaths.length!==1?null:selected.filePaths[0];
      };
      const service=new ResearchPackageService(activeProject.root_path,{
        savePackage:async()=>null,
        choosePackage:()=>pick('选择 PaperBus 研究包','openFile'),
        chooseParent:()=>pick('选择恢复项目的父文件夹（将创建新目录）','openDirectory'),
        chooseProject:async()=>null,
      },root=>launchResearchProject(root,{executable:process.execPath,packaged:app.isPackaged,mainEntry:__filename,environment:process.env}));
      const result=await offerStartupPackageRecovery(error,{
        chooseAction:async detail=>{
          const answer=await dialog.showMessageBox({
            type:'warning',title:'PaperBus · 项目未能打开',message:'可以从已有研究包或可验证的本地历史恢复',
            detail,buttons:['从研究包恢复…','检查本地历史…','逐项找回项目资料…','退出'],defaultId:0,cancelId:3,noLink:true,
          });
          return answer.response===0?'restore':answer.response===1?'history':answer.response===2?'partial':'exit';
        },
        chooseOpen:async projectPath=>{
          const answer=await dialog.showMessageBox({
            type:'info',title:'PaperBus · 已恢复新项目',message:'研究包已恢复到新项目',
            detail:projectPath,buttons:['打开新项目','稍后打开'],defaultId:0,cancelId:1,noLink:true,
          });
          return answer.response===0;
        },
        report:async message=>{await dialog.showMessageBox({type:'warning',title:'PaperBus · 恢复结果',message});},
      },{
        restoreResearchPackage:()=>service.restore(),
        openRestoredProject:request=>service.openRestored(request),
      },{
        inspect:()=>service.inspectHistoricalRecovery(),
        confirm:async candidate=>{
          const answer=await dialog.showMessageBox({type:'warning',title:'从本地历史恢复',message:'找到可验证的修订 '+candidate.revision,
            detail:'此修订包含 '+candidate.entities+' 项记录。较新提交、当前布局及未提交草稿仍留在原目录。恢复会创建一个新项目。',
            buttons:['返回','选择新项目位置…'],defaultId:0,cancelId:0,noLink:true});
          return answer.response===1;
        },
        restore:candidate=>service.restoreHistoricalRecovery(candidate),
      },()=>runPartialRecovery(activeProject!.root_path));
      app.exit(result==='restored'?0:1);
      return;
    }
    dialog.showErrorBox('PaperBus 项目未能打开',startupFailureDetails(error));
  }catch{/* Preserve the original startup failure if the OS dialog is unavailable. */}
  app.exit(1);
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin' && !showingStartupRecovery) app.quit(); });
app.on('will-quit', () => {
  disposeReadingPackageIpc?.();disposeReadingPackageIpc=null;
  ipcMain.removeHandler('workspace:project-context');
  ipcMain.removeHandler('workspace:conflict-copy-save');
  ipcMain.removeHandler('workspace:vault-recovery-state');
  ipcMain.removeHandler('workspace:asset-recovery-inspect');
  ipcMain.removeHandler('workspace:asset-recovery-restore');
  ipcMain.removeHandler('workspace:export-reading-pdf');
  ipcMain.removeHandler('preferences:load');
  ipcMain.removeHandler('preferences:update');
  ipcMain.removeHandler('paperbus:get-environment');
  ipcMain.removeHandler('paperbus:choose-pdf');
  disposeManualQuestion?.();disposeManualQuestion=null;
  workspace?.cancelFormulaRecognitionOwner();
  webTools?.dispose();webTools=null;
  for (const channel of ['export-verified-recovery','restore-verified-recovery','export-partial-recovery','note-connections-list','note-connection-open','pdf-annotation-preview','pdf-annotation-cancel','pdf-annotation-adopt','annotation-note-copy','annotation-list','annotation-save','evidence-outline-create',"search-local","search-rebuild","search-status","symbol-recovery-commit","symbol-recovery-load","ui-problem-export","ui-problem-read","ui-problem-record","writer-recover","writer-recovery-state",'storage-cleanup-preview','storage-cleanup-apply','deletion-recovery-load','deletion-recovery-save','workbench-ui-load','workbench-ui-save','app-command-state','project-display-read','project-display-rename','agent-capabilities','agent-guide-export','agent-task-export','resource-library-comparison','resource-library-export','resource-library-list','resource-library-resolve','parse-recovery-export','parse-recovery-load','parse-recovery-read','parse-recovery-commit','open-native-note-window','resource-lifecycle-preview','resource-lifecycle-apply','resource-reference-list','resource-reference-inspect','ai-map-export','ai-map-preview','ai-map-adopt','research-recovery-load','research-recovery-commit','research-comparison-read','research-comparison-save','research-goals-list','research-dossier-save','research-goal-save','research-membership-save','symbol-review-list','symbol-save','symbol-mapping-save','symbol-cognition-save','symbol-review-record','tensor-check-list','tensor-check-save','chart-digitizer-list','chart-digitizer-save','chart-digitizer-export','evidence-question-export','evidence-question-preview','evidence-question-adopt','evidence-map-preview','evidence-map-generate','paper-html-export','paper-html-generate','comparison-export','ai-reading-export','ai-reading-preview','ai-reading-adopt','proposal-export','proposal-preview','proposal-accept','proposal-reject','proposal-state','note-duplicate','bibliography-read','bibliography-save','bibliography-export','import-text','import-documents','export-original-source','paper-html-list','paper-html-import','paper-html-frame-open','paper-html-frame-close','paper-maps-list','paper-maps-read','paper-maps-create','paper-maps-save','paper-artifacts-list','paper-artifacts-register','project-create','project-open-created','snapshot','package-export','package-restore','package-open-restored','package-open-project','export-note-markdown','export-note-office','read-asset','formula-recognize','formula-cancel','note-history-list','note-history-read','write-asset','save-note','load-layout','save-layout','save-evidence','import-paper-version','import-pdf','bibliography-recovery-load','bibliography-recovery-commit','import-local','import-batch','browser','canvas-load','canvas-command','canvas-close-reply','drafts-load','drafts-commit','evidence-list','evidence-capture','web-tool','document-quality-list','document-quality-save','document-quality-rollback','parse-run','parse-cancel','parse-list','parse-pending-list','parse-pending-resolve','parse-repair-propose','parse-repair-confirm','parse-repair-reject','parse-repair-list','experiment-choose-repo','experiment-list','experiment-create','experiment-export','experiment-import','experiment-accept-plan','experiment-accept-patch','experiment-apply','experiment-undo','experiment-record','experiment-reject','experiment-read'])
    ipcMain.removeHandler('workspace:' + channel);
  for (const channel of ['compute:templates','compute:runs','compute:prepare','compute:start','compute:cancel','compute:result','compute:compare']) ipcMain.removeHandler(channel);
});

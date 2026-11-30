import{STORAGE_CLEANUP_FILE}from'../../shared/storage-cleanup-api';
import{validateStorageCleanupJournal}from'../resources/StorageCleanupJournal';
import {DELETION_RECOVERY_FILE,DELETION_RECOVERY_MAX_BYTES,DeletionRecoveryEnvelopeSchema} from '../../shared/deletion-recovery-api';
import {WORKBENCH_UI_FILE,parseWorkbenchUiEnvelope} from '../../shared/workbench-ui-api';
import {PROJECT_DISPLAY_FILE,ProjectDisplaySchema} from '../../shared/project-display-api';
import {assertPackageImportLinks,assertPackageImportSources} from '../reading-packages/ReadingPackageImportJournal';
import {ReadingPackageImportRecordSchema} from '../../shared/package-import-api';
import {assertReadingPackageLinks} from '../reading-packages/ReadingPackageLinks';
import { EXPERIMENT_ARCHIVE, EXPERIMENT_RESTORED, experimentOwnedPath, verifyExperimentArchive, restoredTaskIds } from '../experiments/ExperimentArchive';
import {RESEARCH_RECOVERY_FILE,validateResearchRecoveryPackage} from '../research/ResearchRecoveryStore';
import{NativeNoteLayoutSchema,NATIVE_NOTE_LAYOUT_FILE}from'../../shared/native-note-layout';
import{PARSE_RECOVERY_FILE}from'../../shared/parse-recovery-api';
import{validateParseRecoveryPackage}from'../parse/ParseRecoveryStore';
import{assertParseTextSnapshot,assertParseRevisionLinks}from'../parse/ParseTextSnapshot';
import{assertManualAnswerHistory}from'../ai/ManualAnswerProvenance';
import{assertComparisonMatrixLinks}from'../research/ComparisonMatrixService';
import{assertResearchGoalLinks}from'../research/ResearchGoalLinks';
import{assertCanonicalMapHistory}from'../maps/AiMapHistory';import{CanonicalPaperMapSchema}from'../../shared/map-artifact-api';
import{assertGeneratedHtmlHistory}from'../html/GeneratedHtmlProvenance';import{checkedHtmlRecord}from'../workspace/PaperHtmlStore';
import{QUESTION_JOURNAL,parseQuestionJournal}from'../ai/QuestionJournal';
import{MANUAL_ANSWER_RECOVERY_FILE,validateManualAnswerRecoveryPackage}from'../ai/ManualAnswerRecoveryStore';
import{parseAiTaskJournal}from'../../shared/ai-reading-api';
import{AI_MAP_JOURNAL,parseAiMapJournal}from'../maps/AiMapJournal';
import{EXPERIMENT_JOURNAL}from'../../shared/experiment-api';
import{parseExperimentJournal}from'../experiments/ExperimentJournal';
import{PROPOSAL_JOURNAL_PATH}from'../proposals/ProposalJournal';
import{ProposalJournalSchema}from'../../shared/proposal-api';
import{assertAiMapJournalSources}from'../maps/AiMapJournalSources';
import{validAssetLocation}from'../store/asset-location';
import{assertAssetManifest}from'../store/asset-manifest';
import{assertSourceProvenanceLinks}from'../workspace/SourceProvenance';
import{assertNoteCopyHistory}from'../notes/NoteCopyHistory';
import{assertFrozenCommitAncestor}from'../maps/AiMapHistoricalSource';
import type{Entity,Snapshot}from'../store/VaultStore';
import{gzip,gunzip}from'node:zlib';import{promisify,isDeepStrictEqual}from'node:util';import{z}from'zod';
import{digest,StoreError}from'../store/storage-io';import{assertJson}from'../../shared/workspace';
import{isValidEntityId,isSha256}from'../../shared/domain';import{entityValidator}from'../store/EntityValidator';
import{assertPaperArtifactLinks}from'../workspace/PaperArtifactLinks';
import schema from'../../shared/schemas/entities.schema.json';
import{validateCanvasEnvelope}from'../workspace/CanvasDocumentStore';import{validatePortableDraftJournal as validateDraftJournal}from'../workspace/DraftJournalFormat';
import{SYMBOL_RECOVERY_JOURNAL_FILE}from'../symbols/SymbolRecoveryStore';
import type{PackageSummary}from'../../shared/research-package-api';
export type{PackageSummary}from'../../shared/research-package-api';
const gzipAsync=promisify(gzip),gunzipAsync=promisify(gunzip),MAGIC=Buffer.from('PAPERBUS1\n');
export const PACKAGE_LIMITS={files:8192,fileBytes:128*1024*1024,totalBytes:256*1024*1024,packedBytes:256*1024*1024,inflatedBytes:384*1024*1024}as const;
import{validateBibliographyRecoveryJournal}from'../bibliography/BibliographyRecoveryStore';
const SIDECARS=[STORAGE_CLEANUP_FILE,DELETION_RECOVERY_FILE,WORKBENCH_UI_FILE,PROJECT_DISPLAY_FILE,MANUAL_ANSWER_RECOVERY_FILE,RESEARCH_RECOVERY_FILE,EXPERIMENT_ARCHIVE,EXPERIMENT_RESTORED,'drafts/bibliography-drafts.json',PARSE_RECOVERY_FILE,NATIVE_NOTE_LAYOUT_FILE,'views/research-workspace.json','drafts/note-drafts.json','views/preferences.json','layout.json','ai/reading-tasks.json',QUESTION_JOURNAL,AI_MAP_JOURNAL,EXPERIMENT_JOURNAL,SYMBOL_RECOVERY_JOURNAL_FILE,PROPOSAL_JOURNAL_PATH];
export const RESEARCH_SIDECAR_PATHS:readonly string[]=SIDECARS;
const commitId=(v:unknown):v is string=>typeof v==='string'&&/^c_[a-f0-9]{32}$/.test(v);
const record=(v:any):v is Record<string,any>=>Boolean(v&&typeof v==='object'&&!Array.isArray(v));
const integer=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>=0;
const validateEntity=entityValidator(schema);
export function packagePathAllowed(value:string):boolean{
 return typeof value==='string'&&(value==='HEAD'||value==='HEAD.previous'||experimentOwnedPath(value)||SIDECARS.includes(value)||/^commits\/c_[a-f0-9]{32}\.json$/.test(value)||/^objects\/[a-zA-Z][a-zA-Z0-9_-]{0,95}\/r[1-9][0-9]*-[a-f0-9]{64}\.json$/.test(value)||/^assets\/[a-f0-9]{64}\.(?:pdf|bin)$/.test(value));
}
export type PackageReader=(path:string)=>Promise<Buffer|undefined>;
/** Same content graph for filesystem capture and untrusted in-memory preflight. */
export async function verifyResearchGraph(read:PackageReader):Promise<{summary:PackageSummary;paths:Set<string>}>{
 const paths=new Set<string>(),cache=new Map<string,Buffer>();let bytes=0;
 async function get(p:string,required=true){
  if(!packagePathAllowed(p))throw Error('INVALID_PACKAGE_PATH');let data=cache.get(p);if(!data){data=await read(p);if(!data){if(required)throw Error('PACKAGE_MISSING_FILE');return undefined;}if(data.length>PACKAGE_LIMITS.fileBytes||paths.size>=PACKAGE_LIMITS.files||bytes+data.length>PACKAGE_LIMITS.totalBytes)throw Error('PACKAGE_LIMIT_EXCEEDED');cache.set(p,data);paths.add(p);bytes+=data.length;}return data;
 }
 function json(data:Buffer){const v=JSON.parse(data.toString('utf8'));assertJson(v);return v;}
 const head=json((await get('HEAD'))!);if(!record(head)||!commitId(head.commit_id)||!isSha256(head.sha256))throw Error('INVALID_PACKAGE_HEAD');
 const commits=new Map<string,any>(),active=new Set<string>(),headEntities:any[]=[];
 const noteVersions=new Map<string,{note:Entity;commitId:string;commitRevision:number}>();
 const packageOrigins=new Map<string,unknown>(),packageReceipts=new Map<string,unknown>(),packageGraphs=new Map<string,unknown>();
 async function commit(id:string,upper=Number.MAX_SAFE_INTEGER){
  if(active.has(id))throw Error('CYCLIC_PACKAGE_HISTORY');if(commits.has(id)){if(commits.get(id).revision>=upper)throw Error('INVALID_PACKAGE_HISTORY_REVISION');return;}
  if(!commitId(id))throw Error('INVALID_PACKAGE_COMMIT');active.add(id);const raw=(await get(`commits/${id}.json`))!,v=json(raw);
  if(!record(v)||v.format!==1||v.id!==id||!integer(v.revision)||v.revision<1||v.revision>=upper||!record(v.objects)||!Array.isArray(v.assets)||!record(v.ledger)||v.parent_id!==null&&!commitId(v.parent_id))throw Error('INVALID_PACKAGE_COMMIT');
  if(id===head.commit_id&&digest(raw)!==head.sha256)throw Error('PACKAGE_HEAD_HASH_MISMATCH');
  commits.set(id,v);const commitEntities=new Map<string,Record<string,any>>();
  for(const[key,ref]of Object.entries(v.objects)as[string,any][]){
   if(!isValidEntityId(key)||!record(ref)||!isSha256(ref.sha256)||!integer(ref.bytes)||!integer(ref.revision)||ref.revision<1||ref.path!==`objects/${key}/r${ref.revision}-${ref.sha256}.json`)throw Error('INVALID_PACKAGE_OBJECT_REFERENCE');
   const data=(await get(ref.path))!;if(data.length!==ref.bytes||digest(data)!==ref.sha256)throw Error('PACKAGE_OBJECT_HASH_MISMATCH');const entity=json(data);
   if(!record(entity)||entity.id!==key||entity.revision!==ref.revision||!validateEntity(entity))throw Error('INVALID_PACKAGE_ENTITY');assertParseTextSnapshot(entity as Entity);commitEntities.set(entity.id,entity);if(id===head.commit_id)headEntities.push(entity);
   if(entity.entity_type==='note'){const key=entity.id+'/'+ref.sha256,known=noteVersions.get(key);if(!known||v.revision<known.commitRevision)noteVersions.set(key,{note:entity,commitId:id,commitRevision:v.revision});}
   const origin=entity.package_import??null;if(packageOrigins.has(entity.id)&&!isDeepStrictEqual(packageOrigins.get(entity.id),origin))throw Error('PACKAGE_IMPORT_ORIGIN_HISTORY_CHANGED');packageOrigins.set(entity.id,origin);
   if(entity.entity_type==='reading_package_import'){const content=Object.fromEntries(Object.entries(entity).filter(([k])=>!['revision','lifecycle','updated_at'].includes(k)));if(packageReceipts.has(entity.id)&&!isDeepStrictEqual(packageReceipts.get(entity.id),content))throw Error('PACKAGE_IMPORT_RECEIPT_HISTORY_CHANGED');packageReceipts.set(entity.id,content);}
   if(entity.entity_type==='paper_map'&&entity.graph?.version===3){const content=Object.fromEntries(Object.entries(entity).filter(([k])=>!['revision','lifecycle','updated_at'].includes(k)));if(packageGraphs.has(entity.id)&&!isDeepStrictEqual(packageGraphs.get(entity.id),content))throw Error('PACKAGE_MAP_HISTORY_CHANGED');packageGraphs.set(entity.id,content);}
  }
  assertAssetManifest(commitEntities.values(),v.assets);
  assertPackageImportLinks(Object.fromEntries(commitEntities));for(const e of commitEntities.values())if(e.entity_type==='reading_package_import')await assertPackageImportSources(ReadingPackageImportRecordSchema.parse(e),Object.fromEntries(commitEntities),name=>get(name));
  assertParseRevisionLinks(Object.fromEntries(commitEntities));assertPaperArtifactLinks(commitEntities);assertReadingPackageLinks(Object.fromEntries(commitEntities));assertSourceProvenanceLinks(commitEntities);assertResearchGoalLinks(Object.fromEntries(commitEntities),validateEntity);assertComparisonMatrixLinks(Object.fromEntries(commitEntities),schema);for(const e of commitEntities.values())if(e.entity_type==='paper_html'&&e.generated_from)await assertGeneratedHtmlHistory(checkedHtmlRecord(e),id,name=>get(name));
  for(const e of commitEntities.values())if(e.entity_type==='paper_map')await assertCanonicalMapHistory(CanonicalPaperMapSchema.parse(e),id,name=>get(name));
  for(const asset of v.assets){
   if(!record(asset)||!isSha256(asset.sha256)||!integer(asset.byte_size)||!validAssetLocation(asset.sha256,asset.stored_path))throw Error('INVALID_PACKAGE_ASSET_REFERENCE');
   const data=(await get(asset.stored_path))!;if(data.length!==asset.byte_size||digest(data)!==asset.sha256||asset.stored_path.endsWith('.pdf')&&data.subarray(0,5).toString('ascii')!=='%PDF-')throw Error('PACKAGE_ASSET_HASH_MISMATCH');
  }
  if(v.parent_id)await commit(v.parent_id,v.revision);active.delete(id);
 }
 await commit(head.commit_id);const previous=await get('HEAD.previous',false);if(previous){const p=json(previous);if(!record(p)||!commitId(p.commit_id)||!isSha256(p.sha256))throw Error('INVALID_PREVIOUS_PACKAGE_HEAD');const raw=(await get(`commits/${p.commit_id}.json`))!;if(digest(raw)!==p.sha256)throw Error('PREVIOUS_PACKAGE_HEAD_HASH_MISMATCH');await commit(p.commit_id);}
 // Legacy notes without copy provenance retain the previous package path. New
 // copy origins must be proven from the HEAD digest, never a parsed Map hit.
 const own=(value:object,key:string)=>Object.prototype.hasOwnProperty.call(value,key),copiedIds=new Set([...noteVersions.values()].filter(v=>own(v.note,'copied_from')).map(v=>v.note.id));
 if(copiedIds.size){
  const versions=[...noteVersions.values()].filter(v=>copiedIds.has(v.note.id)),origins=new Map<string,unknown>(),born=new Set<string>(),required=new Set<string>();
  for(const v of versions){
   const from=own(v.note,'copied_from')?v.note.copied_from:undefined;
   if(origins.has(v.note.id)&&!isDeepStrictEqual(origins.get(v.note.id),from))throw new StoreError('NOTE_COPY_HISTORY_INVALID');origins.set(v.note.id,from);
   if(v.note.revision===1)born.add(v.note.id);required.add(v.commitId);
   if(from)required.add(from.source_commit_id);
  }
  if([...copiedIds].some(id=>!born.has(id)))throw new StoreError('NOTE_COPY_HISTORY_INVALID');
  const snapshot=(c:any):Snapshot=>({commit:c,commit_id:c.id,revision:c.revision,objects:c.objects,entities:Object.create(null),recovered:false});
  const headSnapshot=snapshot(commits.get(head.commit_id)),authenticated=new Map<string,any>([[head.commit_id,headSnapshot.commit]]);
  const ids=[...required];if(ids.some(id=>!commits.has(id)))throw new StoreError('NOTE_COPY_HISTORY_UNAVAILABLE');
  const earliest=ids.reduce((a,b)=>commits.get(a).revision<=commits.get(b).revision?a:b),held=new Map<string,Buffer>();
  try{
   await assertFrozenCommitAncestor(headSnapshot,earliest,async id=>{const data=await get(`commits/${id}.json`);if(!data)throw new StoreError('NOTE_COPY_HISTORY_UNAVAILABLE');const raw=Buffer.from(data);held.set(id,raw);return raw;});
   for(const[id,raw]of held)authenticated.set(id,json(raw));
  }catch{throw new StoreError('NOTE_COPY_HISTORY_UNAVAILABLE');}
  if(ids.some(id=>!authenticated.has(id)))throw new StoreError('NOTE_COPY_HISTORY_UNAVAILABLE');
  for(const v of versions){
   const from=v.note.copied_from,source=authenticated.get(from.source_commit_id),containing=authenticated.get(v.commitId);
   if(source.revision>=containing.revision||(v.note.revision===1&&from.source_commit_id!==containing.parent_id))throw new StoreError('NOTE_COPY_HISTORY_INVALID');
   // Both snapshots are on the same authenticated, strictly ordered HEAD chain.
   // Use its source anchor to avoid rehashing that chain once per note revision.
   await assertNoteCopyHistory(v.note,snapshot(source),name=>get(name));
  }
 }
 await assertManualAnswerHistory([...noteVersions.values()],{commit:commits.get(head.commit_id),commit_id:head.commit_id,revision:commits.get(head.commit_id).revision,objects:commits.get(head.commit_id).objects,entities:Object.create(null),recovered:false},name=>get(name));
 let views=0,drafts=0;for(const name of SIDECARS){const data=await get(name,false);if(!data)continue;if(name===STORAGE_CLEANUP_FILE){validateStorageCleanupJournal(data);continue;}if(name===DELETION_RECOVERY_FILE){if(data.length>DELETION_RECOVERY_MAX_BYTES)throw Error('DELETION_RECOVERY_SIZE');DeletionRecoveryEnvelopeSchema.parse(json(data));}else if(name===WORKBENCH_UI_FILE){const ui=parseWorkbenchUiEnvelope(data);if(ui.state.agent_form.question||ui.state.agent_form.pending_request)drafts++;if(ui.state.pending_note_creation)drafts++;}else if(name===PROJECT_DISPLAY_FILE)ProjectDisplaySchema.parse(json(data));else if(name===MANUAL_ANSWER_RECOVERY_FILE)drafts+=validateManualAnswerRecoveryPackage(data);else if(name==='drafts/bibliography-drafts.json'){const j=validateBibliographyRecoveryJournal(JSON.parse(data.toString('utf8')));drafts+=j.entries.length;}else if(name===RESEARCH_RECOVERY_FILE)drafts+=validateResearchRecoveryPackage(data);else if(name==='views/research-workspace.json')views=validateCanvasEnvelope(data.toString('utf8')).document.view_instances.length;else if(name===NATIVE_NOTE_LAYOUT_FILE){const native=NativeNoteLayoutSchema.parse(json(data));for(const slot of native.slots)if(!headEntities.some(e=>e.id===slot.noteId&&e.entity_type==='note'))throw Error('NATIVE_WINDOW_NOTE_NOT_IN_PACKAGE');}else if(name==='drafts/note-drafts.json')drafts+=validateDraftJournal(data.toString('utf8')).document.drafts.length;else if(name===QUESTION_JOURNAL)parseQuestionJournal(data.toString('utf8'));else if(name==='ai/reading-tasks.json')parseAiTaskJournal(data.toString('utf8'));else if(name===AI_MAP_JOURNAL)await assertAiMapJournalSources(parseAiMapJournal(data),head.commit_id,p=>get(p));else if(name===EXPERIMENT_JOURNAL)parseExperimentJournal(data.toString('utf8'));else if(name===EXPERIMENT_RESTORED)restoredTaskIds(data);else if(name===PROPOSAL_JOURNAL_PATH)ProposalJournalSchema.parse(json(data));else json(data);}
 const experimentBytes=cache.get(EXPERIMENT_JOURNAL);if(experimentBytes)await verifyExperimentArchive(parseExperimentJournal(experimentBytes.toString('utf8')),experimentBytes,p=>get(p,false));else if(cache.has(EXPERIMENT_ARCHIVE)||cache.has(EXPERIMENT_RESTORED))throw Error('EXPERIMENT_ARCHIVE_WITHOUT_JOURNAL');
 const parseRecovery=cache.get(PARSE_RECOVERY_FILE);if(parseRecovery)validateParseRecoveryPackage(json(parseRecovery),Object.fromEntries(headEntities.map(e=>[e.id,e])));
 return{summary:{revision:commits.get(head.commit_id).revision,commit_id:head.commit_id,files:paths.size,bytes,papers:headEntities.filter(e=>e.entity_type==='paper_version'&&e.lifecycle==='active').length,notes:headEntities.filter(e=>e.entity_type==='note'&&e.lifecycle==='active').length,evidence:headEntities.filter(e=>e.entity_type==='evidence'&&e.lifecycle==='active').length,views,drafts},paths};
}
const Entry=z.object({path:z.string().min(1).max(240),bytes:z.number().int().min(0).max(PACKAGE_LIMITS.fileBytes),sha256:z.string().regex(/^[a-f0-9]{64}$/),data_base64:z.string().max(Math.ceil(PACKAGE_LIMITS.fileBytes/3)*4)}).strict();
const Envelope=z.object({format:z.literal('paperbus_research_package'),version:z.literal(1),created_at:z.string().datetime(),entries:z.array(Entry).min(1).max(PACKAGE_LIMITS.files)}).strict();
export async function encodeResearchPackage(files:Map<string,Buffer>):Promise<Buffer>{
 const verified=await verifyResearchGraph(async p=>files.get(p));if(verified.paths.size!==files.size)throw Error('UNREFERENCED_PACKAGE_FILES');
 const entries=[...files].sort(([a],[b])=>a.localeCompare(b)).map(([path,data])=>({path,bytes:data.length,sha256:digest(data),data_base64:data.toString('base64')}));
 const result=Buffer.concat([MAGIC,await gzipAsync(Buffer.from(JSON.stringify({format:'paperbus_research_package',version:1,created_at:new Date().toISOString(),entries}),'utf8'),{level:6})]);if(result.length>PACKAGE_LIMITS.packedBytes)throw Error('PACKAGE_LIMIT_EXCEEDED');return result;
}
export async function decodeResearchPackage(input:Buffer,maxInflatedBytes:number=PACKAGE_LIMITS.inflatedBytes):Promise<{files:Map<string,Buffer>;summary:PackageSummary}>{
 if(input.length>PACKAGE_LIMITS.packedBytes||!input.subarray(0,MAGIC.length).equals(MAGIC)||!Number.isSafeInteger(maxInflatedBytes)||maxInflatedBytes<=0||maxInflatedBytes>PACKAGE_LIMITS.inflatedBytes)throw Error('INVALID_PACKAGE_CONTAINER');
 const inflated=await gunzipAsync(input.subarray(MAGIC.length),{maxOutputLength:maxInflatedBytes}),raw=JSON.parse(inflated.toString('utf8'));assertJson(raw);const envelope=Envelope.parse(raw),names=new Set<string>(),files=new Map<string,Buffer>();let total=0;
 for(const e of envelope.entries){if(!packagePathAllowed(e.path))throw Error('INVALID_PACKAGE_PATH');if(names.has(e.path.toLowerCase()))throw Error('DUPLICATE_PACKAGE_PATH');names.add(e.path.toLowerCase());total+=e.bytes;if(total>PACKAGE_LIMITS.totalBytes)throw Error('PACKAGE_LIMIT_EXCEEDED');if(!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(e.data_base64))throw Error('INVALID_PACKAGE_BASE64');const data=Buffer.from(e.data_base64,'base64');if(data.length!==e.bytes||data.toString('base64')!==e.data_base64||digest(data)!==e.sha256)throw Error('PACKAGE_ENTRY_MISMATCH');files.set(e.path,data);}
 const verified=await verifyResearchGraph(async p=>files.get(p));if(verified.paths.size!==files.size)throw Error('UNREFERENCED_PACKAGE_FILES');return{files,summary:verified.summary};
}

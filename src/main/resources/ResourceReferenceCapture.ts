import {WORKBENCH_UI_FILE,WORKBENCH_UI_MAX_BYTES,parseWorkbenchUiEnvelope} from '../../shared/workbench-ui-api';
import {DELETION_RECOVERY_FILE,DELETION_RECOVERY_MAX_BYTES,DeletionRecoveryEnvelopeSchema,deletionRecoveryReferenceProjection} from '../../shared/deletion-recovery-api';
import path from 'node:path';
import {TextDecoder} from 'node:util';
import type {ReferenceCoverage,ReferenceObservation} from '../../shared/resource-reference-api';
import {assertJson} from '../../shared/workspace';
import {parseAiTaskJournal} from '../../shared/ai-reading-api';
import type {VaultStore,Snapshot} from '../store/VaultStore';
import {checkedPath,digest,encode,StoreError} from '../store/storage-io';
import {readBoundedFile} from '../store/bounded-file';
import {requirePlainParent} from '../exchange/ResearchPackageStore';
import {validateCanvasEnvelope} from '../workspace/CanvasDocumentStore';
import {validateDraftJournal} from '../workspace/DraftJournalStore';
import {DRAFT_JOURNAL_FILE,DraftJournalFiles} from '../workspace/DraftJournalFiles';
import {validateResearchRecoveryJournal} from '../research/ResearchRecoveryStore';
import {validateParseRecoveryJournal} from '../parse/ParseRecoveryStore';
import {PARSE_RECOVERY_FILE,PARSE_RECOVERY_LIMITS} from '../../shared/parse-recovery-api';
import {parseQuestionJournal,QUESTION_JOURNAL} from '../ai/QuestionJournal';
import {parseAiMapJournal,taskFromRegistration,AI_MAP_JOURNAL} from '../maps/AiMapJournal';
import {analyzeResourceReferences,type ReferenceSidecar} from './ResourceReferenceGraph';
import {ProposalJournalSchema,MAX_JOURNAL_BYTES} from '../../shared/proposal-api';
import {PROPOSAL_JOURNAL_PATH} from '../proposals/ProposalJournal';
import {EXPERIMENT_JOURNAL} from '../../shared/experiment-api';
import {parseExperimentJournal} from '../experiments/ExperimentJournal';
const MiB=1024*1024,scopeNote='本次检查当前规范资料、窗口、草稿与登记的冻结来源；未穷举全部历史版本或项目外文件，不代表可以删除原件。';
const files=[{source:'deletion_recovery',path:DELETION_RECOVERY_FILE,limit:DELETION_RECOVERY_MAX_BYTES},{source:'workbench_ui',path:WORKBENCH_UI_FILE,limit:WORKBENCH_UI_MAX_BYTES},{source:'canvas',path:'views/research-workspace.json',limit:32*MiB},{source:'note_drafts',path:'drafts/note-drafts.json',limit:64*MiB},{source:'research_drafts',path:'drafts/research-drafts.json',limit:16*MiB},{source:'parse_drafts',path:PARSE_RECOVERY_FILE,limit:PARSE_RECOVERY_LIMITS.journalBytes},{source:'ai_reading',path:'ai/reading-tasks.json',limit:8*MiB},{source:'ai_question',path:QUESTION_JOURNAL,limit:8*MiB},{source:'ai_map',path:AI_MAP_JOURNAL,limit:8*MiB},{source:'proposal_journal',path:PROPOSAL_JOURNAL_PATH,limit:MAX_JOURNAL_BYTES},{source:'experiment_journal',path:EXPERIMENT_JOURNAL,limit:32*MiB}]as const;
function parseSidecar(source:ReferenceSidecar['source'],bytes:Buffer):any{
 if(source==='workbench_ui')return parseWorkbenchUiEnvelope(bytes);
 const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),raw=JSON.parse(text);assertJson(raw);
 switch(source){
  case'deletion_recovery':return DeletionRecoveryEnvelopeSchema.parse(raw);
  case'canvas':{const v=validateCanvasEnvelope(text);if(v.format!==1||v.document.schema_version!==1)throw Error('REFERENCE_FUTURE_FORMAT');return v;}
  case'note_drafts':{const v=validateDraftJournal(text);if(v.format!==1||v.document.schema_version!==1)throw Error('REFERENCE_FUTURE_FORMAT');return v;}
  case'research_drafts':return validateResearchRecoveryJournal(raw);
  case'parse_drafts':return validateParseRecoveryJournal(raw);
  case'ai_reading':return parseAiTaskJournal(text);
  case'ai_question':return parseQuestionJournal(text);
  case'ai_map':return{requests:parseAiMapJournal(bytes).requests.map(r=>taskFromRegistration(r).task)};
  case'proposal_journal':return ProposalJournalSchema.parse(raw);
  case'experiment_journal':return parseExperimentJournal(text);
 }
}
/** Internal capability. Caller MUST hold this vault's writer for the entire call;
 * it never acquires another writer and never initializes, repairs or writes a sidecar. */
export async function captureReferenceState(vault:VaultStore,snapshot:Snapshot){
 await requirePlainParent(vault.root);if(snapshot.recovered)throw new StoreError('REFERENCE_HEAD_RECOVERY_REQUIRED');
 const rootIdentity=path.resolve(vault.root).replaceAll('\\','/').toLowerCase();
 const coverage:ReferenceCoverage[]=[{source:'canonical',status:'checked'}],sidecars:ReferenceSidecar[]=[],observed:unknown[]=['reference-observation@5',rootIdentity,snapshot.commit_id,digest(encode(snapshot.commit))];
 for(const f of files){
  let bytes:Buffer;
  try{
   if(f.path===DRAFT_JOURNAL_FILE){
    const portable=await new DraftJournalFiles(vault.root).portableSnapshot();
    if(!portable)throw new StoreError('ENOENT');
    bytes=portable;
   }else{
    bytes=await readBoundedFile(await checkedPath(vault.root,f.path),f.limit);
   }
  }
  catch(e){const missing=(e as NodeJS.ErrnoException).code==='ENOENT';coverage.push({source:f.source,status:missing?'missing':'incomplete',...(!missing?{reason:'文件无法按限额读取，或存在链接；未修改原文件。'}:{})});observed.push([f.source,missing?'missing':'unreadable']);continue;}
  try{const value=parseSidecar(f.source,bytes);observed.push([f.source,f.source==='deletion_recovery'?digest(encode(deletionRecoveryReferenceProjection(value))):digest(bytes)]);sidecars.push({source:f.source,value});coverage.push({source:f.source,status:'checked'});}
  catch{observed.push([f.source,'invalid',digest(bytes)]);coverage.push({source:f.source,status:'incomplete',reason:'文件损坏、版本尚不支持或内容未通过验证；原字节保留。'});}
 }
 const graph=analyzeResourceReferences(snapshot.entities,sidecars);
 for(const i of graph.issues){const c=coverage.find(c=>c.source===i.source)!;c.status='incomplete';c.reason=[c.reason,i.reason].filter(Boolean).join('；');}
 const observation:ReferenceObservation={observedAt:new Date().toISOString(),observationSha256:digest(encode(observed)),revision:snapshot.revision,complete:coverage.every(c=>c.status!=='incomplete'),coverage,scopeNote};
 return{graph,observation};
}

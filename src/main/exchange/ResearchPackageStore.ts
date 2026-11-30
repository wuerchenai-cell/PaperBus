import { collectExperimentArchive, EXPERIMENT_ARCHIVE, EXPERIMENT_RESTORED } from '../experiments/ExperimentArchive';
import {requirePlainParent} from '../store/plain-parent';
export {requirePlainParent} from '../store/plain-parent';
import { parseExperimentJournal } from '../experiments/ExperimentJournal';
import { EXPERIMENT_JOURNAL } from '../../shared/experiment-api';
import { atomic, encode } from '../store/storage-io';
import{readFile,lstat,mkdir}from'node:fs/promises';import path from'node:path';
import{VaultStore}from'../store/VaultStore';import{checkedPath,immutable,digest}from'../store/storage-io';
import{CanvasDocumentStore}from'../workspace/CanvasDocumentStore';import{DraftJournalStore}from'../workspace/DraftJournalStore';
import{DRAFT_JOURNAL_FILE,DraftJournalFiles}from'../workspace/DraftJournalFiles';
import{PACKAGE_LIMITS,verifyResearchGraph,encodeResearchPackage,decodeResearchPackage,type PackageSummary}from'./ResearchPackage';
export async function captureResearchPackage(root:string):Promise<{bytes:Buffer;summary:PackageSummary}>{return collectResearchPackage(root,false);}
export async function validateResearchProjectForOpen(root:string):Promise<void>{await collectResearchPackage(root,true);}
async function collectResearchPackage(root:string,opening:boolean):Promise<{bytes:Buffer;summary:PackageSummary}>{
 const absolute=path.resolve(root),info=await lstat(absolute);if(!info.isDirectory()||info.isSymbolicLink())throw Error('INVALID_PACKAGE_SOURCE');await readFile(await checkedPath(absolute,'HEAD'));
 const vault=await VaultStore.open(absolute);return vault.withWriter(async()=>{
  if((await vault.readSnapshot()).recovered)throw Error('SOURCE_RECOVERY_REQUIRED');
  const files=new Map<string,Buffer>();let total=0;
  const readOwned=async (relative:string):Promise<Buffer|undefined>=>{
   if(files.has(relative))return files.get(relative);
   let data:Buffer|undefined;
   if(relative===DRAFT_JOURNAL_FILE){
    data=await new DraftJournalFiles(absolute).portableSnapshot();
   }else{
    const target=await checkedPath(absolute,relative);let stat;
    try{stat=await lstat(target);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
    if(!stat.isFile()||stat.isSymbolicLink())throw Error('INVALID_PACKAGE_SOURCE_FILE');
    if(stat.size>PACKAGE_LIMITS.fileBytes||total+stat.size>PACKAGE_LIMITS.totalBytes||files.size>=PACKAGE_LIMITS.files)throw Error('PACKAGE_LIMIT_EXCEEDED');
    data=await readFile(target);
   }
   if(!data)return undefined;
   total+=data.length;if(total>PACKAGE_LIMITS.totalBytes||data.length>PACKAGE_LIMITS.fileBytes||files.size>=PACKAGE_LIMITS.files)throw Error('PACKAGE_LIMIT_EXCEEDED');
   files.set(relative,data);return data;
  };
  const journalBytes=await readOwned(EXPERIMENT_JOURNAL);
  if(journalBytes){
   const contextBytes=await readOwned(EXPERIMENT_RESTORED),archive=await readOwned(EXPERIMENT_ARCHIVE);
   let legacyHistory=false;if(contextBytes){const context=JSON.parse(contextBytes.toString('utf8'));legacyHistory=context.format==='paperbus_restored_experiment_history'&&context.version===1&&context.attachmentsIncluded===false&&!archive;}
   // Opening a known restored legacy graph is different from exporting a complete new backup.
   if(!(opening&&legacyHistory)){const attachments=await collectExperimentArchive(parseExperimentJournal(journalBytes.toString('utf8')),journalBytes,readOwned);for(const[p,b]of attachments)files.set(p,b);}
  }
  const verified=await verifyResearchGraph(readOwned);return{bytes:await encodeResearchPackage(files),summary:verified.summary};
 });
}
/** No overwrite/merge path exists: every restore gets a brand-new vault. */
export async function restoreResearchPackage(input:Buffer,destination:string):Promise<PackageSummary>{
 const decoded=await decodeResearchPackage(input),target=path.resolve(destination);if(!path.isAbsolute(destination)||target===path.dirname(target))throw Error('INVALID_RESTORE_DESTINATION');await requirePlainParent(path.dirname(target));
 try{await lstat(target);throw Error('RESTORE_DESTINATION_EXISTS');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 await mkdir(target,{recursive:false});for(const[relative,data]of decoded.files)await immutable(target,relative,data);
 // Exercise the actual production readers, not an alternate backup-only model.
 const vault=await VaultStore.open(target),snapshot=await vault.readSnapshot();if(snapshot.recovered||snapshot.commit_id!==decoded.summary.commit_id)throw Error('RESTORE_HEAD_MISMATCH');
 const canvas=await(await CanvasDocumentStore.open(target)).load(),drafts=await(await DraftJournalStore.open(target)).load();if(canvas.status==='error'||drafts.status==='error')throw Error('RESTORE_VIEW_OR_DRAFT_INVALID');
 for(const[relative,data]of decoded.files)if(digest(await readFile(await checkedPath(target,relative)))!==digest(data))throw Error('RESTORE_BYTES_MISMATCH');
 const journal=decoded.files.get(EXPERIMENT_JOURNAL);
 if(journal){const doc=parseExperimentJournal(journal.toString('utf8'));await atomic(target,EXPERIMENT_RESTORED,encode({format:'paperbus_restored_experiment_history',version:1,taskIds:doc.tasks.map(t=>t.taskId),attachmentsIncluded:decoded.files.has(EXPERIMENT_ARCHIVE)}));}
 await vault.rebuildIndex();return decoded.summary;
}

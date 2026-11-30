import{TextDecoder}from'node:util';import type{Snapshot,Entity}from'../store/VaultStore';
import{digest,StoreError}from'../store/storage-io';import{buildAiMapTask}from'./AiMapCandidate';
import{assertFrozenCommitAncestor}from'./AiMapHistoricalSource';import{taskFromRegistration,type AiMapJournal}from'./AiMapJournal';
/** ResearchPackage already authenticates the complete content graph. This binds each sidecar to it. */
export async function assertAiMapJournalSources(journal:AiMapJournal,headId:string,read:(path:string)=>Promise<Buffer|undefined>){
 const get=async(p:string)=>{const b=await read(p);if(!b)throw new StoreError('AI_MAP_JOURNAL_SOURCE_MISSING');return b;},json=(b:Buffer)=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));
 const currentRaw=await get(`commits/${headId}.json`),currentCommit=json(currentRaw),current={commit:currentCommit,commit_id:headId,revision:currentCommit.revision}as Snapshot;
 for(const registration of journal.requests){const{bytes,task}=taskFromRegistration(registration),raw=await get(`commits/${task.source_commit_id}.json`);if(digest(raw)!==registration.source_commit_sha256)throw new StoreError('AI_MAP_JOURNAL_SOURCE_HASH');
  await assertFrozenCommitAncestor(current,task.source_commit_id,id=>get(`commits/${id}.json`));
  const commit=json(raw),entities:Record<string,Entity>=Object.create(null);for(const[id,ref]of Object.entries(commit.objects)as[string,any][])entities[id]=json(await get(ref.path));
  const frozen={commit,entities,objects:commit.objects,revision:commit.revision,commit_id:commit.id,recovered:false}as Snapshot,paper=entities[task.paper_version_id],asset=paper&&entities[paper.asset_id];if(!asset)throw new StoreError('AI_MAP_JOURNAL_SOURCE_MISSING');
  const rebuilt=buildAiMapTask(frozen,await get(asset.stored_path),{...{paperVersionId:task.paper_version_id,assetSha256:task.asset_sha256,evidenceIds:task.evidence.map(e=>e.id),requestId:task.request_id,instruction:task.instruction},createdAt:task.created_at});
  if(!rebuilt.bytes.equals(bytes))throw new StoreError('AI_MAP_JOURNAL_SOURCE_MISMATCH');
 }
}

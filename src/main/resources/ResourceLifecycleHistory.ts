/** 2026-10-23: recover lifecycle receipts from the canonical ledger and authenticated commits. */
import {isDeepStrictEqual, TextDecoder} from 'node:util';
import type {CommandReceipt} from '../../shared/domain';
import {isSha256} from '../../shared/domain';
import {assertFrozenCommitAncestor} from '../maps/AiMapHistoricalSource';
import {readBoundedFile} from '../store/bounded-file';
import {VaultStore, type Entity, type Snapshot} from '../store/VaultStore';
import {checkedPath, digest, encode, StoreError} from '../store/storage-io';

type ExpectedLifecycleReceipt = {
  resourceId:string;relatedResources?:{id:string;revision:number}[];
  targetLifecycle:'active' | 'archived' | 'deleted';
  expectedResourceRevision:number;
  expectedStoreRevision:number;
};
type LifecycleReceiptResult =
  | {status:'absent'}
  | {status:'known'; receipt:CommandReceipt; resource:Entity}
  | {status:'conflict'; code:string};
const limit = 32 * 1024 * 1024;
const own = (value:object, key:string) => Object.prototype.hasOwnProperty.call(value, key);
const record = (value:unknown):value is Record<string, any> => value !== null && typeof value === 'object' && !Array.isArray(value);
const validCommit = (value:unknown):value is string => typeof value === 'string' && /^c_[a-f0-9]{32}$/.test(value);
const conflict = ():LifecycleReceiptResult => ({status:'conflict', code:'IDEMPOTENCY_REUSE'});
const unavailable = ():never => { throw new StoreError('RESOURCE_HISTORY_UNAVAILABLE'); };
const content = (entity:Entity) => Object.fromEntries(Object.entries(entity).filter(([key]) => !['lifecycle', 'revision', 'updated_at'].includes(key)));

/** Restore only members of the package's actual deletion transaction. Directory
 * membership alone cannot distinguish a prior, separately deleted artifact. */
export async function readPackageDeletionMembers(vault:VaultStore,current:Snapshot,resource:Entity):Promise<Set<string>> {
  if(resource.lifecycle!=='deleted')return new Set();
  const candidates=Object.entries(current.commit.ledger).filter(([,value])=>
    record(value)&&record(value.receipt)&&value.receipt.status==='applied'&&
    value.receipt.affected_entity_ids?.[0]===resource.id);
  for(const [key,known]of candidates.reverse()){
    const receipt=known.receipt;
    if(!validCommit(receipt.commit_id))return unavailable();
    let targetRaw:Buffer|undefined;
    const read=async(id:string)=>{
      const raw=await readBoundedFile(await checkedPath(vault.root,`commits/${id}.json`),limit);
      if(id===receipt.commit_id)targetRaw=raw;
      return raw;
    };
    await assertFrozenCommitAncestor(current,receipt.commit_id,read);
    if(receipt.commit_id===current.commit_id){
      targetRaw=await read(receipt.commit_id);
      if(!isDeepStrictEqual(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(targetRaw)),current.commit))return unavailable();
    }
    if(!targetRaw)return unavailable();
    const target=await VaultStore.readFrozenSnapshot(vault.root,receipt.commit_id,digest(targetRaw),{readLimits:{commitBytes:limit,objectBytes:limit}});
    const pack=target.entities[resource.id];
    if(!pack||pack.lifecycle!=='deleted'||pack.revision!==resource.revision)continue;
    if(!Array.isArray(receipt.affected_entity_ids))return unavailable();
    const related=receipt.affected_entity_ids.slice(1).map((id:string)=>({id,revision:target.entities[id]?.revision-1}));
    const verified=await readLifecycleReceipt(vault,current,key,{resourceId:resource.id,targetLifecycle:'deleted',expectedResourceRevision:pack.revision-1,expectedStoreRevision:receipt.base_revision,relatedResources:related});
    if(verified.status!=='known')return unavailable();
    return new Set(related.filter((r:{id:string})=>current.entities[r.id]?.lifecycle==='deleted'&&current.entities[r.id]?.revision===target.entities[r.id]?.revision).map((r:{id:string})=>r.id));
  }
  // Older single-resource deletion receipts have no members to restore.
  return new Set();
}

/** Internal read-only capability: current must be a snapshot authenticated by VaultStore. */
export async function readLifecycleReceipt(
  vault:VaultStore, current:Snapshot, key:string, expected:ExpectedLifecycleReceipt,
):Promise<LifecycleReceiptResult> {
  try {
    // Hold the trusted commit and scalar request identity across asynchronous reads.
    current = {...current, commit:structuredClone(current.commit)};
    expected = {...expected};
    if (current.recovered || !record(current.commit.ledger)) unavailable();
    if (!own(current.commit.ledger, key)) return {status:'absent'};
    const known = current.commit.ledger[key];
    if (!record(known) || !isSha256(known.fingerprint) || !record(known.receipt)) return conflict();
    const receipt = known.receipt;
    if (receipt.status !== 'applied' || receipt.error_code !== null || receipt.idempotency_key !== key ||
        receipt.base_revision !== expected.expectedStoreRevision || !validCommit(receipt.commit_id) ||
        !Array.isArray(receipt.affected_entity_ids) || JSON.stringify(receipt.affected_entity_ids)!==JSON.stringify([expected.resourceId,...(expected.relatedResources??[]).map(r=>r.id)]) ||
        typeof receipt.next_action !== 'string' || receipt.next_action.length === 0 ||
        !Number.isSafeInteger(expected.expectedResourceRevision) || expected.expectedResourceRevision < 1 ||
        !Number.isSafeInteger(expected.expectedStoreRevision) || expected.expectedStoreRevision < 1 ||
        !Number.isSafeInteger(expected.expectedResourceRevision + 1) || !Number.isSafeInteger(expected.expectedStoreRevision + 1) ||
        !['active', 'archived', 'deleted'].includes(expected.targetLifecycle)) return conflict();

    const readCommit = async (id:string) => readBoundedFile(await checkedPath(vault.root, `commits/${id}.json`), limit);
    const targetId = receipt.commit_id;
    let targetRaw:Buffer | undefined;
    await assertFrozenCommitAncestor(current, targetId, async id => {
      const raw = await readCommit(id);
      if (id === targetId) targetRaw = raw;
      return raw;
    });
    if (targetId === current.commit_id) {
      targetRaw = await readCommit(targetId);
      // The current commit has no descendant digest. Bind its raw content to the
      // already authenticated snapshot before using its digest for the frozen read.
      if (!isDeepStrictEqual(JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(targetRaw)), current.commit)) unavailable();
    }
    if (!targetRaw) return unavailable();
    const options = {readLimits:{commitBytes:limit, objectBytes:limit}};
    // For an ancestor, targetRaw was accepted by the current commit's hash chain.
    // This digest is never accepted solely because the file can be read.
    const target = await VaultStore.readFrozenSnapshot(vault.root, targetId, digest(targetRaw), options);
    if (target.revision !== expected.expectedStoreRevision + 1 || target.commit_id !== receipt.commit_id ||
        !own(target.commit.ledger, key) || !isDeepStrictEqual(target.commit.ledger[key], known)) return conflict();
    const parentId = target.commit.parent_id, parentSha256 = target.commit.parent_sha256;
    if (!validCommit(parentId) || typeof parentSha256 !== 'string' || !isSha256(parentSha256)) return unavailable();
    await assertFrozenCommitAncestor(target, parentId, readCommit);
    const parent = await VaultStore.readFrozenSnapshot(vault.root, parentId, parentSha256, options);
    if (parent.revision !== expected.expectedStoreRevision || own(parent.commit.ledger, key)) return conflict();
    const resource = own(target.entities, expected.resourceId) ? target.entities[expected.resourceId] : undefined;
    const prior = own(parent.entities, expected.resourceId) ? parent.entities[expected.resourceId] : undefined;
    if (!resource || !prior || resource.id !== expected.resourceId || prior.id !== expected.resourceId ||
        resource.revision !== expected.expectedResourceRevision + 1 || prior.revision !== expected.expectedResourceRevision ||
        resource.lifecycle !== expected.targetLifecycle ||
        (expected.targetLifecycle === 'deleted' ? !['active', 'archived'].includes(prior.lifecycle) : prior.lifecycle !== 'deleted') ||
        !isDeepStrictEqual(content(resource), content(prior)) ||
        digest(encode({type:'put_entities', origin:'local_user', entities:[resource,...(expected.relatedResources??[]).map(r=>target.entities[r.id])]})) !== known.fingerprint) return conflict();
    for(const r of expected.relatedResources??[]){const before=parent.entities[r.id],after=target.entities[r.id];if(!before||!after||before.revision!==r.revision||after.revision!==r.revision+1||after.lifecycle!==expected.targetLifecycle||!isDeepStrictEqual(content(before),content(after)))return conflict();}
    return {status:'known', receipt:structuredClone(receipt) as CommandReceipt, resource:structuredClone(resource)};
  } catch {
    // A known request with unreadable, unbounded, unauthenticated or non-ancestor
    // history must never fall through to a new lifecycle submission.
    return unavailable();
  }
}

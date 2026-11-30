import type {AssetRecoverySource} from './MissingAssetRecoveryService';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { open, readFile, readdir, unlink, lstat } from 'node:fs/promises';
import path from 'node:path';
import type { CommandReceipt } from '../../shared/domain';
import { isValidEntityId, isSha256 } from '../../shared/domain';
import { AssetStore, type AssetDescriptor } from './AssetStore';
import { assertAssetManifest } from './asset-manifest';
import { assetEntityLocation } from './asset-location';
import { atomic, checkedPath, digest, directory, encode, immutable, StoreError, reportCleanupFailure } from './storage-io';
import {readBoundedFile} from './bounded-file';
import { checkVersions, snapshotFiles, type SnapshotFiles, type FileVersions } from './snapshot-file-versions';
import type {VaultRecoveryHealth,VaultHeadHealth} from '../../shared/vault-recovery-api';

export type Entity = Record<string, any>;
export type CommitStage = 'object_written' | 'manifest_written' | 'before_head' | 'after_head';
export interface ObjectReference { path: string; sha256: string; bytes: number; revision: number }
interface LedgerEntry { fingerprint: string; receipt: CommandReceipt }
interface Commit { format: 1; id: string; revision: number; parent_id: string | null; parent_sha256?: string; objects: Record<string, ObjectReference>; assets: AssetDescriptor[]; ledger: Record<string, LedgerEntry> }
export interface Snapshot { commit_id: string; revision: number; entities: Record<string, Entity>; objects: Record<string, ObjectReference>; recovered: boolean; commit: Commit }
interface Options { onCommitStage?: (stage: CommitStage) => void | Promise<void>;readLimits?:{commitBytes:number;objectBytes:number} }
const validCommit = (id: unknown): id is string => typeof id === 'string' && /^c_[a-f0-9]{32}$/.test(id);
const queues = new Map<string, Promise<void>>();
// Overlapping reads share a result only within the same verification policy.
const snapshotVerificationsInFlight=new Map<string,{
  result:Promise<Omit<Snapshot,'recovered'>>;
  readers:number;
}>();
const verifiedManifests = new WeakMap<Snapshot, string>();
// Main-process projections can reuse derived values for this exact authenticated manifest.
export const snapshotManifestSha = (snapshot: Snapshot): string | undefined => verifiedManifests.get(snapshot);
const VALIDATION_BATCH_SIZE = 4;
interface RememberedSnapshot {
  commitSha: string;
  files: SnapshotFiles;
  versions: FileVersions;
  entitiesJson: string;
  checkedAt: number;
}
const recentReads = new Map<string, RememberedSnapshot>();
const MAX_REUSE_MS = 60_000;

/** Overlap independent file reads without returning partial data or leaving
 * background checks running on failure. Consume in manifest order. */
async function verifyInBatches<T,R>(items:readonly T[],verify:(item:T)=>Promise<R>,accept:(value:R)=>void=()=>{}):Promise<void>{
  let next=0,stopped=false;
  const results:PromiseSettledResult<R>[]=[];
  const worker=async()=>{while(!stopped){const index=next++;if(index>=items.length)return;try{results[index]={status:'fulfilled',value:await verify(items[index])};}catch(reason){results[index]={status:'rejected',reason};stopped=true;}}};
  await Promise.all(Array.from({length:Math.min(VALIDATION_BATCH_SIZE,items.length)},()=>worker()));
  for(const result of results)if(result?.status==='rejected')throw result.reason;
  for(const result of results)if(result?.status==='fulfilled')accept(result.value);
}

export class VaultStore {
  readonly root: string;
  private readonly options: Options;
  private constructor(root: string, options: Options) { this.root = path.resolve(root); this.options = options; }

  private static async existing(root: string, options:Options={}): Promise<VaultStore> {
    const store = new VaultStore(root, options), entry = await lstat(store.root);
    if (entry.isSymbolicLink()) throw new StoreError('LINK_NOT_ALLOWED');
    if (!entry.isDirectory()) throw new StoreError('NOT_A_DIRECTORY');
    return store;
  }

  /** Inspection must never initialize or repair an absent/incomplete project. */
  static async inspectExisting(root: string, options:Options={}, purpose:'integrity'|'display'='integrity'): Promise<Snapshot> {
    const store = await VaultStore.existing(root,options);
    return purpose === 'display' ? store.readSnapshot() : store.readCurrentSnapshot(false);
  }

  /** Read-only diagnosis, including a vault whose two heads cannot be opened.
   * It never initializes an absent HEAD, promotes a previous commit or writes. */
  static async inspectRecovery(root:string):Promise<VaultRecoveryHealth>{
    const invalid=(reason:unknown):VaultHeadHealth=>{
      const candidate=(reason as any)?.code;
      return{status:'invalid',code:typeof candidate==='string'&&/^[A-Z0-9_]{1,80}$/.test(candidate)?candidate:'VAULT_READ_FAILED'};
    };
    let store:VaultStore;
    try{store=await VaultStore.existing(root);}catch(error){return{status:'unavailable',current:invalid(error),previous:invalid(error),available:null,message:'项目目录无法安全读取，未创建或修改任何资料。'};}
    const read=async(name:string,recovered:boolean):Promise<{health:VaultHeadHealth;snapshot:Snapshot|null}>=>{
      try{const snapshot=await store.readPointer(name,recovered);return{health:{status:'valid',commitId:snapshot.commit_id,revision:snapshot.revision},snapshot};}
      catch(error){return{health:invalid(error),snapshot:null};}
    };
    const current=await read('HEAD',false),previous=await read('HEAD.previous',true),snapshot=current.snapshot??previous.snapshot;
    const status=current.snapshot?'healthy':previous.snapshot?'recovered':'unavailable';
    return{status,current:current.health,previous:previous.health,available:snapshot?{commitId:snapshot.commit_id,revision:snapshot.revision,entities:Object.keys(snapshot.entities).length,assets:snapshot.commit.assets.length}:null,
      message:status==='healthy'?'当前提交已通过对象与原件完整性校验。':status==='recovered'?'最新提交未通过校验；当前只能读取上一完整提交，较新的内容可能暂不可用。原文件保留，尚未修复原项目。':'当前和上一提交均无法完整读取。原项目保留；请从已有研究包恢复到新项目，不要删除原文件或手动改写 HEAD。'};
  }

  /** Metadata-only access for explicit missing-asset recovery. A caller cannot
   * turn this into a canonical snapshot or bypass normal asset verification. */
  static async assetRecoverySource(root:string):Promise<AssetRecoverySource>{
    const store=await VaultStore.existing(root);
    return {root:store.root,withWriter:work=>store.withWriter(work),readIndex:async()=>{
      const head=await store.readPointerIdentity('HEAD');
      const {commit,entities}=await store.readCommitObjects(head.commitId,head.commitSha256);
      const names=new Map<string,string>();
      for(const entity of Object.values(entities)){
        if(entity.entity_type!=='asset')continue;
        const location=assetEntityLocation(entity);
        if(location&&typeof entity.original_filename==='string'&&entity.original_filename.trim()&&!names.has(location))names.set(location,entity.original_filename.slice(0,255));
      }
      return {commitId:head.commitId,headSha256:head.headSha256,assets:commit.assets.map(asset=>({...asset,fileName:names.get(asset.stored_path)??path.basename(asset.stored_path)}))};
    }};
  }


  /**
   * Discover authenticated historical identities after both normal reads fail.
   * The caller must still verify the entire graph before offering recovery.
   */
  static async historicalRecoveryCandidates(root:string,options:Options={}) {
    const store=await VaultStore.existing(root,options);
    const readable=await store.readCurrentSnapshot(false).catch(()=>null);
    if(readable)return [];
    const pointers=await Promise.all(['HEAD','HEAD.previous'].map(name=>store.readPointerIdentity(name).catch(()=>null)));
    const anchorIds=new Set(pointers.map(pointer=>pointer?.commitId));
    const candidates=new Map<string,{commitId:string;sha256:string;revision:number;entities:number}>();
    for(const anchor of pointers){
      if(!anchor)continue;
      let id=anchor.commitId,sha=anchor.commitSha256,upper=Number.MAX_SAFE_INTEGER;
      for(let depth=0;depth<=32;depth++){
        const commit=await store.readCommitManifest(id,sha).catch(()=>null);
        if(!commit||commit.revision>=upper)break;
        const entities=Object.keys(commit.objects).length;
        if(entities&&!anchorIds.has(id))candidates.set(id+':'+sha,{commitId:id,sha256:sha,revision:commit.revision,entities});
        if(!commit.parent_id||!commit.parent_sha256)break;
        upper=commit.revision;
        id=commit.parent_id;
        sha=commit.parent_sha256;
      }
    }
    return [...candidates.values()].sort((a,b)=>b.revision-a.revision);
  }

  /** An authenticated manifest for independent file export, never a writable snapshot. */
  static async partialRecoveryIndex(root:string,depth=0) {
    if(!Number.isInteger(depth)||depth<0||depth>32)throw new StoreError('RECOVERY_HISTORY_LIMIT');
    const store=await VaultStore.existing(root,{readLimits:{commitBytes:32*1024*1024,objectBytes:32*1024*1024}});
    for(const pointer of ['HEAD','HEAD.previous'] as const){
      const head=await store.readPointerIdentity(pointer).catch(()=>null);
      if(!head)continue;
      let sha256=head.commitSha256,commit=await store.readCommitManifest(head.commitId,sha256).catch(()=>null);
      if(!commit||typeof commit.objects!=='object'||Array.isArray(commit.objects))continue;
      for(let step=0;step<depth;step++){
        if(!commit.parent_id||!commit.parent_sha256)throw new StoreError('RECOVERY_HISTORY_LIMIT');
        const revision=commit.revision;sha256=commit.parent_sha256;
        commit=await store.readCommitManifest(commit.parent_id,sha256);
        if(commit.revision>=revision||typeof commit.objects!=='object'||Array.isArray(commit.objects))throw new StoreError('INVALID_MANIFEST');
      }
      return {pointer,anchorSha256:head.commitSha256,depth,hasParent:depth<32&&!!commit.parent_id&&!!commit.parent_sha256,
        commitId:commit.id,sha256,revision:commit.revision,objects:commit.objects,assets:commit.assets};
    }
    throw new StoreError('RECOVERY_NO_AUTHENTICATED_INDEX');
  }

  /** A writer capability for an existing vault; never mkdir, initialize or repair. */
  static async openExisting(root:string,options:Options={}):Promise<VaultStore>{const store=await VaultStore.existing(root,options);await store.readCurrentSnapshot(false);return store;}

  /** The expected raw commit digest must come from a trusted local export record. */
  static async readFrozenSnapshot(root: string, commitId: string, expectedSha256: string, options:Options={}): Promise<Snapshot> {
    if (!validCommit(commitId) || !isSha256(expectedSha256)) throw new StoreError('INVALID_HEAD');
    return (await VaultStore.existing(root,options)).readCommit(commitId, expectedSha256, false);
  }

  static async open(root: string, options: Options = {}): Promise<VaultStore> {
    const store = new VaultStore(root, options);
    await directory(store.root);
    for (const dir of ['objects', 'commits', 'assets', 'index']) await directory(path.join(store.root, dir));
    try { await readFile(await checkedPath(store.root, 'HEAD')); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      // A missing current pointer is still an existing project when its
      // previous commit verifies in full. Open it through the same read-only
      // recovery path as a corrupt HEAD, without recreating or promoting HEAD.
      const previous = await store.readPointer('HEAD.previous', true).catch(() => null);
      if (previous) return store;
      await store.withWriter(async () => {
        try { await readFile(path.join(store.root, 'HEAD')); return; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
        if ((await readdir(path.join(store.root, 'commits'))).length !== 0) throw new StoreError('NO_VALID_HEAD');
        // Lost manifests must not turn surviving records or originals into a
        // new empty project. Initialization is only for an unused vault.
        try {
          await lstat(await checkedPath(store.root, 'HEAD.previous'));
          throw new StoreError('NO_VALID_HEAD');
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        }
        for (const dir of ['objects', 'assets']) {
          if ((await readdir(path.join(store.root, dir))).length !== 0) throw new StoreError('NO_VALID_HEAD');
        }
        const commit: Commit = { format: 1, id: 'c_' + randomUUID().replace(/-/g, ''), revision: 1, parent_id: null, objects: {}, assets: [], ledger: {} };
        const text = encode(commit);
        await immutable(store.root, `commits/${commit.id}.json`, text);
        await atomic(store.root, 'HEAD', encode({ commit_id: commit.id, sha256: digest(text) }));
      });
    }
    await store.readSnapshot();
    return store;
  }

  async readSnapshot(): Promise<Snapshot> {
    return this.readCurrentSnapshot(!this.options.readLimits && !queues.has(this.root));
  }

  private async readCurrentSnapshot(useMemory:boolean): Promise<Snapshot> {
    try { return await this.readPointer('HEAD', false, useMemory); }
    catch { return this.readPointer('HEAD.previous', true); }
  }

  private async readPointerIdentity(pointer:string) {
    const file=await checkedPath(this.root,pointer),raw=this.options.readLimits?await readBoundedFile(file,4096):await readFile(file);
    const head = JSON.parse(raw.toString('utf8'));
    if (!validCommit(head.commit_id) || !isSha256(head.sha256)) throw new StoreError('INVALID_HEAD');
    return {commitId:head.commit_id as string,commitSha256:head.sha256 as string,headSha256:digest(raw)};
  }

  private async readPointer(pointer:string,recovered:boolean,useMemory=false):Promise<Snapshot>{
    const head=await this.readPointerIdentity(pointer);
    return this.readCommit(head.commitId,head.commitSha256,recovered,useMemory);
  }

  private async readCommitManifest(commitId:string,expectedSha256:string):Promise<Commit> {
    const file=await checkedPath(this.root, `commits/${commitId}.json`),raw=this.options.readLimits?await readBoundedFile(file,this.options.readLimits.commitBytes):await readFile(file);
    if (digest(raw) !== expectedSha256) throw new StoreError('MANIFEST_MISMATCH');
    const commit = JSON.parse(raw.toString('utf8')) as Commit;
    if (commit.format !== 1 || commit.id !== commitId || !Number.isSafeInteger(commit.revision) || commit.revision < 1 || !commit.objects || !Array.isArray(commit.assets) || !commit.ledger) throw new StoreError('INVALID_MANIFEST');
    if (commit.parent_sha256 !== undefined && (!isSha256(commit.parent_sha256) || !validCommit(commit.parent_id))) throw new StoreError('INVALID_MANIFEST');
    return commit;
  }

  private async readObject(id: string, ref: ObjectReference): Promise<Entity> {
    if (!isValidEntityId(id) || !isSha256(ref.sha256) || !Number.isSafeInteger(ref.revision) ||
        ref.revision < 1 || ref.path !== `objects/${id}/r${ref.revision}-${ref.sha256}.json`) {
      throw new StoreError('INVALID_OBJECT_REFERENCE');
    }
    const file = await checkedPath(this.root, ref.path);
    const bytes = this.options.readLimits
      ? await readBoundedFile(file, this.options.readLimits.objectBytes, ref.bytes)
      : await readFile(file);
    if (bytes.length !== ref.bytes || digest(bytes) !== ref.sha256) throw new StoreError('OBJECT_MISMATCH');
    const entity = JSON.parse(bytes.toString('utf8'));
    if (entity.id !== id || entity.revision !== ref.revision) throw new StoreError('ENTITY_MISMATCH');
    return entity;
  }

  /** Prepare a note edit. CommandService independently verifies the entire project under its write lock.
   * Replays may return a saved receipt without a new command, so they require the full snapshot here. */
  async readNoteSaveBase(request: {
    noteId?: string; paperVersionId?: string; idempotencyKey: string; expectedRevision: number;
  }): Promise<Pick<Snapshot, 'revision' | 'entities' | 'commit' | 'recovered'>> {
    // Creating a paper-scoped note also validates the original asset and any converted source.
    if (request.paperVersionId) return this.readSnapshot();
    try {
      const head = await this.readPointerIdentity('HEAD');
      const commit = await this.readCommitManifest(head.commitId, head.commitSha256);
      if (!Object.hasOwn(commit.ledger, request.idempotencyKey)) {
        const entities: Record<string, Entity> = Object.create(null);
        const id = request.noteId;
        if (id && Object.hasOwn(commit.objects, id)) entities[id] = await this.readObject(id, commit.objects[id]);
        const note = id ? entities[id] : undefined;
        const matches = id ? note?.entity_type === 'note' && note.revision === request.expectedRevision : request.expectedRevision === 0;
        if (matches) return {commit, revision: commit.revision, entities, recovered: false};
      }
    } catch {
      // Use normal HEAD / previous-commit recovery for missing, corrupt or unreadable input.
    }
    return this.readSnapshot();
  }

  private async readCommitObjects(commitId:string,expectedSha256:string,manifest?:Commit):Promise<Omit<Snapshot,'recovered'>> {
    const commit=manifest ?? await this.readCommitManifest(commitId,expectedSha256);
    const entities: Record<string, Entity> = Object.create(null);
    await verifyInBatches(Object.entries(commit.objects),
      async ([id, ref]) => ({id, entity: await this.readObject(id, ref)}),
      ({id, entity}) => { entities[id] = entity; });
    assertAssetManifest(Object.values(entities), commit.assets);
    return {commit_id:commit.id,revision:commit.revision,entities,objects:commit.objects,commit};
  }

  private async readVerifiedCommit(commitId:string,expectedSha256:string,manifest?:Commit):Promise<Omit<Snapshot,'recovered'>>{
    const state=await this.readCommitObjects(commitId,expectedSha256,manifest);
    const assets=new AssetStore(this.root);
    await verifyInBatches(state.commit.assets,descriptor=>assets.verify(descriptor));
    return state;
  }

  private async readForDisplay(id:string, sha:string): Promise<Omit<Snapshot,'recovered'>> {
    // Authenticate the named manifest on every request, including a warm hit.
    const commit = await this.readCommitManifest(id, sha);
    const memo = recentReads.get(this.root);
    if (memo && memo.commitSha === sha && performance.now() - memo.checkedAt < MAX_REUSE_MS) {
      if (await checkVersions(memo.files, memo.versions).catch(() => undefined)) {
        let serialized: string | undefined = memo.entitiesJson;
        let owned: Record<string,Entity> | undefined;
        return {
          commit_id:id, revision:commit.revision, commit, objects:commit.objects,
          // Search on an unchanged index needs no entity bodies. Consumers
          // that read or replace them still get an isolated, writable view.
          get entities() {
            if (serialized !== undefined) {owned=Object.assign(Object.create(null),JSON.parse(serialized));serialized=undefined;}
            return owned!;
          },
          set entities(value: Record<string,Entity>) {owned=value;serialized=undefined;},
        };
      }
    }
    recentReads.delete(this.root);
    const files = await snapshotFiles(this.root, commit).catch(() => undefined);
    const before = files && await checkVersions(files).catch(() => undefined);
    const state = await this.readVerifiedCommit(id, sha, commit);
    if (files && before && await checkVersions(files, before).catch(() => undefined)) {
      if (recentReads.size >= 4) recentReads.delete(recentReads.keys().next().value!);
      recentReads.set(this.root, {commitSha:sha, files, versions:before,
        entitiesJson:JSON.stringify(state.entities), checkedAt:performance.now()});
    }
    return state;
  }

  private async readCommit(commitId:string,expectedSha256:string,recovered:boolean,useMemory=false):Promise<Snapshot>{
    const key=JSON.stringify([this.root,commitId,expectedSha256,this.options.readLimits??null,useMemory]);
    let pending=snapshotVerificationsInFlight.get(key);
    if(!pending){
      pending={result:useMemory ? this.readForDisplay(commitId,expectedSha256) : this.readVerifiedCommit(commitId,expectedSha256),readers:0};
      snapshotVerificationsInFlight.set(key,pending);
    }
    pending.readers++;
    try{
      const verified=await pending.result;
      // A sole caller can own the fresh data. Shared callers each receive a
      // copy. Reusable display state retains only serialized entity data.
      const state=pending.readers===1 ? verified : structuredClone(verified);
      if(pending.readers!==1) state.entities=Object.assign(Object.create(null),state.entities);
      const snapshot=Object.assign(state,{recovered});
      verifiedManifests.set(snapshot,expectedSha256);
      return snapshot;
    }finally{
      if(snapshotVerificationsInFlight.get(key)===pending)snapshotVerificationsInFlight.delete(key);
    }
  }

  // Main-process internal capability. CommandService is the only business caller.
  async withWriter<T>(work: () => Promise<T>): Promise<T> {
    const prior = queues.get(this.root) || Promise.resolve();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const queued = prior.then(() => held);
    queues.set(this.root, queued);
    await prior;
    const token = randomUUID();
    let lock = '';
    let acquired = false;
    try {
      lock = await checkedPath(this.root, '.writer.lock');
      let handle;
      try { handle = await open(lock, 'wx'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new StoreError('WRITER_BUSY'); throw error; }
      acquired = true;
      try { await handle.writeFile(encode({ token, pid: process.pid })); await handle.sync(); } finally { await handle.close(); }
      return await work();
    } finally {
      try {
        if (acquired) {
          const owner = JSON.parse(await readFile(lock, 'utf8'));
          if (owner.token === token) await unlink(lock);
        }
      } catch(error) {
        // Never erase a primary failure or report a committed write as failed.
        // An unremoved lock remains protected; no automatic ownership takeover.
        reportCleanupFailure('writer-lock-cleanup',error);
      } finally { release(); if (queues.get(this.root) === queued) queues.delete(this.root); }
    }
  }

  async recoverWriterLock(confirmation: { expected_token: string; owner_confirmed_stopped: boolean }): Promise<void> {
    if (!confirmation.owner_confirmed_stopped) throw new StoreError('STOP_CONFIRMATION_REQUIRED');
    const guardPath = await checkedPath(this.root, '.recovery.lock');
    const guard = await open(guardPath, 'wx');
    try {
      const lockPath = await checkedPath(this.root, '.writer.lock');
      const owner = JSON.parse(await readFile(lockPath, 'utf8'));
      if (!confirmation.expected_token || owner.token !== confirmation.expected_token || !Number.isSafeInteger(owner.pid) || owner.pid < 1) throw new StoreError('LOCK_OWNER_CHANGED');
      let stopped = false;
      try { process.kill(owner.pid, 0); }
      catch (error) { stopped = (error as NodeJS.ErrnoException).code === 'ESRCH'; }
      if (!stopped) throw new StoreError('WRITER_STILL_ACTIVE');
      await unlink(lockPath);
    } finally { await guard.close(); await unlink(guardPath); }
  }

  async commitFromCommand(previous: Snapshot, entities: Entity[], key: string, fingerprint: string, receipt: CommandReceipt): Promise<void> {
    // Authenticate the exact parent before writing objects; never bless a changed parent.
    const parentRaw = await readFile(await checkedPath(this.root, `commits/${previous.commit_id}.json`));
    const head = JSON.parse(await readFile(await checkedPath(this.root, 'HEAD'), 'utf8'));
    const parentSha256 = digest(parentRaw);
    if (head.commit_id !== previous.commit_id || head.sha256 !== parentSha256 ||
        !isDeepStrictEqual(JSON.parse(parentRaw.toString('utf8')), previous.commit)) throw new StoreError('PARENT_COMMIT_MISMATCH');
    const objects = { ...previous.objects };
    const all = { ...previous.entities };
    for (const entity of entities) {
      const text = encode(entity), sha256 = digest(text);
      const reference = { path: `objects/${entity.id}/r${entity.revision}-${sha256}.json`, sha256, bytes: Buffer.byteLength(text), revision: entity.revision };
      await immutable(this.root, reference.path, text);
      objects[entity.id] = reference; all[entity.id] = entity;
      await this.options.onCommitStage?.('object_written');
    }
    const assets: AssetDescriptor[] = [];
    const seenAssets=new Set<string>();
    for (const entity of Object.values(all)) if (entity.entity_type === 'asset') {
      const stored_path=assetEntityLocation(entity);
      if(!stored_path)throw new StoreError('INVALID_ASSET_LOCATION');
      const descriptor = { sha256: entity.sha256, byte_size: entity.byte_size, stored_path };
      const identity=encode([descriptor.sha256,descriptor.stored_path,descriptor.byte_size]);
      if(!seenAssets.has(identity)){seenAssets.add(identity);assets.push(descriptor);}
    }
    // As on snapshot reads: bounded checks, manifest order retained, no cached
    // authentication and no HEAD publication while a started check is pending.
    const assetStore=new AssetStore(this.root);
    await verifyInBatches(assets,descriptor=>assetStore.verify(descriptor));
    const commit: Commit = { format: 1, id: receipt.commit_id!, revision: previous.revision + 1, parent_id: previous.commit_id, parent_sha256: parentSha256, objects, assets, ledger: { ...previous.commit.ledger, [key]: { fingerprint, receipt } } };
    const text = encode(commit);
    await immutable(this.root, `commits/${commit.id}.json`, text);
    await this.options.onCommitStage?.('manifest_written');
    await atomic(this.root, 'HEAD.previous', await readFile(path.join(this.root, 'HEAD'), 'utf8'));
    await this.options.onCommitStage?.('before_head');
    await atomic(this.root, 'HEAD', encode({ commit_id: commit.id, sha256: digest(text) }));
    await this.options.onCommitStage?.('after_head');
  }

  async rebuildIndex(): Promise<{ commit_id: string; items: { id: string; entity_type: string; title: string }[] }> {
    const snapshot = await this.readSnapshot();
    const index = { commit_id: snapshot.commit_id, items: Object.values(snapshot.entities).map(entity => ({ id: entity.id, entity_type: entity.entity_type, title: entity.title || entity.original_filename || '' })).sort((a, b) => a.id.localeCompare(b.id)) };
    await atomic(this.root, 'index/catalog.json', encode(index));
    return index;
  }
}

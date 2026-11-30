import { afterEach, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { VaultStore } from '../src/main/store/VaultStore';
import { LocalSearchService } from '../src/main/search/LocalSearchService';
import { AssetStore } from '../src/main/store/AssetStore';
import { checkVersions, snapshotFiles } from '../src/main/store/snapshot-file-versions';
import { digest, encode } from '../src/main/store/storage-io';

const roots:string[]=[];
afterEach(async()=>{vi.restoreAllMocks();for(const root of roots.splice(0))await rm(root,{recursive:true,force:true});});
async function project(){
  const root=await mkdtemp(path.join(os.tmpdir(),'pb-version-stamps-'));roots.push(root);
  const store=await VaultStore.open(root), old=await store.readSnapshot();
  const bytes=Buffer.from('original attachment bytes'),sha=digest(bytes);
  const asset={sha256:sha,stored_path:'assets/'+sha+'.bin',byte_size:bytes.length};
  const data=encode({id:'source',entity_type:'asset',revision:1,...asset,title:'clean'});
  const ref={path:'objects/source/r1-'+digest(data)+'.json',revision:1,sha256:digest(data),bytes:Buffer.byteLength(data)};
  const object=path.join(root,ref.path),file=path.join(root,asset.stored_path),id='c_'+'9'.repeat(32);
  await mkdir(path.dirname(object));await writeFile(object,data);await writeFile(file,bytes);
  const fixed=new Date('2020-05-01T00:00:00Z');await utimes(object,fixed,fixed);await utimes(file,fixed,fixed);
  const manifest={format:1,id,revision:2,parent_id:old.commit_id,objects:{source:ref},assets:[asset],ledger:{}};
  const raw=encode(manifest),head=path.join(root,'HEAD'),commit=path.join(root,'commits',id+'.json');
  await writeFile(commit,raw);await copyFile(head,head+'.previous');await writeFile(head,encode({commit_id:id,sha256:digest(raw)}));
  return {root,store,old,object,file,data,bytes,id,head,commit,raw,manifest,fixed};
}
it('reuses validated bytes only on supported volumes; each reader owns its state and each writer, recovery inspection and frozen read rechecks bytes',async()=>{
  const f=await project(),supported=!!await snapshotFiles(f.root,f.manifest);
  const verify=vi.spyOn(AssetStore.prototype,'verify');
  const a=await f.store.readSnapshot();expect(verify).toHaveBeenCalledTimes(1);
  a.entities.source.title='changed';delete a.commit.objects.source;
  const warm=await f.store.readSnapshot();expect(warm.entities.source.title).toBe('clean');expect(warm.objects.source).toBeDefined();
  expect(warm.objects).toBe(warm.commit.objects);
  expect(verify).toHaveBeenCalledTimes(supported?1:2);
  verify.mockClear();
  const search = await LocalSearchService.open(f.root);
  await search.status();
  expect(verify).toHaveBeenCalledTimes(supported ? 0 : 1);
  verify.mockClear();
  await f.store.withWriter(()=>f.store.readSnapshot());
  await VaultStore.readFrozenSnapshot(f.root,f.id,digest(f.raw));
  await VaultStore.inspectExisting(f.root);
  await VaultStore.inspectRecovery(f.root);
  expect(verify).toHaveBeenCalledTimes(4);
});
it.each(['file','object'] as const)('detects another process overwriting %s at identical length and mtime, then accepts a repaired copy',async key=>{
  const f=await project(),target=f[key];expect((await f.store.readSnapshot()).recovered).toBe(false);
  expect((await f.store.readSnapshot()).commit_id).toBe(f.id);
  const overwrite="const fs=require('node:fs'),p=process.argv[1];fs.writeFileSync(p,Buffer.alloc(fs.statSync(p).size,120));const t=new Date('2020-05-01T00:00:00Z');fs.utimesSync(p,t,t);";
  execFileSync(process.execPath,['-e',overwrite,target],{windowsHide:true});
  expect(await f.store.readSnapshot()).toMatchObject({recovered:true,commit_id:f.old.commit_id});
  await writeFile(target,key==='file'?f.bytes:f.data);
  expect(await f.store.readSnapshot()).toMatchObject({recovered:false,commit_id:f.id});
});
it('expires even a frequently read observation and rechecks an authenticated manifest on every call',async()=>{
  const f=await project(),verify=vi.spyOn(AssetStore.prototype,'verify');
  let now=200;vi.spyOn(performance,'now').mockImplementation(()=>now);
  await f.store.readSnapshot();now+=35_000;await f.store.readSnapshot();
  verify.mockClear();now+=30_000;await f.store.readSnapshot();expect(verify).toHaveBeenCalledTimes(1);
  const bad=f.raw.replace('"format":1','"format":0');await writeFile(f.commit,bad);
  expect((await f.store.readSnapshot()).recovered).toBe(true);
});
it('refuses a substituted parent junction even if its target contains identical authenticated bytes',async()=>{
  const f=await project();await f.store.readSnapshot();
  const alternate=await mkdtemp(path.join(os.tmpdir(),'pb-stamp-junction-'));roots.push(alternate);
  const parent=path.dirname(f.object);
  await writeFile(path.join(alternate,path.basename(f.object)),await readFile(f.object));
  await rm(parent,{recursive:true});await symlink(alternate,parent,process.platform==='win32'?'junction':'dir');
  expect((await f.store.readSnapshot()).recovered).toBe(true);
});

it('keeps ten thousand small records eligible within a fixed two MiB version budget', async () => {
  const f = await project();
  if (!await snapshotFiles(f.root, f.manifest)) return;
  const objects: Record<string,typeof f.manifest.objects.source> = {};
  for (let i = 0; i < 10000; i++) {
    const id = 'note_' + i;
    objects[id] = {...f.manifest.objects.source, path: 'objects/' + id + '/r1-' + f.manifest.objects.source.sha256 + '.json'};
  }
  const inputs = await snapshotFiles(f.root, {objects, assets: []});
  expect(inputs?.paths.length).toBe(20002);
  const huge = {...objects, extra: {...f.manifest.objects.source, bytes:16*1024*1024, path:'objects/extra/r1-'+f.manifest.objects.source.sha256+'.json'}};
  expect(await snapshotFiles(f.root, {objects:huge, assets:[]})).toBeUndefined();
  const small = await snapshotFiles(f.root, f.manifest);
  const versions = await checkVersions(small!);
  expect(versions).toBeInstanceOf(BigUint64Array);
  expect(versions!.byteLength).toBe(small!.paths.length * 6 * 8);
  expect(await checkVersions(small!,versions)).toBe(versions);
  await writeFile(f.object, f.data + ' ');
  expect(await checkVersions(small!,versions)).toBeUndefined();
});

it('runs a single full project read when saving a note and still detects unrelated damage on save and replay',async()=>{
  const {WorkspaceService}=await import('../src/main/workspace/WorkspaceService');
  const {bodyFromPlainText}=await import('../src/domain/notes/NoteService');
  const {default:schema}=await import('../src/shared/schemas/entities.schema.json');
  const root=await mkdtemp(path.join(os.tmpdir(),'pb-note-single-read-'));roots.push(root);
  const ws=await WorkspaceService.open(root,schema);
  const seed={title:'原笔记',expectedRevision:0,idempotencyKey:'seed_note',body:bodyFromPlainText('旧稿')};
  const saved=await ws.saveNote(seed);expect(saved.status).toBe('saved');
  const second=await ws.saveNote({...seed,title:'另一份笔记',idempotencyKey:'another_note'});expect(second.status).toBe('saved');
  const store=await VaultStore.openExisting(root),snap=await store.readSnapshot();
  const other=path.join(root,snap.objects[second.note!.id].path),bytes=await readFile(other);
  const req={...seed,noteId:saved.note!.id,expectedRevision:1,idempotencyKey:'edit_note',body:bodyFromPlainText('新稿')};
  const reads=vi.spyOn(VaultStore.prototype,'readSnapshot');
  const changed=await ws.saveNote(req);expect(changed.status).toBe('saved');
  expect(reads).toHaveBeenCalledTimes(1);
  expect((await ws.saveNote(req)).note).toEqual(changed.note);
  const latest=await readFile(path.join(root,'HEAD'));await writeFile(other,Buffer.alloc(bytes.length,120));
  for(const input of [req,{...req,idempotencyKey:'next_note',expectedRevision:2}]){
    const refused=await ws.saveNote(input);expect(refused.status).toBe('error');
    expect(await readFile(path.join(root,'HEAD'))).toEqual(latest);
  }
  await writeFile(other,bytes);expect((await ws.saveNote(req)).note).toEqual(changed.note);
});

it('warm unscoped queries use authenticated derived data without decoding every entity and detect a reissued commit ID',async()=>{
  const f=await project();
  if (!await snapshotFiles(f.root,f.manifest)) return;
  const search=await LocalSearchService.open(f.root);
  expect((await search.rebuild()).status).toBe('ready');
  const original=JSON.parse;let decodes=0;
  const parse=vi.spyOn(JSON,'parse').mockImplementation((text,reviver)=>{
    if(typeof text==='string' && text.startsWith('{"source":{')) decodes++;
    return original(text,reviver);
  });
  try{
    expect((await search.search({query:'clean',scope:'notes'})).status).toBe('ready');
    expect(decodes).toBe(0);
    const warm=await f.store.readSnapshot();
    expect(warm.entities.source.title).toBe('clean');
    expect(decodes).toBeGreaterThan(0);
    warm.entities.source.title='private edit';
    expect((await f.store.readSnapshot()).entities.source.title).toBe('clean');
    const altered=JSON.parse(f.data);altered.title='other';
    const raw=encode(altered),sha=digest(raw),ref={...f.manifest.objects.source,sha256:sha,bytes:Buffer.byteLength(raw),path:'objects/source/r1-'+sha+'.json'};
    await writeFile(path.join(f.root,ref.path),raw);
    const manifest=encode({...f.manifest,objects:{source:ref}});
    await writeFile(f.commit,manifest);await writeFile(f.head,encode({commit_id:f.id,sha256:digest(manifest)}));
    const changed=await search.search({query:'clean',scope:'notes'});
    expect(changed).toMatchObject({status:'ready',rebuilt:true});
  }finally{parse.mockRestore();}
});

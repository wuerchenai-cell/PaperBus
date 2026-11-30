import {afterEach,expect,it,vi} from 'vitest';
import {mkdtemp,mkdir,writeFile,readFile,stat,utimes,copyFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
const io=vi.hoisted(()=>({enabled:false,reads:0,fail:false}));
vi.mock('node:fs/promises',async original=>{
 const actual=await original<typeof import('node:fs/promises')>();
 return {...actual,readFile:async(file:any,...args:any[])=>{
  if(!io.enabled||!String(file).split(/[\\/]/).includes('objects'))return (actual.readFile as any)(file,...args);
  io.reads++;await new Promise(resolve=>setTimeout(resolve,5));
  if(io.fail)throw Object.assign(Error('owned failure'),{code:'EIO'});
  return (actual.readFile as any)(file,...args);
 }};
});
import {VaultStore,type ObjectReference} from '../src/main/store/VaultStore';
import {digest,encode} from '../src/main/store/storage-io';
afterEach(()=>{io.enabled=false;io.reads=0;io.fail=false;});

async function fixture(){
 const root=await mkdtemp(path.join(os.tmpdir(),'pb-snapshot-flight-')),store=await VaultStore.open(root),previous=await store.readSnapshot();
 const objects:Record<string,ObjectReference>={},entities:Record<string,any>={};
 for(let i=0;i<12;i++){
  const id='note_flight_'+i,entity={id,entity_type:'note',revision:1,title:'fixture '+i,nested:{value:i}},data=encode(entity),sha256=digest(data),file=`objects/${id}/r1-${sha256}.json`;
  await mkdir(path.join(root,'objects',id));await writeFile(path.join(root,file),data);
  entities[id]=entity;objects[id]={path:file,sha256,bytes:Buffer.byteLength(data),revision:1};
 }
 const id='c_'+'4'.repeat(32),manifest=encode({format:1,id,revision:2,parent_id:previous.commit_id,objects,assets:[],ledger:{}}),sha=digest(manifest);
 await copyFile(path.join(root,'HEAD'),path.join(root,'HEAD.previous'));await writeFile(path.join(root,'commits',id+'.json'),manifest);await writeFile(path.join(root,'HEAD'),encode({commit_id:id,sha256:sha}));
 return{root,store,previous,id,sha,entities,objects};
}

it('twelve concurrent real snapshot requests validate each object once and each caller receives an independent result',async()=>{
 const f=await fixture(),another=await VaultStore.openExisting(f.root);io.enabled=true;
 const snapshots=await Promise.all(Array.from({length:12},(_,i)=>(i%2?f.store:another).readSnapshot()));
 expect(io.reads).toBe(12);
 expect(snapshots.every(s=>s.commit_id===f.id&&!s.recovered)).toBe(true);
 expect(snapshots[0].entities).toEqual(f.entities);
 snapshots[0].entities.note_flight_0.nested.value=999;
 snapshots[0].commit.objects.note_flight_0.bytes=1;
 expect(snapshots[1].entities.note_flight_0.nested.value).toBe(0);
 expect(snapshots[1].commit.objects.note_flight_0.bytes).toBe(f.objects.note_flight_0.bytes);
 expect(Object.getPrototypeOf(snapshots[0].entities)).toBeNull();
 await VaultStore.readFrozenSnapshot(f.root,f.id,f.sha);expect(io.reads).toBe(24);
 console.info('PB_SNAPSHOT_FLIGHT:'+JSON.stringify({simultaneous_readers:12,objects:12,actual_object_reads:12,frozen_request_rechecks:true,caller_results_independent:true}));
});

it('failure is limited to the current flight, then repaired contents and same-mtime corruption are checked again',async()=>{
 const f=await fixture();io.enabled=true;io.fail=true;
 const failed=await Promise.all(Array.from({length:8},()=>f.store.readSnapshot()));
 expect(failed.every(s=>s.recovered&&s.commit_id===f.previous.commit_id)).toBe(true);expect(io.reads).toBe(4);
 io.fail=false;expect((await f.store.readSnapshot()).commit_id).toBe(f.id);
 const file=path.join(f.root,f.objects.note_flight_11.path),before=await stat(file),bytes=await readFile(file);
 await writeFile(file,Buffer.alloc(bytes.length,88));await utimes(file,before.atime,before.mtime);
 expect((await f.store.readSnapshot()).recovered).toBe(true);
 await writeFile(file,bytes);expect((await f.store.readSnapshot()).commit_id).toBe(f.id);
});

it('different read limits, expected hashes and roots never inherit a concurrent successful result',async()=>{
 const a=await fixture(),b=await fixture();io.enabled=true;
 const pending=VaultStore.readFrozenSnapshot(a.root,a.id,a.sha);
 const limited=VaultStore.readFrozenSnapshot(a.root,a.id,a.sha,{readLimits:{commitBytes:65536,objectBytes:10}});
 const wrong=VaultStore.readFrozenSnapshot(a.root,a.id,'f'.repeat(64));
 const results=await Promise.allSettled([pending,limited,wrong,b.store.readSnapshot()]);
 expect(results[0].status).toBe('fulfilled');expect(results[1]).toMatchObject({status:'rejected',reason:{code:'FILE_READ_LIMIT'}});expect(results[2]).toMatchObject({status:'rejected',reason:{code:'MANIFEST_MISMATCH'}});expect(results[3].status).toBe('fulfilled');expect(io.reads).toBe(24);
});

it('new HEAD and fallback flags stay separate while an older complete validation is in flight',async()=>{
 const f=await fixture();io.enabled=true;
 const old=f.store.readSnapshot();await vi.waitFor(()=>expect(io.reads).toBeGreaterThan(0),{interval:1});
 await copyFile(path.join(f.root,'HEAD'),path.join(f.root,'HEAD.previous'));
 const id='c_'+'5'.repeat(32),raw=encode({format:1,id,revision:3,parent_id:f.id,objects:f.objects,assets:[],ledger:{}});
 await writeFile(path.join(f.root,'commits',id+'.json'),raw);await writeFile(path.join(f.root,'HEAD'),encode({commit_id:id,sha256:digest(raw)}));
 const fresh=await f.store.readSnapshot();expect(fresh.commit_id).toBe(id);expect((await old).commit_id).toBe(f.id);
 await writeFile(path.join(f.root,'HEAD'),'broken head');
 const [fallback,frozen]=await Promise.all([f.store.readSnapshot(),VaultStore.readFrozenSnapshot(f.root,f.id,f.sha)]);
 expect(fallback).toMatchObject({commit_id:f.id,recovered:true});expect(frozen).toMatchObject({commit_id:f.id,recovered:false});
});

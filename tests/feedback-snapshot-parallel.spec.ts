import {afterEach,expect,it,vi} from 'vitest';
import {mkdtemp,mkdir,readFile,writeFile,copyFile,stat,utimes} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';
import os from 'node:os';
import path from 'node:path';

const io=vi.hoisted(()=>({on:false,active:0,max:0,reads:0,fail:'',slow:false,slowActive:false,early:0}));
vi.mock('node:fs/promises',async original=>{
 const real=await original<typeof import('node:fs/promises')>();
 return {...real,readFile:async(file:any,...args:any[])=>{
  if(!io.on||!String(file).split(/[\\/]/).includes('objects'))return (real.readFile as any)(file,...args);
  io.reads++;io.active++;io.max=Math.max(io.max,io.active);
  try{if(io.fail&&String(file).includes(io.fail))throw Object.assign(Error('owned simulated read failure'),{code:'EIO'});if(io.slow&&String(file).includes('note_io_0')){io.slowActive=true;try{await new Promise(resolve=>setTimeout(resolve,100));}finally{io.slowActive=false;}}else{if(io.slowActive)io.early++;await new Promise(resolve=>setTimeout(resolve,4));}return await (real.readFile as any)(file,...args);}
  finally{io.active--;}
 }};
});
import {VaultStore,type ObjectReference,type Entity} from '../src/main/store/VaultStore';
import {AssetStore,type AssetDescriptor} from '../src/main/store/AssetStore';
import {digest,encode} from '../src/main/store/storage-io';

async function fixture(notes:number,assetCount:number,assetBytes=1024){
 const root=await mkdtemp(path.join(os.tmpdir(),'pb-snapshot-io-')),store=await VaultStore.open(root),before=await store.readSnapshot();
 const objects:Record<string,ObjectReference>={},assets:AssetDescriptor[]=[],expected:Record<string,Entity>={};
 const note=(i:number)=>({id:'note_io_'+i,revision:1,entity_type:'note',title:'测量对象 '+i,body:{root:{children:[{text:'每个对象必须读取并验证 '+i} ]}}});
 const entities=Array.from({length:notes},(_,i)=>note(i))as Entity[];
 for(let i=0;i<assetCount;i++){
  const bytes=Buffer.alloc(assetBytes,i+1),sha256=digest(bytes),asset={sha256,byte_size:bytes.length,stored_path:`assets/${sha256}.bin`};
  await writeFile(path.join(root,asset.stored_path),bytes);assets.push(asset);entities.push({id:'asset_io_'+i,revision:1,entity_type:'asset',...asset});
 }
 for(const e of entities){
  const raw=encode(e),sha256=digest(raw),relative=`objects/${e.id}/r1-${sha256}.json`;
  await mkdir(path.join(root,'objects',e.id));await writeFile(path.join(root,relative),raw);
  objects[e.id]={path:relative,sha256,bytes:Buffer.byteLength(raw),revision:1};expected[e.id]=e;
 }
 const id='c_'+'3'.repeat(32),manifest=encode({format:1,id,revision:2,parent_id:before.commit_id,objects,assets,ledger:{}}),sha256=digest(manifest);
 const head=path.join(root,'HEAD');await copyFile(head,path.join(root,'HEAD.previous'));await writeFile(path.join(root,'commits',id+'.json'),manifest);await writeFile(head,encode({commit_id:id,sha256}));
 return{root,store,id,sha256,objects,assets,expected,before};
}
afterEach(()=>{io.on=false;io.active=0;io.max=0;io.reads=0;io.fail='';io.slow=false;io.slowActive=false;io.early=0;vi.restoreAllMocks();});

it('完整快照的对象和资产分别并行、并发不超过4，全部通过才给当前快照',async()=>{
 const f=await fixture(18,9);let active=0,maximum=0,started=0;
 const original=AssetStore.prototype.verify;vi.spyOn(AssetStore.prototype,'verify').mockImplementation(async function(this:AssetStore,asset){started++;active++;maximum=Math.max(maximum,active);try{await pause(4);await original.call(this,asset);}finally{active--;}});
 io.on=true;const result=await f.store.readSnapshot();expect(result.recovered).toBe(false);expect(result.entities).toEqual(f.expected);expect(io.reads).toBe(27);expect(started).toBe(9);expect(io.max).toBeGreaterThan(1);expect(io.max).toBeLessThanOrEqual(4);expect(maximum).toBeGreaterThan(1);expect(maximum).toBeLessThanOrEqual(4);expect(active).toBe(0);
});
it('尾部对象或资产同大小同mtime损坏依然回退完整上一提交，修复后读取最新',async()=>{
 const f=await fixture(9,5),object=path.join(f.root,f.objects.note_io_8.path),asset=path.join(f.root,f.assets.at(-1)!.stored_path);
 for(const file of [object,asset]){const data=await readFile(file),time=await stat(file);await writeFile(file,Buffer.alloc(data.length,89));await utimes(file,time.atime,time.mtime);const bad=await f.store.readSnapshot();expect(bad.recovered).toBe(true);expect(bad.commit_id).toBe(f.before.commit_id);expect(Object.keys(bad.entities)).toHaveLength(0);await writeFile(file,data);const restored=await f.store.readSnapshot();expect(restored.commit_id).toBe(f.id);expect(restored.entities).toEqual(f.expected);}
});
it('首批对象失败时等待该批清理，不启动下一批；恢复只返回上一完整提交',async()=>{
 const f=await fixture(13,2);io.on=true;io.fail=path.sep+'note_io_0'+path.sep;
 const recovered=await f.store.readSnapshot();expect(recovered.recovered).toBe(true);expect(recovered.commit_id).toBe(f.before.commit_id);expect(recovered.entities).toEqual(f.before.entities);expect(io.active).toBe(0);expect(io.reads).toBe(4);
});
it('冻结快照保留原字节限制和身份检查，不把读错的数据当完整恢复',async()=>{
 const f=await fixture(7,3);await expect(VaultStore.readFrozenSnapshot(f.root,f.id,f.sha256,{readLimits:{commitBytes:65536,objectBytes:25}})).rejects.toMatchObject({code:'FILE_READ_LIMIT'});
 const snapshot=await VaultStore.readFrozenSnapshot(f.root,f.id,f.sha256,{readLimits:{commitBytes:65536,objectBytes:65536}});expect(snapshot.entities).toEqual(f.expected);await expect(VaultStore.readFrozenSnapshot(f.root,f.id,'e'.repeat(64))).rejects.toMatchObject({code:'MANIFEST_MISMATCH'});
});
it('hands the fresh snapshot to a sole reader without cloning, but isolates concurrent and later readers',async()=>{
 const f=await fixture(8,2);
 const clone=vi.spyOn(globalThis,'structuredClone');
 const single=await f.store.readSnapshot();
 expect(clone).not.toHaveBeenCalled();
 expect(Object.getPrototypeOf(single.entities)).toBe(null);
 expect(single.objects).toBe(single.commit.objects);
 single.entities.note_io_0.title='local change';
 io.on=true;const [left,right]=await Promise.all([VaultStore.readFrozenSnapshot(f.root,f.id,f.sha256),VaultStore.readFrozenSnapshot(f.root,f.id,f.sha256)]);
 expect(io.reads).toBe(10);
 expect(left.entities.note_io_0.title).toBe(f.expected.note_io_0.title);
 left.entities.note_io_0.title='another local change';
 delete left.objects.note_io_0;
 expect(right.entities.note_io_0.title).toBe(f.expected.note_io_0.title);
 expect(right.commit.objects.note_io_0).toBeDefined();
});
it.skipIf(!['before','after'].includes(process.env.PAPERBUS_SNAPSHOT_BENCH??''))('测量同一份真实对象/资产快照，记录完整读取+SHA+验证耗时',async()=>{
 const phase=process.env.PAPERBUS_SNAPSHOT_BENCH,f=await fixture(480,8,2*1024*1024),samples=[]as number[];
 await f.store.readSnapshot();
 for(let i=0;i<8;i++){const start=performance.now(),snapshot=await f.store.readSnapshot();samples.push(performance.now()-start);expect(snapshot.recovered).toBe(false);expect(Object.keys(snapshot.entities)).toHaveLength(488);expect(snapshot.commit_id).toBe(f.id);expect(snapshot.entities.note_io_479).toEqual(f.expected.note_io_479);}
 const ordered=[...samples].sort((a,b)=>a-b),result={phase,scope:'full real local file read and integrity checks; OS cache warmed, no Electron',objects:488,object_layout_sha256:digest(encode(f.objects)),assets:8,asset_manifest_sha256:digest(encode(f.assets)),asset_bytes:16*1024*1024,samples_ms:samples,median_ms:(ordered[3]+ordered[4])/2,p95_ms:ordered[7]};
 const resultsDir=process.env.PAPERBUS_BENCH_RESULT_DIR ?? await mkdtemp(path.join(os.tmpdir(),'paperbus-snapshot-bench-'));
 await writeFile(path.join(resultsDir,'snapshot-'+phase+'.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result));
});

it('较慢对象读取时继续利用空闲位置，仍最多四路且返回完整核验结果',async()=>{
 const f=await fixture(18,0);io.on=true;io.slow=true;const result=await f.store.readSnapshot();
 expect(io.early).toBeGreaterThan(3);expect(io.max).toBeLessThanOrEqual(4);expect(io.active).toBe(0);expect(result.recovered).toBe(false);expect(result.entities).toEqual(f.expected);
});

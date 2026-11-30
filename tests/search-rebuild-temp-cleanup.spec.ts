import {ResearchGoalService} from '../src/main/research/ResearchGoalService';
import {afterEach,expect,it,vi} from 'vitest';
import {mkdtemp,readFile,readdir,writeFile} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
const control=vi.hoisted(()=>({root:'',limited:false,failClose:false,failCleanup:false,limitedFiles:[] as string[],fullErrors:0}));
vi.mock('node:fs',async importOriginal=>{const actual=await importOriginal<typeof import('node:fs')>();return{...actual,rmSync:(file:Parameters<typeof actual.rmSync>[0],options:Parameters<typeof actual.rmSync>[1])=>{if(control.failCleanup&&String(file).startsWith(control.root)&&path.basename(String(file)).startsWith('search.sqlite.tmp-'))throw Object.assign(Error('PRIVATE CLEANUP FAILURE'),{code:'TEST_CLEANUP_FAILED'});return actual.rmSync(file,options);}};});
vi.mock('node:sqlite',async importOriginal=>{
 const actual=await importOriginal<typeof import('node:sqlite')>();return{...actual,DatabaseSync:new Proxy(actual.DatabaseSync,{construct(Target,args){
  const db=Reflect.construct(Target,args) as InstanceType<typeof actual.DatabaseSync>,file=String(args[0]);
  const owned=Boolean(control.root)&&file.startsWith(path.toNamespacedPath(control.root))&&path.basename(file).startsWith('search.sqlite.tmp-');
  if(owned&&control.failClose){const close=db.close.bind(db);Object.defineProperty(db,'close',{value:()=>{close();throw Object.assign(Error('PRIVATE CLOSE FAILURE'),{code:'TEST_CLOSE_FAILED'});}});}
  if(control.limited&&owned){
   control.limitedFiles.push(file);db.exec('PRAGMA max_page_count=3');const exec=db.exec.bind(db);Object.defineProperty(db,'exec',{value:(sql:string)=>{try{return exec(sql);}catch(error){if((error as {errcode?:number}).errcode===13)control.fullErrors++;throw error;}}});
  }return db;
 }})};
});
import schema from '../src/shared/schemas/entities.schema.json';import {bodyFromPlainText} from '../src/domain/notes/NoteService';
import {WorkspaceService} from '../src/main/workspace/WorkspaceService';import {LocalSearchService} from '../src/main/search/LocalSearchService';
afterEach(()=>{control.limited=false;control.failClose=false;control.failCleanup=false;control.root='';control.limitedFiles=[];control.fullErrors=0;});
async function fixture(){const root=await mkdtemp(path.join(os.tmpdir(),'pb-index-build-cleanup-')),ws=await WorkspaceService.open(root,schema);const note=await ws.saveNote({title:'needle source',body:bodyFromPlainText('first needle'),expectedRevision:0,idempotencyKey:'note_'+Math.random().toString(36).slice(2)});expect(note.status).toBe('saved');const service=await LocalSearchService.open(root);return{root,ws,service,note};}
async function tempFiles(root:string){return(await readdir(path.join(root,'index'))).filter(name=>name.startsWith('search.sqlite.tmp-'));}
it('a real SQLITE_FULL during the first isolated build leaves no incomplete temporary database and never changes canonical HEAD',async()=>{
 const f=await fixture(),head=await readFile(path.join(f.root,'HEAD'));Object.assign(control,{root:f.root,limited:true});const failed=await f.service.rebuild();expect(failed.status).toBe('error');expect(control.fullErrors).toBeGreaterThan(0);expect(control.limitedFiles).toHaveLength(1);expect(await tempFiles(f.root)).toEqual([]);expect(await readFile(path.join(f.root,'HEAD'))).toEqual(head);control.limited=false;expect((await f.service.rebuild()).status).toBe('ready');expect((await f.service.search({query:'needle'})).status).toBe('ready');expect(await readFile(path.join(f.root,'HEAD'))).toEqual(head);
});
it('the actual SQLITE_FULL remains the returned failure when closing the failed builder also throws',async()=>{
 const f=await fixture(),head=await readFile(path.join(f.root,'HEAD'));Object.assign(control,{root:f.root,limited:true,failClose:true});const result=await f.service.rebuild();expect(control.fullErrors).toBe(1);expect(result.status).toBe('error');if(result.status==='error'){expect(result.code).toBe('ERR_SQLITE_ERROR');expect(result.message).not.toMatch(/PRIVATE|CLOSE|CLEANUP/);}expect(await tempFiles(f.root)).toEqual([]);expect(await readFile(path.join(f.root,'HEAD'))).toEqual(head);
});
it('failed best-effort cleanup never substitutes its error or removes the previous complete index',async()=>{
 const f=await fixture();expect((await f.service.rebuild()).status).toBe('ready');const file=path.join(f.root,'index/search.sqlite'),old=await readFile(file),head=await readFile(path.join(f.root,'HEAD'));Object.assign(control,{root:f.root,limited:true,failCleanup:true});const result=await f.service.rebuild();expect(control.fullErrors).toBe(1);expect(result.status).toBe('error');if(result.status==='error')expect(result.code).toBe('ERR_SQLITE_ERROR');expect(await readFile(file)).toEqual(old);expect(await readFile(path.join(f.root,'HEAD'))).toEqual(head);expect((await tempFiles(f.root)).length).toBeGreaterThan(0);control.limited=false;control.failCleanup=false;expect((await f.service.search({query:'needle'})).status).toBe('ready');
});
it('an uncertain builder close cannot publish a replacement index and a later explicit rebuild succeeds',async()=>{
 const f=await fixture();expect((await f.service.rebuild()).status).toBe('ready');const file=path.join(f.root,'index/search.sqlite'),old=await readFile(file),head=await readFile(path.join(f.root,'HEAD'));Object.assign(control,{root:f.root,failClose:true});const result=await f.service.rebuild();expect(result.status).toBe('error');if(result.status==='error')expect(result.code).toBe('TEST_CLOSE_FAILED');expect(await readFile(file)).toEqual(old);expect(await tempFiles(f.root)).toEqual([]);control.failClose=false;expect((await f.service.rebuild()).status).toBe('ready');expect(await readFile(path.join(f.root,'HEAD'))).toEqual(head);
});
it('cleanup touches only the current attempt and retains a preexisting foreign temporary file and backup',async()=>{
 const f=await fixture();expect((await f.service.rebuild()).status).toBe('ready');const foreign=path.join(f.root,'index/search.sqlite.tmp-not-this-attempt'),backup=path.join(f.root,'index/search.sqlite.bak-preserved');await writeFile(foreign,'FOREIGN TEMP');await writeFile(backup,'PRESERVED BACKUP');Object.assign(control,{root:f.root,limited:true});expect((await f.service.rebuild()).status).toBe('error');expect(await tempFiles(f.root)).toEqual([path.basename(foreign)]);expect(await readFile(foreign,'utf8')).toBe('FOREIGN TEMP');expect(await readFile(backup,'utf8')).toBe('PRESERVED BACKUP');
});
it('repeated real SQLite allocation failures retain the last complete stale index without growing build fragments, then explicit recovery succeeds',async()=>{
 const f=await fixture();expect((await f.service.rebuild()).status).toBe('ready');const file=path.join(f.root,'index/search.sqlite'),old=await readFile(file);if(f.note.status!=='saved')throw Error('fixture note');
    // A changed dossier requires a whole-index replacement. Ordinary note edits
    // now exercise the in-place transaction in search-service.spec.ts.
    const goals = await ResearchGoalService.open(f.root,schema);
    const dossier = await goals.saveDossier({expectedRevision:0,requestId:'rebuild_dossier',fields:{title:'Index test dossier',description:'Source changed'}});
    expect('record' in dossier).toBe(true);
expect((await f.ws.saveNote({noteId:f.note.note!.id,title:'needle source',body:bodyFromPlainText('second changed needle'),expectedRevision:f.note.note!.revision,idempotencyKey:'edit_'+Math.random().toString(36).slice(2)})).status).toBe('saved');const head=await readFile(path.join(f.root,'HEAD'));Object.assign(control,{root:f.root,limited:true});for(let i=0;i<3;i++){const result=await f.service.search({query:'needle',scope:'notes'});expect(result.status).toBe('ready');if(result.status==='ready'){expect(result.index.state).toBe('stale');expect(result.hits.some(hit=>hit.snippet.includes('first needle'))).toBe(true);expect(result.hits.some(hit=>hit.snippet.includes('second changed'))).toBe(false);}expect(await tempFiles(f.root)).toEqual([]);expect(await readFile(file)).toEqual(old);expect(await readFile(path.join(f.root,'HEAD'))).toEqual(head);}expect(control.fullErrors).toBe(3);control.limited=false;expect((await f.service.rebuild()).status).toBe('ready');const fresh=await f.service.search({query:'second changed',scope:'notes'});expect(fresh.status).toBe('ready');if(fresh.status==='ready'){expect(fresh.index.state).toBe('fresh');expect(fresh.hits.length).toBeGreaterThan(0);}expect(await readFile(path.join(f.root,'HEAD'))).toEqual(head);
});

import {afterAll,beforeAll,expect,it} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import schema from '../src/shared/schemas/entities.schema.json';
import {WorkspaceService} from '../src/main/workspace/WorkspaceService';
import {LocalSearchService} from '../src/main/search/LocalSearchService';
import {bodyFromPlainText} from '../src/domain/notes/NoteService';

let root:string, workspace:WorkspaceService, note:{note:{id:string}};
beforeAll(async()=>{
  root=await mkdtemp(path.join(os.tmpdir(),'paperbus-note-search-'));
  workspace=await WorkspaceService.open(root,schema);
  const result=await workspace.saveNote({title:'示例',body:bodyFromPlainText('开始'),expectedRevision:0,idempotencyKey:'fixture'});
  if(result.status!=='saved'||!result.note)throw Error('fixture could not be created');
  note={note:result.note};
});
afterAll(async()=>{if(root)await rm(root,{recursive:true,force:true,maxRetries:3});});

it('updates only changed notes through edit, undo, recycling, restore and restart', async () => {
  const { ResourceLifecycleService } = await import('../src/main/resources/ResourceLifecycleService');
  const fresh = await LocalSearchService.open(root);
  expect((await fresh.rebuild()).status).toBe('ready');
  const { vi } = await import('vitest');
  const full = vi.spyOn(fresh as any,'pageMetrics');
  const save = (text:string,revision:number,key:string) => workspace.saveNote({
    noteId:note.note.id,title:'编辑测试',body:bodyFromPlainText(text),expectedRevision:revision,idempotencyKey:key
  });
  const lookup = (word:string,total:number) => expect(fresh.search({query:word,scope:'notes'})).resolves.toMatchObject({status:'ready',total,index:{state:'fresh'}});
  let rev = (await workspace.snapshot()).notes.find(n=>n.id===note.note.id)!.revision;
  try {
    expect((await save('编辑流水甲',rev++,'delta_a')).status).toBe('saved');
    await lookup('编辑流水甲',1);
    expect((await save('编辑流水乙',rev++,'delta_b')).status).toBe('saved');
    await lookup('编辑流水乙',1); await lookup('编辑流水甲',0);
    expect((await save('编辑流水甲',rev++,'delta_undo')).status).toBe('saved');
    await lookup('编辑流水甲',1); await lookup('编辑流水乙',0);
    const life=new ResourceLifecycleService(root,schema);
    for(const phase of ['deleted','active'] as const){
      const preview=await life.preview({resourceId:note.note.id,targetLifecycle:phase});
      if(preview.status!=='preview')throw Error(JSON.stringify(preview));
      expect((await life.apply({...preview.proposal,confirmed:true})).status).toBe('applied');
      await lookup('编辑流水甲',phase==='active'?1:0);
    }
    expect(full).not.toHaveBeenCalled();
    const reopened=await LocalSearchService.open(root);
    expect(await reopened.search({query:'编辑流水甲'})).toMatchObject({status:'ready',rebuilt:false,total:1});
  } finally {full.mockRestore();}
});

it('preserves the last complete note projection when an incremental write fails', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const svc = await LocalSearchService.open(root);
  expect((await svc.rebuild()).status).toBe('ready');
  const saved = await workspace.saveNote({title:'事务测试',body:bodyFromPlainText('事务新增词'),expectedRevision:0,idempotencyKey:'delta_rollback'});
  expect(saved.status).toBe('saved');
  const file = path.join(root,'index','search.sqlite');
  const db = new DatabaseSync(file);
  const fingerprint = () => db.prepare("SELECT v FROM meta WHERE k='source_fingerprint'").get()?.v;
  const before = fingerprint();
  db.exec("CREATE TRIGGER fail_note_insert BEFORE INSERT ON docs WHEN NEW.title='事务测试' BEGIN SELECT RAISE(ABORT,'injected'); END");
  try {
    expect(await svc.search({query:'事务新增词'})).toMatchObject({status:'ready',index:{state:'stale'},total:0});
    expect(fingerprint()).toBe(before);
    expect(db.prepare("SELECT count(*) AS n FROM docs WHERE title='事务测试'").get()?.n).toBe(0);
  } finally {db.exec('DROP TRIGGER fail_note_insert');db.close();}
  expect(await svc.search({query:'事务新增词'})).toMatchObject({status:'ready',index:{state:'fresh'},total:1});
});

import {it,expect,vi} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {WorkspaceService} from '../src/main/workspace/WorkspaceService';
import {VaultStore} from '../src/main/store/VaultStore';
import {LocalSearchService} from '../src/main/search/LocalSearchService';
import {bodyFromPlainText} from '../src/domain/notes/NoteService';
import schema from '../src/shared/schemas/entities.schema.json';
it('only constructs requested-page snippets while retaining complete totals and stable ordering',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'pb-search-page-')),ws=await WorkspaceService.open(root,schema);
 const saved=await ws.saveNote({title:'plain heading',body:bodyFromPlainText('共同 needle 内容'),expectedRevision:0,idempotencyKey:'seed'});expect(saved.note).toBeTruthy();
 const vault=await VaultStore.openExisting(root),before=await vault.readSnapshot();
 // Explicit synthetic bulk fixture through the production immutable store.
 const notes=Array.from({length:120},(_,i)=>({...saved.note,id:'note_page_'+String(i).padStart(4,'0'),revision:1}));
 await vault.withWriter(()=>vault.commitFromCommand(before,notes,'page_fixture','a'.repeat(64),{status:'applied',commit_id:'c_'+'b'.repeat(32)} as any));
 const service=await LocalSearchService.open(root),snippet=vi.spyOn(service as any,'snippet');
 const probe=new DatabaseSync(':memory:');
 const iterate=vi.spyOn(Object.getPrototypeOf(probe.prepare('SELECT 1')),'iterate');
 probe.close();
 const first=await service.search({query:'needle',scope:'notes',limit:7,offset:0});
 expect(first.status).toBe('ready');if(first.status!=='ready')throw Error(JSON.stringify(first));
 expect(first.total).toBe(121);expect(first.hits).toHaveLength(7);expect(first.hasMore).toBe(true);expect(snippet).toHaveBeenCalledTimes(7);
 snippet.mockClear();const next=await service.search({query:'needle',scope:'notes',limit:7,offset:119});
 expect(next.status).toBe('ready');if(next.status!=='ready')throw Error(JSON.stringify(next));
 expect(next.total).toBe(121);expect(next.hits).toHaveLength(2);expect(next.hasMore).toBe(false);expect(snippet).toHaveBeenCalledTimes(2);
 expect(next.hits.every(hit=>!first.hits.some(other=>other.id===hit.id))).toBe(true);
 snippet.mockClear();const outside=await service.search({query:'needle',scope:'notes',limit:7,offset:200});
 expect(outside).toMatchObject({status:'ready',total:121,hits:[],hasMore:false});expect(snippet).not.toHaveBeenCalled();
 expect(await service.search({query:'共同',scope:'titles'})).toMatchObject({status:'ready',total:0,hits:[]});
 snippet.mockClear();expect(await service.search({query:'共同',scope:'notes',limit:3})).toMatchObject({status:'ready',total:121,hits:expect.any(Array)});expect(snippet).toHaveBeenCalledTimes(3);
 snippet.mockClear();expect(await service.search({query:'needle',scope:'notes',goalId:'goal_unrelated',limit:3})).toMatchObject({status:'ready',total:0,hits:[],hasMore:false});expect(snippet).not.toHaveBeenCalled();
 expect(iterate).not.toHaveBeenCalled();iterate.mockRestore();
 snippet.mockRestore();
});

it('shows the source spelling and the entire matching term for a normalized query',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'pb-search-spelling-'));
  const ws=await WorkspaceService.open(root,schema),service=await LocalSearchService.open(root);
  const source='DOA ＡＢＣ: A and a represent different matrices.';
  const longTerm='Q'.repeat(190);
  const body=bodyFromPlainText('资料　 e\u0301   '+source+' '+longTerm+' end');
  expect((await ws.saveNote({title:'原文大小写',body,expectedRevision:0,idempotencyKey:'case_sensitive_symbols'})).status).toBe('saved');
  for(const [query,expected] of [['doa abc',source],['é doa','é DOA'],[longTerm.toLowerCase(),longTerm]]){
    const result=await service.search({query,scope:'notes'});
    expect(result.status).toBe('ready');if(result.status==='ready')expect(result.hits[0]?.snippet).toContain(expected);
  }
});
it('rejects a whitespace-only query without building an index or returning the whole library',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'pb-search-empty-'));
  const service=await LocalSearchService.open(root),ws=await WorkspaceService.open(root,schema);
  await ws.saveNote({title:'不应列出的笔记',body:bodyFromPlainText('内容'),expectedRevision:0,idempotencyKey:'blank_query'});
  expect(await service.search({query:' \t　 '})).toMatchObject({status:'error'});
  expect(await service.status()).toMatchObject({index:{state:'missing'}});
});

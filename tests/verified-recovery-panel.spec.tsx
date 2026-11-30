// @vitest-environment jsdom
import React from 'react';import {it,expect,vi,afterEach} from 'vitest';import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {WorkspaceService} from '../src/main/workspace/WorkspaceService';import {VaultStore} from '../src/main/store/VaultStore';import {ResearchPackageService} from '../src/main/exchange/ResearchPackageService';import {bodyFromPlainText} from '../src/domain/notes/NoteService';import {VaultRecoveryPanel} from '../src/renderer/workbench/VaultRecoveryPanel';import schema from '../src/shared/schemas/entities.schema.json';
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('actual recovery panel requires explicit scope confirmation and exports, restores and requests the known new project with source bytes preserved',async()=>{
 vi.stubGlobal('React',React);const folder=await mkdtemp(path.join(os.tmpdir(),'pb-recovery-panel-')),root=path.join(folder,'source'),ws=await WorkspaceService.open(root,schema),old=await ws.saveNote({title:'可找回的内容',body:bodyFromPlainText('旧的完整阅读记录'),expectedRevision:0,idempotencyKey:'old'});if(!old.note)throw Error('Fixture note absent');
 await ws.saveNote({noteId:old.note.id,title:old.note.title,body:bodyFromPlainText('损坏的新修改'),expectedRevision:1,idempotencyKey:'new'});const before=await(await VaultStore.openExisting(root)).readSnapshot();await writeFile(path.join(root,before.objects[old.note.id].path),'BROKEN');const head=await readFile(path.join(root,'HEAD')),launch=vi.fn(async()=>{}),chooseFile=vi.fn(async()=>path.join(folder,'recovered.paperbus')),choosePackage=vi.fn(async()=>null);
 const service=new ResearchPackageService(root,{savePackage:chooseFile,choosePackage,chooseParent:async()=>folder,chooseProject:async()=>null},launch);
 const partial=vi.fn(async()=> '已另存选中资料到测试 ZIP');
 const api:any={exportPartialRecovery:partial,readVaultRecovery:()=>VaultStore.inspectRecovery(root),exportVerifiedRecovery:(r:any)=>service.exportVerifiedRecovery(r),restoreVerifiedRecovery:(r:any)=>service.restoreVerifiedRecovery(r),restoreResearchPackage:()=>service.restore(),openRestoredProject:(r:any)=>service.openRestored(r)};
 render(<VaultRecoveryPanel api={api} onClose={()=>{}}/>);const exportButton=await screen.findByRole('button',{name:'导出上一完整提交的研究包…'});expect(exportButton).toHaveProperty('disabled',true);expect(chooseFile).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'选择要找回的资料…'}));
 await screen.findByText('已另存选中资料到测试 ZIP');expect(partial).toHaveBeenCalledOnce();expect(chooseFile).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(exportButton);
 const restore=await screen.findByRole('button',{name:'将这份副本恢复到新项目…'});expect(chooseFile).toHaveBeenCalledWith('recovery');fireEvent.click(restore);
 const open=await screen.findByRole('button',{name:'打开已恢复的新项目'});expect(choosePackage).not.toHaveBeenCalled();expect(launch).not.toHaveBeenCalled();fireEvent.click(open);
 await waitFor(()=>expect(launch).toHaveBeenCalledOnce());const target=launch.mock.calls[0][0];expect(target).not.toBe(root);const recovered=await(await WorkspaceService.open(target,schema)).snapshot();expect(recovered.notes).toEqual([old.note]);expect(recovered.recovered).toBe(false);expect(await readFile(path.join(root,'HEAD'))).toEqual(head);
 console.info('VERIFIED_RECOVERY_PANEL:'+JSON.stringify({scopeConfirmed:true,actualStoreAndPackage:true,restoredCanonicalRead:true,newProjectOnly:true,sourceHeadUnchanged:true,substitutions:['native dialogs','process launch'],desktopLaunched:false}));
});

import {mkdtemp,readFile,writeFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import {PDFDocument} from 'pdf-lib';
import {expect,it,vi} from 'vitest';
import {VaultStore} from '../src/main/store/VaultStore';
import {WorkspaceService} from '../src/main/workspace/WorkspaceService';
import {bodyFromPlainText} from '../src/domain/notes/NoteService';
import {exportPartialVault,inspectPartialVault} from '../src/main/exchange/PartialVaultExport';
import {offerStartupPackageRecovery} from '../src/main/workspace/startup-package-recovery';
import schema from '../src/shared/schemas/entities.schema.json';
import {JSDOM} from 'jsdom';
import {bindRecoveryPicker,recoveryPickerPage} from '../src/main/workspace/partial-recovery-page';

import {ResearchGoalService} from '../src/main/research/ResearchGoalService';
import {ComparisonMatrixService} from '../src/main/research/ComparisonMatrixService';
import {CommandService} from '../src/main/store/CommandService';
async function damaged(withEvidence=false,prepare?:(root:string)=>Promise<void>){
  const folder=await mkdtemp(path.join(tmpdir(),'pb-partial-')),root=path.join(folder,'vault');
  const ws=await WorkspaceService.open(root,schema);
  const note=async(title:string,text:string,key:string)=>(await ws.saveNote({title,body:bodyFromPlainText(text),expectedRevision:0,idempotencyKey:key})).note!;
  const bad=await note('损坏笔记','broken','broken_item');
  const good=await note('../不会影响文件名','第一段\n第二段','keep_item');
  const doc=await PDFDocument.create();doc.addPage([320,240]);
  const original=Buffer.from(await doc.save()),input=path.join(folder,'原始论文.pdf');
  await writeFile(input,original);
  const paper=await ws.importPdfFile(input);
  let linkedId='',quoteId='';
  if(withEvidence){
    const quote=await ws.captureEvidence({idempotencyKey:'capture_example',anchor:{paper_version_id:paper.paperVersionId,asset_sha256:paper.sha256,page_index:0,page_label:null,
      coordinate_space:'unrotated_crop_top_left_normalized',rectangles:[[0.1,0.1,0.4,0.3]],quote:'原文摘录',prefix:'',suffix:''}});
    expect(quote.status).toBe('saved');quoteId=quote.evidence!.id;
    const body=bodyFromPlainText('保留带出处的笔记');
    body.root.children!.push({node_type:'paragraph',children:[{node_type:'evidence_ref',evidence_id:quoteId,text:'查看摘录'}]});
    const linked=await ws.saveNote({title:'证据笔记',body,expectedRevision:0,idempotencyKey:'linked_note'});expect(linked.status).toBe('saved');linkedId=linked.note!.id;
  }
  await prepare?.(root);
  const snap=await VaultStore.inspectExisting(root);
  const badPath=path.join(root,snap.objects[bad.id].path);
  const damagedBytes=await readFile(badPath);damagedBytes[5]^=1;await writeFile(badPath,damagedBytes);
  await expect(VaultStore.inspectExisting(root)).rejects.toThrow();
  return {folder,root,good,bad,original,input,snap,badPath,damagedBytes,dest:path.join(folder,'取回.zip'),linkedId,quoteId};
}

it('uses a real damaged vault and exports selected Markdown, original note bytes and PDF without changing the source',async()=>{
  const f=await damaged(), heads=()=>Promise.all(['HEAD','HEAD.previous'].map(p=>readFile(path.join(f.root,p))));
  const before=await heads(),preview=await inspectPartialVault(f.root);
  expect(preview.unreadable.map(r=>r.id)).toContain(f.bad.id);
  const note=preview.items.find(r=>r.id===f.good.id)!,asset=preview.items.find(r=>r.kind==='asset')!;
  const result=await exportPartialVault(f.root,preview,[note.id,asset.id],f.dest);
  expect(result.count).toBe(2);
  const zip=await JSZip.loadAsync(await readFile(f.dest));
  const manifest=JSON.parse(await zip.file('manifest.json')!.async('string'));
  const recovery=manifest.saved.find((r:any)=>r.id===note.id),pdf=manifest.saved.find((r:any)=>r.id===asset.id);
  expect(await zip.file(recovery.files[0])!.async('nodebuffer')).toEqual(await readFile(path.join(f.root,f.snap.objects[note.id].path)));
  expect(await zip.file(recovery.files[1])!.async('string')).toContain('第一段\n\n第二段');
  expect(await zip.file(pdf.files[1])!.async('nodebuffer')).toEqual(f.original);
  expect(await heads()).toEqual(before);expect(await readFile(f.badPath)).toEqual(f.damagedBytes);expect(await readFile(f.input)).toEqual(f.original);
  expect((await exportPartialVault(f.root,preview,[asset.id,note.id],f.dest)).sha256).toBe(result.sha256);
  await expect(exportPartialVault(f.root,preview,[note.id],f.dest)).rejects.toMatchObject({code:'EEXIST'});
  expect((await readdir(f.folder)).filter(n=>n.endsWith('.tmp'))).toEqual([]);
});
it('skips an attachment that changed after preview but still exports the selected note',async()=>{
  const f=await damaged(),preview=await inspectPartialVault(f.root);
  const asset=preview.items.find(r=>r.kind==='asset')!,pdf=f.snap.entities[asset.id];
  const bytes=Buffer.from(f.original);bytes[bytes.length-1]^=1;await writeFile(path.join(f.root,pdf.stored_path),bytes);
  const result=await exportPartialVault(f.root,preview,[f.good.id,asset.id],f.dest);
  expect(result).toMatchObject({count:1,skipped:0,metadataOnly:1});
  const zip=await JSZip.loadAsync(await readFile(f.dest));
  const manifest=JSON.parse(await zip.file('manifest.json')!.async('string'));
  const [row]=manifest.metadataOnly;expect(row.id).toBe(asset.id);
  expect(await zip.file(row.files[0])!.async('nodebuffer')).toEqual(await readFile(path.join(f.root,f.snap.objects[asset.id].path)));
  expect(Object.keys(zip.files).some(n=>n.endsWith('.pdf'))).toBe(false);
  expect(await zip.file('恢复说明.txt')!.async('string')).toContain(asset.id);
});
it('recovers a real comparison, goal and deleted record with original bytes and lists each omitted dependency',async()=>{
  let matrixId='',goalId='',dossierId='',deletedId='';
  const f=await damaged(false,async root=>{
    const goals=await ResearchGoalService.open(root,schema);
    const dossier=await goals.saveDossier({expectedRevision:0,requestId:'recover_dossier',fields:{title:'测试专题',description:''}});
    if(!('record'in dossier))throw Error('dossier unavailable');dossierId=dossier.record.id;
    const goal=await goals.saveGoal({expectedRevision:0,requestId:'recover_goal',fields:{title:'研究目标',coreQuestion:'结果可复现吗？',goalStatus:'draft',completionCriteria:'',comparisonFields:[],dossierIds:[dossierId]}});
    if(!('record'in goal))throw Error('goal unavailable');goalId=goal.record.id;
    const matrices=await ComparisonMatrixService.open(root,schema);
    const matrix=await matrices.save({dossierId,goalId,expectedRevision:0,requestId:'recover_matrix',fields:{title:'条件比较',dimensions:[],rows:[],assessments:[]}});
    expect(matrix.status).toBe('saved');
    const vault=await VaultStore.openExisting(root),snap=await vault.readSnapshot();
    matrixId=Object.values(snap.entities).find(e=>e.entity_type==='comparison_matrix')!.id;
    deletedId='note_removed_example';
    const trashed={...Object.values(snap.entities).find(e=>e.entity_type==='note')!,id:deletedId,revision:1,lifecycle:'deleted'};
    expect((await new CommandService(vault,schema).execute({type:'put_entities',origin:'local_user',base_revision:snap.revision,idempotency_key:'removed_copy',entities:[trashed]})).status).toBe('applied');
  });
  const preview=await inspectPartialVault(f.root);
  expect(preview.items.find(i=>i.id===deletedId)?.deleted).toBe(true);
  const result=await exportPartialVault(f.root,preview,[matrixId,goalId,deletedId],f.dest);
  expect(result).toMatchObject({count:3,metadataOnly:0,skipped:0});
  const zip=await JSZip.loadAsync(await readFile(f.dest),{checkCRC32:true}),m=JSON.parse(await zip.file('manifest.json')!.async('string'));
  expect(m.saved.map((v:any)=>v.kind).sort()).toEqual(['comparison_matrix','goal','note']);
  for(const row of m.saved)expect(await zip.file(row.files[0])!.async('nodebuffer')).toEqual(await readFile(path.join(f.root,f.snap.objects[row.id].path)));
  expect(m.saved.find((v:any)=>v.id===deletedId)).toMatchObject({lifecycle:'deleted',files:[expect.stringMatching(/\.json$/)]});
  expect(m.notices).toEqual(expect.arrayContaining([expect.objectContaining({id:goalId,reason:expect.stringContaining('测试专题')}),expect.objectContaining({id:matrixId,reason:expect.stringContaining('测试专题')})]));
  expect(m.saved.find((v:any)=>v.id===dossierId)).toBeUndefined();
});
it('shows deleted items only on request and drops their selection again when hidden',async()=>{
  const dom=new JSDOM(recoveryPickerPage),doc=dom.window.document;
  try{
    const choice=bindRecoveryPicker(doc,{summary:'修订 3',hasOlder:false,hasNewer:false,issues:[{id:'<bad>',reason:'记录损坏'}],rows:[
      {title:'当前记录',description:'笔记',checked:true},{title:'删除记录',description:'研究目标',checked:true,deleted:true}]});
    const click=(id:string)=>(doc.getElementById(id) as HTMLElement).click();
    expect(doc.querySelector('main label:last-child')).toHaveProperty('hidden',true);
    expect(doc.querySelector('#issues li')?.textContent).toContain('<bad>');
    click('all');expect(doc.getElementById('count')?.textContent).toBe('已选 1 项');
    click('trash');click('all');expect(doc.getElementById('count')?.textContent).toBe('已选 2 项');
    click('trash');click('save');expect(await choice).toEqual([0]);
  }finally{dom.window.close();}
});
it('rejects stale selection, changed heads and in-vault destinations before publication',async()=>{
  const f=await damaged(),preview=await inspectPartialVault(f.root);
  await expect(exportPartialVault(f.root,preview,['unknown'],f.dest)).rejects.toThrow('INVALID_RECOVERY_SELECTION');
  await expect(exportPartialVault(f.root,preview,[f.good.id],path.join(f.root,'x.zip'))).rejects.toThrow('EXPORT_INSIDE_VAULT');
  await writeFile(path.join(f.root,'HEAD'),'broken');
  expect((await inspectPartialVault(f.root)).pointer).toBe('HEAD.previous');
  await expect(exportPartialVault(f.root,preview,[f.good.id],f.dest)).rejects.toThrow('RECOVERY_STATE_CHANGED');
  await writeFile(path.join(f.root,'HEAD.previous'),'broken');
  await expect(inspectPartialVault(f.root)).rejects.toThrow('RECOVERY_NO_AUTHENTICATED_INDEX');
  expect(await readdir(f.folder)).not.toContain('取回.zip');
});
it('routes partial export through the startup dialog without opening or restoring a project',async()=>{
  const choose=vi.fn<(_:string)=>Promise<'partial'|'exit'>>().mockResolvedValueOnce('partial').mockResolvedValueOnce('partial').mockResolvedValueOnce('exit');
  const exportSelection=vi.fn<()=>Promise<string|null>>().mockResolvedValueOnce(null).mockResolvedValueOnce('已导出到新文件');
  const packages={restoreResearchPackage:vi.fn(),openRestoredProject:vi.fn()};
  expect(await offerStartupPackageRecovery(Error(),{chooseAction:choose,chooseOpen:vi.fn(),report:vi.fn()},packages,undefined,exportSelection)).toBe('exited');
  expect(choose.mock.calls[2][0]).toBe('已导出到新文件');expect(packages.restoreResearchPackage).not.toHaveBeenCalled();
  expect(packages.openRestoredProject).not.toHaveBeenCalled();
});
it('keeps the selected evidence page and warns the referring note when its selected PDF is damaged later',async()=>{
  const f=await damaged(true),preview=await inspectPartialVault(f.root),asset=preview.items.find(i=>i.kind==='asset')!;
  const ids=[f.linkedId,f.quoteId,asset.id];
  await exportPartialVault(f.root,preview,ids,f.dest);
  const healthy=await JSZip.loadAsync(await readFile(f.dest)),m=JSON.parse(await healthy.file('manifest.json')!.async('string'));
  const md=m.saved.find((v:any)=>v.id===f.linkedId).files[1];
  expect(await healthy.file(md)!.async('string')).toContain('文件第 1 页');expect(await healthy.file(md)!.async('string')).toContain('原始论文');
  await writeFile(path.join(f.root,f.snap.entities[asset.id].stored_path),'broken');
  const other=path.join(f.folder,'部分.zip');await exportPartialVault(f.root,preview,ids,other);
  const broken=await JSZip.loadAsync(await readFile(other)),after=JSON.parse(await broken.file('manifest.json')!.async('string'));
  expect(after.notices).toEqual(expect.arrayContaining([expect.objectContaining({id:f.linkedId,reason:expect.stringContaining('来源不完整')}),expect.objectContaining({id:f.quoteId,reason:expect.stringContaining('引用未随')})]));
});
it('reads historical records only through a verified parent and binds the export to that revision',async()=>{
  const f=await damaged(),preview=await inspectPartialVault(f.root,1);
  expect(preview.depth).toBe(1);expect(preview.revision).toBeLessThan(f.snap.revision);
  expect(preview.items.find(i=>i.id===f.good.id)).toBeTruthy();
  const out=await exportPartialVault(f.root,preview,[f.good.id],f.dest);
  expect(out.count).toBe(1);const zip=await JSZip.loadAsync(await readFile(out.file));
  expect(await zip.file('恢复说明.txt')!.async('string')).toContain('历史修订');
  const parentFile=path.join(f.root,'commits',preview.commitId+'.json');await writeFile(parentFile,'changed');
  await expect(inspectPartialVault(f.root,1)).rejects.toThrow('MANIFEST_MISMATCH');
  expect((await inspectPartialVault(f.root)).commitId).toBe(f.snap.commit_id);
});
it('lets a reader filter and select files using literal titles, preserves other choices and supports cancellation',async()=>{
  const dom=new JSDOM(recoveryPickerPage),doc=dom.window.document;
  try{
    const rows=Array.from({length:12},(_,i)=>({title:i===10?'<b>论文</b>':'笔记 '+i,description:'修订 1',checked:i===1}));
    const selected=bindRecoveryPicker(doc,{rows,summary:'可恢复资料',hasOlder:true,hasNewer:false});
    const click=(id:string)=>(doc.getElementById(id) as HTMLButtonElement).click();
    const search=doc.getElementById('search') as HTMLInputElement;search.value='论文';search.dispatchEvent(new dom.window.Event('input'));
    click('all');expect(doc.querySelector('main b')).toBeNull();expect(doc.getElementById('count')?.textContent).toContain('2');
    click('save');expect(await selected).toEqual([1,10]);
  }finally{dom.window.close();}
  const cancelled=new JSDOM(recoveryPickerPage);
  try{const doc=cancelled.window.document,choice=bindRecoveryPicker(doc,{rows:[],summary:'无可用项',hasOlder:true,hasNewer:false});
    expect((doc.getElementById('save') as HTMLButtonElement).disabled).toBe(true);
    doc.dispatchEvent(new cancelled.window.KeyboardEvent('keydown',{key:'Escape'}));expect(await choice).toBeNull();
  }finally{cancelled.window.close();}
});

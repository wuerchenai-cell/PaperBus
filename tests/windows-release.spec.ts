import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const requireFromTest = createRequire(import.meta.url);
const { exportWindowsRelease } = requireFromTest('../tools/windows-release.cjs');
const digest = (bytes:Buffer) => createHash('sha256').update(bytes).digest('hex');
const repository = 'wuerchenai-cell/PaperBus';


function asarWithPackage(){
  const payload=Buffer.from(JSON.stringify({version:'0.2.7',paperbusReleaseRepository:repository}));
  const document=Buffer.from(JSON.stringify({files:{'package.json':{offset:'0',size:payload.length}}}));
  const header=Buffer.alloc(8+Math.ceil(document.length/4)*4),prefix=Buffer.alloc(8);
  prefix.writeUInt32LE(4,0);prefix.writeUInt32LE(header.length,4);
  header.writeUInt32LE(header.length-4,0);header.writeUInt32LE(document.length,4);
  document.copy(header,8);
  return Buffer.concat([prefix,header,payload]);
}

async function candidate(machine=0x8664){
  const root = await mkdtemp(path.join(tmpdir(),'paperbus-release-case-'));
  const portable = path.join(root,'candidate');
  await mkdir(portable);
  const exe = Buffer.alloc(96);
  exe.write('MZ',0,'ascii'); exe.writeUInt32LE(64,60); exe.writeUInt32LE(0x4550,64); exe.writeUInt16LE(machine,68);
  const inputs = {
    'PaperBus.exe':exe,
    'resources/app.asar':asarWithPackage(),
    'THIRD_PARTY_NOTICES.txt':Buffer.from('Fixture'),
    'resources/formula-ocr/models/opaque.onnx':Buffer.from('Must not distribute'),
  };
  const inventory = [];
  for(const [file,bytes] of Object.entries(inputs)){
    const out = path.join(portable,file);
    await mkdir(path.dirname(out),{recursive:true});
    await writeFile(out,bytes);
    inventory.push({path:file,bytes:bytes.length,sha256:digest(bytes)});
  }
  const unrelated=path.join(portable,'PaperBusData');
  await mkdir(unrelated);
  await writeFile(path.join(unrelated,'local-note.txt'),'never carried by release archive');
  return {
    candidate:portable,inventory,repository,out:path.join(root,'output'),
    identity:{version:'0.2.7',release_repository:repository,candidate_files:inventory.length,source_manifest_sha256:'a'.repeat(64),
      exe_sha256:digest(exe),asar_sha256:digest(inputs['resources/app.asar'])},
  };
}

it('produces and reads back the correctly named stable Windows archive and omits local data and formula weights',async()=>{
  const input = await candidate();
  const receipt = await exportWindowsRelease(input);
  expect(receipt).toMatchObject({repository,tag:'v0.2.7',archive:'PaperBus-0.2.7-windows-x64.zip',files:3,offlineModelFilesOmitted:1});
  const archive = await readFile(path.join(input.out,receipt.archive));
  expect(receipt.bytes).toBe(archive.length);
  expect(receipt.sha256).toBe(digest(archive));
  expect(await readFile(path.join(input.out,'SHA256SUMS.txt'),'utf8')).toBe(receipt.sha256+'  '+receipt.archive+'\n');
  expect(await readdir(input.out)).toEqual(expect.arrayContaining([receipt.archive,'SHA256SUMS.txt','windows-release.json']));
  await expect(exportWindowsRelease(input)).rejects.toMatchObject({code:'EEXIST'});
});
it('reads architecture from the actual PE header and refuses an unsupported executable',async()=>{
  const arm = await candidate(0xaa64);
  expect(await exportWindowsRelease(arm)).toMatchObject({architecture:'arm64',archive:'PaperBus-0.2.7-windows-arm64.zip'});
  const wrong = await candidate(0x014c);
  await expect(exportWindowsRelease(wrong)).rejects.toThrow('UNSUPPORTED_WINDOWS_ARCHITECTURE');
});
it('rejects candidate labels, another repository and altered included bytes before creating the output folder',async()=>{
  const input = await candidate();
  await expect(exportWindowsRelease({...input,identity:{...input.identity,version:'0.2.7-candidate.1'}})).rejects.toThrow('STABLE_RELEASE_IDENTITY_REQUIRED');
  await expect(exportWindowsRelease({...input,repository:'someone/PaperBus'})).rejects.toThrow('STABLE_RELEASE_IDENTITY_REQUIRED');
  await expect(exportWindowsRelease({...input,identity:{...input.identity,version:'0.2.8'}})).rejects.toThrow('PACKAGED_RELEASE_CONFIGURATION_MISMATCH');
  await writeFile(path.join(input.candidate,'THIRD_PARTY_NOTICES.txt'),'mutated');
  await expect(exportWindowsRelease(input)).rejects.toThrow('CANDIDATE_BYTES_CHANGED');
  await expect(readdir(input.out)).rejects.toMatchObject({code:'ENOENT'});
});
it('rejects private inventory entries and archives inside the live candidate directory',async()=>{
  const input = await candidate();
  const extra = {path:'PaperBusData/local-note.txt',bytes:33,sha256:'a'.repeat(64)};
  await expect(exportWindowsRelease({...input,inventory:[...input.inventory,extra],identity:{...input.identity,candidate_files:5}})).rejects.toThrow('PRIVATE_OR_UNREVIEWED_RELEASE_FILE');
  await expect(exportWindowsRelease({...input,out:path.join(input.candidate,'output')})).rejects.toThrow('RELEASE_OUTPUT_INSIDE_CANDIDATE');
});

it('archives Unicode guide paths from the real Windows delivery and verifies their bytes',async()=>{
  const input=await candidate();
  const name='入门与示例/PaperBus使用说明 (新版).md';
  const contents=Buffer.from('打开资料库，选择一篇论文。','utf8');
  await mkdir(path.dirname(path.join(input.candidate,name)),{recursive:true});
  await writeFile(path.join(input.candidate,name),contents);
  input.inventory.push({path:name,bytes:contents.length,sha256:digest(contents)});
  input.identity.candidate_files=input.inventory.length;
  const receipt=await exportWindowsRelease(input);
  expect(receipt.files).toBe(4);
  const JSZip=requireFromTest('jszip');
  const zipped=await JSZip.loadAsync(await readFile(path.join(input.out,receipt.archive)));
  expect(await zipped.file(name).async('nodebuffer')).toEqual(contents);
});

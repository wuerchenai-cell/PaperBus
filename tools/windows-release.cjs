const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const yauzl = require('yauzl');
const packageMetadata = require('../package.json');

const stableVersion = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const digestPattern = /^[a-f0-9]{64}$/;
const optionalModelDirectory = 'resources/formula-ocr/';
const protectedNames = /^(?:paperbusdata|paperbus\.storage\.json|vault|node_modules\.store|\.git|\.agentbus|\.workbuddy|\.env(?:\..*)?)$/i;

function fail(code) { throw new Error(code); }

function inventoryPath(relative) {
  if (typeof relative !== 'string' || !relative || /[\\:\x00-\x1f\x7f]/.test(relative)) fail('INVALID_CANDIDATE_PATH');
  const segments = relative.split('/');
  if (segments.some(part => !part || part.startsWith('-') || part === '.' || part === '..' || /[ .]$/.test(part))) fail('INVALID_CANDIDATE_PATH');
  return segments;
}

function checkedFile(root, relative) {
  const segments = inventoryPath(relative);
  let target = root;
  for (const [index, segment] of segments.entries()) {
    target = path.join(target, segment);
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink() || (index === segments.length - 1 ? !stat.isFile() : !stat.isDirectory())) fail('CANDIDATE_FILE_TYPE');
  }
  return target;
}

async function hashStream(input) {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const block of input) { hash.update(block); bytes += block.length; }
  return {bytes, sha256:hash.digest('hex')};
}

function architecture(executable) {
  const fd = fs.openSync(executable,'r');
  try {
    const base = Buffer.alloc(64), signature = Buffer.alloc(6);
    if (fs.readSync(fd,base,0,base.length,0)!==base.length || base.toString('ascii',0,2)!=='MZ') fail('INVALID_WINDOWS_LAUNCHER');
    const offset = base.readUInt32LE(60);
    if (offset < 64 || fs.readSync(fd,signature,0,signature.length,offset)!==signature.length ||
        signature.readUInt32LE(0)!==0x4550) fail('INVALID_WINDOWS_LAUNCHER');
    const machine = signature.readUInt16LE(4);
    if (machine===0x8664) return 'x64';
    if (machine===0xaa64) return 'arm64';
    return fail('UNSUPPORTED_WINDOWS_ARCHITECTURE');
  } finally { fs.closeSync(fd); }
}


function packagedMetadata(filename) {
  const fd = fs.openSync(filename,'r');
  try {
    const length = fs.fstatSync(fd).size;
    const exact = (size,offset)=>{
      if (offset<0 || offset+size>length) fail('INVALID_APP_ASAR');
      const data = Buffer.alloc(size);
      if (fs.readSync(fd,data,0,size,offset)!==size) fail('INVALID_APP_ASAR');
      return data;
    };
    // Electron ASAR starts with a uint32 pickle, then a string pickle containing its index.
    const prefix = exact(8,0), headerSize = prefix.readUInt32LE(4);
    if (prefix.readUInt32LE(0)!==4 || headerSize<8 || headerSize>16*1024*1024) fail('INVALID_APP_ASAR');
    const header = exact(headerSize,8), jsonSize = header.readUInt32LE(4);
    if (header.readUInt32LE(0)!==headerSize-4 || jsonSize>headerSize-8) fail('INVALID_APP_ASAR');
    const entry = JSON.parse(header.toString('utf8',8,8+jsonSize))?.files?.['package.json'];
    if (!entry || entry.unpacked || entry.link || typeof entry.offset!=='string' || !/^\d{1,15}$/.test(entry.offset) ||
        !Number.isSafeInteger(entry.size) || entry.size<1 || entry.size>1024*1024) fail('INVALID_PACKAGED_METADATA');
    return JSON.parse(exact(entry.size,8+headerSize+Number(entry.offset)).toString('utf8'));
  } finally { fs.closeSync(fd); }
}

async function checkCandidate({candidate, identity, inventory, repository}) {
  if (!identity || !stableVersion.test(identity.version) || !repository || identity.release_repository!==repository) fail('STABLE_RELEASE_IDENTITY_REQUIRED');
  if (!Array.isArray(inventory) || inventory.length!==identity.candidate_files ||
      !digestPattern.test(identity.source_manifest_sha256) || !digestPattern.test(identity.exe_sha256) ||
      !digestPattern.test(identity.asar_sha256)) fail('INVALID_CANDIDATE_MANIFEST');
  const root = path.resolve(candidate), stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail('CANDIDATE_DIRECTORY_REQUIRED');
  const included = new Map(), seen = new Set();
  let modelFilesOmitted = 0;
  for (const row of inventory) {
    const segments = inventoryPath(row.path), lower = row.path.toLowerCase();
    if (seen.has(lower) || !Number.isSafeInteger(row.bytes) || row.bytes<0 || !digestPattern.test(row.sha256)) fail('INVALID_CANDIDATE_MANIFEST');
    seen.add(lower);
    if (row.path.startsWith(optionalModelDirectory)) { modelFilesOmitted++; continue; }
    if (segments.some(part=>protectedNames.test(part)) || /\.(onnx|pt|safetensors|ckpt|gguf)$/i.test(row.path)) fail('PRIVATE_OR_UNREVIEWED_RELEASE_FILE');
    const data = await hashStream(fs.createReadStream(checkedFile(root,row.path)));
    if (data.bytes!==row.bytes || data.sha256!==row.sha256) fail('CANDIDATE_BYTES_CHANGED');
    included.set(row.path,row);
  }
  if (included.get('PaperBus.exe')?.sha256!==identity.exe_sha256 ||
      included.get('resources/app.asar')?.sha256!==identity.asar_sha256 ||
      !included.has('THIRD_PARTY_NOTICES.txt')) fail('CANDIDATE_REQUIRED_FILE_MISSING');
  const metadata = packagedMetadata(checkedFile(root,'resources/app.asar'));
  if (metadata?.version!==identity.version || metadata.paperbusReleaseRepository!==repository) fail('PACKAGED_RELEASE_CONFIGURATION_MISMATCH');
  return {root,included,modelFilesOmitted,architecture:architecture(checkedFile(root,'PaperBus.exe'))};
}

async function verifyWindowsZip(file, expected) {
  const zip = await new Promise((resolve,reject)=>yauzl.open(file,{lazyEntries:true,validateEntrySizes:true,strictFileNames:true,autoClose:false},
    (error,value)=>error?reject(error):resolve(value)));
  const seen = new Set();
  try {
    await new Promise((resolve,reject)=>{
      zip.on('error',reject);
      zip.on('entry',entry=>{
        void (async()=>{
          const row = expected.get(entry.fileName);
          if (!row || seen.has(entry.fileName) || row.bytes!==entry.uncompressedSize) fail('ZIP_ENTRY_MISMATCH');
          seen.add(entry.fileName);
          const stream = await new Promise((done,failed)=>zip.openReadStream(entry,(error,value)=>error?failed(error):done(value)));
          const bytes = await hashStream(stream);
          if (bytes.bytes!==row.bytes || bytes.sha256!==row.sha256) fail('ZIP_DIGEST_MISMATCH');
          zip.readEntry();
        })().catch(reject);
      });
      zip.once('end',()=>seen.size===expected.size?resolve():reject(Error('ZIP_FILES_MISSING')));
      zip.readEntry();
    });
  } finally { zip.close(); }
}

function writeZip(root, archive, list) {
  if (process.platform !== 'win32') return spawnSync('bsdtar',['-a','-cf',archive,'-C',root,'-T',list],{encoding:'utf8'});
  // The Windows tar shipped with the OS can misdecode Unicode file lists.
  // Pass paths as Unicode environment values; ZipArchive writes UTF-8 names and streams each file.
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
$utf8 = [Text.UTF8Encoding]::new($false, $true)
$stream = [IO.File]::Open($env:PAPERBUS_ZIP_OUTPUT, [IO.FileMode]::CreateNew)
try {
  $zip = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create, $true, [Text.Encoding]::UTF8)
  try {
    foreach ($name in [IO.File]::ReadLines($env:PAPERBUS_ZIP_LIST, $utf8)) {
      $entry = $zip.CreateEntry($name, [IO.Compression.CompressionLevel]::Optimal)
      $inputFile = [IO.File]::OpenRead([IO.Path]::Combine($env:PAPERBUS_ZIP_ROOT, $name))
      try {
        $output = $entry.Open()
        try { $inputFile.CopyTo($output) } finally { $output.Dispose() }
      } finally { $inputFile.Dispose() }
    }
  } finally { $zip.Dispose() }
} finally { $stream.Dispose() }
`;
  const powershell = path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  return spawnSync(powershell,['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{
    windowsHide:true,encoding:'utf8',env:{...process.env,PAPERBUS_ZIP_ROOT:root,PAPERBUS_ZIP_OUTPUT:archive,PAPERBUS_ZIP_LIST:list},
  });
}

async function exportWindowsRelease({candidate,identity,inventory,out,repository=packageMetadata.paperbusReleaseRepository}) {
  const checked = await checkCandidate({candidate,identity,inventory,repository});
  const directory = path.resolve(out), relative = path.relative(checked.root,directory);
  if (!relative || !relative.startsWith('..'+path.sep) && relative!=='..' && !path.isAbsolute(relative)) fail('RELEASE_OUTPUT_INSIDE_CANDIDATE');
  fs.mkdirSync(directory);
  const name = 'PaperBus-'+identity.version+'-windows-'+checked.architecture+'.zip';
  const file = path.join(directory,name), list = path.join(directory,'files-to-pack.txt');
  const working=path.join(directory,'assembling.zip');
  const created = [];
  let published = false;
  try {
    fs.writeFileSync(list,[...checked.included.keys()].sort().join('\n')+'\n',{flag:'wx'});
    created.push(list);
    const result = writeZip(checked.root,working,list);
    if (result.status!==0) throw Error('ZIP_CREATION_FAILED'+(result.error?' '+result.error.code:''));
    await verifyWindowsZip(working,checked.included);
    const archive = await hashStream(fs.createReadStream(working));
    const receipt = {
      repository,tag:'v'+identity.version,archive:name,architecture:checked.architecture,
      ...archive,files:checked.included.size,offlineModelFilesOmitted:checked.modelFilesOmitted,
      sourceManifestSha256:identity.source_manifest_sha256,exeSha256:identity.exe_sha256,asarSha256:identity.asar_sha256,
    };
    fs.writeFileSync(path.join(directory,'SHA256SUMS.txt'),archive.sha256+'  '+name+'\n',{flag:'wx'});
    created.push(path.join(directory,'SHA256SUMS.txt'));
    fs.writeFileSync(path.join(directory,'windows-release.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
    created.push(path.join(directory,'windows-release.json'));
    fs.renameSync(working,file);
    published=true;
    return receipt;
  } finally {
    fs.rmSync(working,{force:true});
    if (published) fs.unlinkSync(list);
    else {
      for (const ownFile of created) fs.rmSync(ownFile,{force:true});
      try { fs.rmdirSync(directory); } catch (error) { if (error.code!=='ENOTEMPTY' && error.code!=='EEXIST') throw error; }
    }
  }
}

module.exports = { exportWindowsRelease, verifyWindowsZip };
if (require.main===module) {
  const [candidate,identityFile,inventoryFile,out] = process.argv.slice(2);
  if (!candidate || !identityFile || !inventoryFile || !out) {
    console.error('Usage: node tools/windows-release.cjs <candidate-directory> <candidate.json> <candidate.inventory.json> <new-output-directory>');
    process.exitCode=2;
  } else {
    Promise.resolve().then(()=>exportWindowsRelease({
      candidate,out,identity:JSON.parse(fs.readFileSync(identityFile,'utf8')),inventory:JSON.parse(fs.readFileSync(inventoryFile,'utf8')),
    })).then(result=>console.log(JSON.stringify(result)),error=>{console.error(error.message);process.exitCode=1;});
  }
}

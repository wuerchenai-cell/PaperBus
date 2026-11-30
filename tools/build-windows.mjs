import { access, copyFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = path.join(root, 'out');
const output = path.join(out, 'PaperBus-win32-x64');

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Use a Windows x64 host with x64 Node.js to build this edition.');
}
if (await stat(output).catch(error => {
  if (error.code !== 'ENOENT') throw error;
})) {
  throw new Error('Move the existing out/PaperBus-win32-x64 directory before building again. It may contain local projects.');
}
await access(path.join(root, 'dist/main/application.js'));

const [directory] = await packager({
  dir: root,
  name: 'PaperBus',
  out,
  platform: 'win32',
  arch: 'x64',
  asar: { unpack: '**/*.{node,dll}' },
  prune: true,
  // Package compiled modules and their production dependencies only.
  ignore: /^\/(?!dist(?:\/|$)|node_modules(?:\/|$)|package\.json$).+/,
});

for (const [from, to] of [
  ['LICENSE', 'LICENSE-PaperBus.txt'],
  ['NOTICE', 'NOTICE-PaperBus.txt'],
  ['THIRD_PARTY_NOTICES.txt', 'THIRD_PARTY_NOTICES.txt'],
  ['docs/reading.md', 'PaperBus使用说明.md'],
]) {
  await copyFile(path.join(root, from), path.join(directory, to));
}
console.log(path.join(directory, 'PaperBus.exe'));

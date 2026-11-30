import {lstatSync, type BigIntStats} from 'node:fs';
import {parentPort, workerData} from 'node:worker_threads';
import type {VersionShard} from './snapshot-version-pool';

const {paths, versions, device, fields}: VersionShard = workerData;
const port = parentPort!;

function matches(stat: BigIntStats, index: number): boolean {
  if (stat.dev !== device || stat.ino === 0n || stat.ctimeNs <= 0n || stat.isSymbolicLink()) return false;
  const entry = paths[index];
  if (entry.directory ? !stat.isDirectory() : !stat.isFile()) return false;
  const offset = index * fields.length;
  return fields.every((field, i) => stat[field] === versions[offset + i]);
}

port.on('message', () => {
  try {
    port.postMessage(paths.every((entry, i) => matches(lstatSync(entry.file, {bigint:true}), i)));
  } catch {
    // Inaccessible or missing entries invalidate this observation.
    port.postMessage(false);
  }
});

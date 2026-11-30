import {checkLargeSnapshot} from './snapshot-version-pool';
import type { BigIntStats } from 'node:fs';
import { lstat, statfs } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { isValidEntityId, isSha256 } from '../../shared/domain';
import { validAssetLocation } from './asset-location';
import type { ObjectReference } from './VaultStore';
import type { AssetDescriptor } from './AssetStore';

const driveProbes = new Map<string, Promise<boolean>>();
const MAX_OBJECT_BYTES = 16 * 1024 * 1024;
const VERSION_FIELDS = ['ino', 'size', 'ctimeNs', 'mtimeNs', 'mode', 'nlink'] as const;
const BYTES_PER_VERSION = VERSION_FIELDS.length * BigUint64Array.BYTES_PER_ELEMENT;
const MAX_VERSION_BYTES = 2 * 1024 * 1024;

async function canTrackChanges(root: string, device: bigint): Promise<boolean> {
  if (process.platform !== 'win32') {
    const type = (await statfs(root)).type;
    return [0xef53, 0x58465342, 0x9123683e, 0x4253584e].includes(type >>> 0);
  }
  const drive = path.parse(root).root;
  if (!/^[a-z]:[\\/]$/i.test(drive) || !process.env.SystemRoot) return false;
  if ((await lstat(drive, { bigint: true })).dev !== device) return false;
  const key = drive + device;
  let probe = driveProbes.get(key);
  if (!probe) {
    // DriveInfo is available to ordinary Windows users. Query once per volume;
    // removable, remote and unknown file systems retain full byte verification.
    const executable = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const command = "$ErrorActionPreference='Stop'; $v=[IO.DriveInfo]::new($env:PAPERBUS_VOLUME_ROOT); if ($v.DriveType -eq 'Fixed' -and $v.DriveFormat -eq 'NTFS') {exit 0}; exit 1";
    probe = new Promise<boolean>(resolve => execFile(executable,
      ['-NoProfile', '-NonInteractive', '-Command', command],
      { windowsHide: true, timeout: 3000, env: { ...process.env, PAPERBUS_VOLUME_ROOT: drive } },
      error => resolve(!error)));
    driveProbes.set(key, probe);
  }
  return probe;
}

type VersionPath = { file: string; directory: boolean };
export interface SnapshotFiles { paths: VersionPath[]; device: bigint }

export async function snapshotFiles(root: string, manifest: {
  objects: Record<string, ObjectReference>; assets: AssetDescriptor[];
}): Promise<SnapshotFiles | undefined> {
  const objects = Object.entries(manifest.objects);
  // Root, objects directory, entity directories and files, then any asset paths.
  const pathCount = 2 + 2 * objects.length + (manifest.assets.length ? 1 + manifest.assets.length : 0);
  if (objects.length === 0 || pathCount * BYTES_PER_VERSION > MAX_VERSION_BYTES) return;
  let bytes = 0;
  const dirs = new Set([root, path.join(root, 'objects')]);
  const files: string[] = [];
  for (const [id, ref] of objects) {
    if (!isValidEntityId(id) || !isSha256(ref.sha256) || !Number.isSafeInteger(ref.revision) ||
        ref.path !== 'objects/' + id + '/r' + ref.revision + '-' + ref.sha256 + '.json' ||
        !Number.isSafeInteger(ref.bytes) || ref.bytes < 0) return;
    bytes += ref.bytes;
    if (bytes > MAX_OBJECT_BYTES) return;
    dirs.add(path.join(root, 'objects', id));
    files.push(path.join(root, ref.path));
  }
  for (const asset of manifest.assets) {
    if (!validAssetLocation(asset.sha256, asset.stored_path)) return;
    dirs.add(path.join(root, 'assets'));
    files.push(path.join(root, asset.stored_path));
  }
  const {dev} = await lstat(root, {bigint:true});
  if (!dev || !await canTrackChanges(root, dev)) return;
  return {device:dev, paths:[...Array.from(dirs, file => ({file, directory:true})),
    ...files.map(file => ({file, directory:false}))]};
}

function usable(stat: BigIntStats, entry: VersionPath, device: bigint): boolean {
  return stat.dev === device && stat.ino !== 0n && stat.ctimeNs > 0n &&
    !stat.isSymbolicLink() && (entry.directory ? stat.isDirectory() : stat.isFile());
}

export type FileVersions = BigUint64Array;

// Inspect parent directories as well as files so replacing a parent or moving
// it to another volume invalidates the observation.
export async function checkVersions(files: SnapshotFiles, prior?: FileVersions): Promise<FileVersions | undefined> {
  const count = files.paths.length;
  if (count * BYTES_PER_VERSION > MAX_VERSION_BYTES ||
      (prior && prior.length !== count * VERSION_FIELDS.length)) return;
  if (prior) {
    const matched = await checkLargeSnapshot(files, prior, VERSION_FIELDS);
    if (matched !== null) return matched ? prior : undefined;
  }
  const result = prior ?? new BigUint64Array(count * VERSION_FIELDS.length);
  const width = 48;
  for (let i = 0; i < count; i += width) {
    const group = files.paths.slice(i, i + width);
    const stats = await Promise.all(group.map(entry => lstat(entry.file, {bigint: true})));
    for (let j = 0; j < stats.length; j++) {
      const stat = stats[j];
      if (!usable(stat, group[j], files.device)) return;
      const offset = (i + j) * VERSION_FIELDS.length;
      for (let k = 0; k < VERSION_FIELDS.length; k++) {
        const value = stat[VERSION_FIELDS[k]];
        if (!prior) result[offset + k] = value;
        // A value outside the representation must fall back to byte verification.
        if (result[offset + k] !== value) return;
      }
    }
  }
  return result;
}

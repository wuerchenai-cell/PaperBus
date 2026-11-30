import { lstat, mkdir, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { RepoRelativePath } from '../../shared/experiment-api';
import { checkedPath, digest, encode, StoreError } from '../store/storage-io';

export interface ApplyFilePlan {
  path: string;
  /** null 表示新增文件；非 null 为基准原字节。 */
  base: Buffer | null;
  post: Buffer;
}

export interface ApplyRecord {
  applyId: string;
  dir: string;
  backupDir: string;
  files: { path: string; preSha256: string | null; postSha256: string }[];
}

interface ApplyManifest {
  format: 'paperbus_experiment_apply';
  version: 1;
  taskId: string;
  returnId: string;
  at: string;
  files: { path: string; preSha256: string | null; postSha256: string; bytes: number }[];
}

/**
 * 只在应用拥有的隔离副本里落盘：`<vault>/experiments/<taskId>/work/<applyId>/`。
 * 用户原参考库永远不会被写入；这里没有 shell，也没有任意绝对路径。
 */
export class IsolatedApplyService {
  constructor(private readonly vaultRoot: string) {}

  private base(taskId: string, ...rest: string[]): Promise<string> {
    return checkedPath(this.vaultRoot, ['experiments', taskId, ...rest].join('/'));
  }

  async apply(input: { taskId: string; returnId: string; files: ApplyFilePlan[] }): Promise<ApplyRecord> {
    if (!input.files.length || input.files.length > 50) throw new StoreError('APPLY_FILE_COUNT_INVALID');
    const seen = new Set<string>();
    for (const file of input.files) {
      if (!RepoRelativePath.safeParse(file.path).success) throw new StoreError('APPLY_PATH_INVALID');
      if (seen.has(file.path)) throw new StoreError('APPLY_DUPLICATE_PATH');
      seen.add(file.path);
    }
    const applyId = 'ap_' + randomUUID().replace(/-/g, '');
    const stageDir = await this.base(input.taskId, 'staging-' + applyId);
    const workDir = await this.base(input.taskId, 'work', applyId);
    const backupDir = await this.base(input.taskId, 'backups', applyId);
    await mkdir(stageDir, { recursive: true });
    await mkdir(backupDir, { recursive: true });

    // 1) 全部先写进 stage，并逐文件核对目标摘要。
    for (const file of input.files) {
      if (digest(file.post) === (file.base ? digest(file.base) : '')) throw new StoreError('APPLY_NO_CHANGE');
      const target = path.join(stageDir, ...file.path.split('/'));
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, file.post);
      if (digest(await readFile(target)) !== digest(file.post)) throw new StoreError('APPLY_STAGE_WRITE_FAILED');
    }

    // 2) 备份原像（新增文件记录为空）。
    const manifest: ApplyManifest = { format: 'paperbus_experiment_apply', version: 1, taskId: input.taskId, returnId: input.returnId, at: new Date().toISOString(), files: [] };
    for (const file of input.files) {
      if (file.base) {
        const backup = path.join(backupDir, 'files', ...file.path.split('/'));
        await mkdir(path.dirname(backup), { recursive: true });
        await writeFile(backup, file.base);
        if (digest(await readFile(backup)) !== digest(file.base)) throw new StoreError('APPLY_BACKUP_FAILED');
      }
      manifest.files.push({ path: file.path, preSha256: file.base ? digest(file.base) : null, postSha256: digest(file.post), bytes: file.post.length });
    }
    await writeFile(path.join(backupDir, 'manifest.json'), encode(manifest));

    // 3) 提交：逐文件搬入工作副本；任何失败都回滚整个目录，绝不留半成品。
    await mkdir(workDir, { recursive: true });
    const moved: string[] = [];
    try {
      for (const file of input.files) {
        const from = path.join(stageDir, ...file.path.split('/'));
        const to = path.join(workDir, ...file.path.split('/'));
        await mkdir(path.dirname(to), { recursive: true });
        await rename(from, to);
        moved.push(to);
      }
      for (const file of input.files) {
        const to = path.join(workDir, ...file.path.split('/'));
        if (digest(await readFile(to)) !== digest(file.post)) throw new StoreError('APPLY_VERIFY_FAILED');
      }
    } catch (error) {
      await rm(workDir, { recursive: true, force: true });
      await rm(stageDir, { recursive: true, force: true });
      throw error instanceof StoreError ? error : new StoreError('APPLY_PARTIAL_ROLLED_BACK');
    }
    await rm(stageDir, { recursive: true, force: true });
    return { applyId, dir: workDir, backupDir, files: manifest.files.map(file => ({ path: file.path, preSha256: file.preSha256, postSha256: file.postSha256 })) };
  }

  async revert(input: { taskId: string; applyId: string; files: { path: string; preSha256: string | null; postSha256: string }[] }): Promise<{ reverted: string[] }> {
    const workDir = await this.base(input.taskId, 'work', input.applyId);
    const backupDir = await this.base(input.taskId, 'backups', input.applyId);
    const manifest = JSON.parse(await readFile(path.join(backupDir, 'manifest.json'), 'utf8')) as ApplyManifest;
    const reverted: string[] = [];
    for (const file of manifest.files) {
      const target = path.join(workDir, ...file.path.split('/'));
      const current = await readFile(target);
      if (digest(current) !== file.postSha256) throw new StoreError('APPLY_DRIFT');
      if (file.preSha256 === null) {
        await unlink(target);
        reverted.push(file.path);
        continue;
      }
      const original = await readFile(path.join(backupDir, 'files', ...file.path.split('/')));
      if (digest(original) !== file.preSha256) throw new StoreError('APPLY_BACKUP_CORRUPTED');
      await writeFile(target, original);
      if (digest(await readFile(target)) !== file.preSha256) throw new StoreError('APPLY_REVERT_FAILED');
      reverted.push(file.path);
    }
    await writeFile(path.join(backupDir, 'reverted.json'), encode({ at: new Date().toISOString(), files: reverted }));
    return { reverted };
  }

  /** 重开时用真实字节判定落地结果；不自动重放补丁。 */
  async reconcile(input: { taskId: string; applyId: string; files: { path: string; preSha256: string | null; postSha256: string }[] }): Promise<'applied' | 'reverted' | 'unknown'> {
    let workDir: string;
    try {
      workDir = await this.base(input.taskId, 'work', input.applyId);
      if (!(await lstat(workDir)).isDirectory()) return 'unknown';
    } catch {
      return 'unknown';
    }
    let allPost = true;
    let allPre = true;
    for (const file of input.files) {
      const target = path.join(workDir, ...file.path.split('/'));
      let current: Buffer | null = null;
      try {
        current = await readFile(target);
      } catch {
        current = null;
      }
      if (!current || digest(current) !== file.postSha256) allPost = false;
      if (file.preSha256 === null ? current !== null : !current || digest(current) !== file.preSha256) allPre = false;
    }
    if (allPost) return 'applied';
    if (allPre) return 'reverted';
    return 'unknown';
  }

  /** 隔离副本目录清单：只允许读取自己拥有的目录。 */
  async listWorkFiles(taskId: string, applyId: string): Promise<string[]> {
    const workDir = await this.base(taskId, 'work', applyId);
    const out: string[] = [];
    const walk = async (dir: string, prefix: string) => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const next = prefix ? prefix + '/' + entry.name : entry.name;
        if (entry.isDirectory()) await walk(path.join(dir, entry.name), next);
        else if (entry.isFile()) out.push(next);
      }
    };
    await walk(workDir, '');
    return out.sort();
  }
}

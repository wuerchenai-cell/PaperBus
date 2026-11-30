import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { RepoRelativePath, type RepoBaselineView, type RepoFileBinding, type RepoProblem } from '../../shared/experiment-api';
import { digest, StoreError } from '../store/storage-io';

const run = promisify(execFile);

/** 只读 git：不执行 hooks、不安装依赖、不写 index（GIT_OPTIONAL_LOCKS=0）、不交互。 */
async function git(root: string, args: string[], timeout = 15000): Promise<string> {
  const { stdout } = await run('git', ['-C', root, ...args], {
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: '',
      GIT_OPTIONAL_LOCKS: '0',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_PAGER: 'cat',
    },
  });
  return stdout;
}

const CREDENTIAL = /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|credentials(?:\.json)?|secrets?(?:\.json)?|.*\.(?:pem|key|pfx|p12|keystore))$/i;

export interface RepoRef {
  repoId: string;
  root: string;
  displayPath: string;
  commit: string;
  gitVersion: string;
}

export async function inspectRepo(root: string): Promise<RepoRef> {
  if (typeof root !== 'string' || !path.isAbsolute(root) || root.includes('\0')) throw new StoreError('REPO_PATH_INVALID');
  const resolved = path.resolve(root);
  const info = await lstat(resolved);
  if (info.isSymbolicLink()) throw new StoreError('REPO_LINK_NOT_ALLOWED');
  if (!info.isDirectory()) throw new StoreError('REPO_NOT_DIRECTORY');
  let toplevel: string;
  let commit: string;
  let gitVersion: string;
  try {
    toplevel = (await git(resolved, ['rev-parse', '--show-toplevel'])).trim();
    commit = (await git(resolved, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
    gitVersion = (await git(resolved, ['--version'])).trim();
  } catch {
    throw new StoreError('REPO_NOT_GIT');
  }
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new StoreError('REPO_COMMIT_INVALID');
  const realTop = await realpath(toplevel);
  const realRoot = await realpath(resolved);
  if (path.resolve(realTop).toLowerCase() !== path.resolve(realRoot).toLowerCase()) throw new StoreError('REPO_NOT_TOPLEVEL');
  return { repoId: 'repo_' + digest(realRoot.toLowerCase()).slice(0, 24), root: realRoot, displayPath: realRoot, commit, gitVersion };
}

interface TreeEntry {
  mode: string;
  type: string;
  sha: string;
}

async function readTree(root: string, commit: string, paths: string[]): Promise<Map<string, TreeEntry | string>> {
  const out = await git(root, ['ls-tree', '-z', commit, '--', ...paths]);
  const map = new Map<string, TreeEntry | string>();
  for (const record of out.split('\0')) {
    if (!record) continue;
    const tab = record.indexOf('\t');
    if (tab < 0) continue;
    const [mode, type, sha] = record.slice(0, tab).split(' ');
    map.set(record.slice(tab + 1), { mode, type, sha });
  }
  return map;
}

/** 逐级 lstat，任何一级是软链都拒绝；返回真实文件信息。 */
async function assertPlainFile(root: string, relative: string): Promise<{ bytes: number }> {
  const segments = relative.split('/');
  let cursor = root;
  for (let i = 0; i < segments.length; i += 1) {
    cursor = path.join(cursor, segments[i]);
    let info;
    try {
      info = await lstat(cursor);
    } catch {
      throw new StoreError('REPO_FILE_MISSING');
    }
    if (info.isSymbolicLink()) throw new StoreError('REPO_LINK_NOT_ALLOWED');
    if (i < segments.length - 1 && !info.isDirectory()) throw new StoreError('REPO_FILE_MISSING');
    if (i === segments.length - 1 && !info.isFile()) throw new StoreError('REPO_NOT_A_FILE');
  }
  return { bytes: (await lstat(cursor)).size };
}

export interface BoundBaseline extends RepoBaselineView {
  root: string;
  contents: Map<string, Buffer>;
}

/** 绑定基准：提交身份、真实文件原 SHA、软链/越界/凭据/二进制/超限逐项判定。 */
export async function bindBaseline(repo: RepoRef, paths: string[]): Promise<BoundBaseline> {
  const files: RepoFileBinding[] = [];
  const problems: RepoProblem[] = [];
  const dirty: string[] = [];
  const contents = new Map<string, Buffer>();
  const seen = new Set<string>();
  let total = 0;

  const accepted: string[] = [];
  for (const raw of paths) {
    const parsed = RepoRelativePath.safeParse(raw);
    if (!parsed.success) {
      problems.push({ path: String(raw).slice(0, 200), code: 'REPO_PATH_INVALID', detail: '只接受仓库内相对路径' });
      continue;
    }
    const value = parsed.data;
    if (seen.has(value)) {
      problems.push({ path: value, code: 'REPO_DUPLICATE_PATH', detail: '同一目标文件重复声明' });
      continue;
    }
    seen.add(value);
    if (CREDENTIAL.test(value.split('/').pop() ?? '')) {
      problems.push({ path: value, code: 'REPO_CREDENTIAL_FILE', detail: '凭据类文件不进入实验包' });
      continue;
    }
    try {
      const { bytes } = await assertPlainFile(repo.root, value);
      if (bytes > 2 * 1024 * 1024) {
        problems.push({ path: value, code: 'REPO_FILE_TOO_LARGE', detail: `${bytes} 字节超过单文件 2 MiB 上限` });
        continue;
      }
      if (total + bytes > 8 * 1024 * 1024) {
        problems.push({ path: value, code: 'REPO_TOTAL_TOO_LARGE', detail: '目标文件总量超过 8 MiB' });
        continue;
      }
      const content = await readFile(path.join(repo.root, ...value.split('/')));
      if (content.includes(0)) {
        problems.push({ path: value, code: 'REPO_BINARY_FILE', detail: '二进制内容不进入补丁通道' });
        continue;
      }
      contents.set(value, content);
      total += bytes;
      accepted.push(value);
      files.push({ path: value, blobSha1: '', sha256: digest(content), bytes });
    } catch (error) {
      const code = (error as StoreError).code ?? 'REPO_FILE_UNREADABLE';
      problems.push({ path: value, code, detail: code === 'REPO_LINK_NOT_ALLOWED' ? '软链不进入实验包' : '无法读取该文件' });
    }
  }

  if (accepted.length) {
    const tree = await readTree(repo.root, repo.commit, accepted);
    let hashOutput = '';
    try {
      hashOutput = await git(repo.root, ['hash-object', '--', ...accepted]);
    } catch {
      throw new StoreError('REPO_HASH_FAILED');
    }
    const hashes = hashOutput.split('\n').map(line => line.trim()).filter(Boolean);
    accepted.forEach((value, index) => {
      const entry = tree.get(value);
      const binding = files.find(file => file.path === value);
      if (!binding) return;
      if (!entry || typeof entry === 'string') {
        problems.push({ path: value, code: 'REPO_NOT_IN_COMMIT', detail: '该提交中不存在此文件' });
        return;
      }
      if (entry.type !== 'blob' || entry.mode === '120000' || entry.mode === '160000') {
        problems.push({ path: value, code: 'REPO_MODE_UNSUPPORTED', detail: `mode ${entry.mode} 不是普通文本文件` });
        return;
      }
      binding.blobSha1 = entry.sha;
      if (hashes[index] && hashes[index] !== entry.sha) dirty.push(value);
    });
  }

  return {
    repoId: repo.repoId,
    root: repo.root,
    displayPath: repo.displayPath,
    commit: repo.commit,
    gitVersion: repo.gitVersion,
    files: files.filter(file => file.blobSha1),
    problems,
    dirty,
    contents,
  };
}

/** 应用前复核：仓库仍在、提交未变、目标文件未被用户改动。 */
export async function verifyBaselineUnchanged(baseline: { root: string; commit: string; files: RepoFileBinding[] }): Promise<{ ok: boolean; code: string; detail: string }> {
  try {
    const info = await lstat(baseline.root);
    if (!info.isDirectory() || info.isSymbolicLink()) return { ok: false, code: 'BASELINE_REPO_MISSING', detail: '基准仓库已不可用' };
    const commit = (await git(baseline.root, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
    if (commit !== baseline.commit) return { ok: false, code: 'BASELINE_COMMIT_CHANGED', detail: '仓库 HEAD 已变化，需重新绑定基准' };
  } catch {
    return { ok: false, code: 'BASELINE_REPO_MISSING', detail: '基准仓库已不可用或不是 git 仓库' };
  }
  for (const file of baseline.files) {
    try {
      const content = await readFile(path.join(baseline.root, ...file.path.split('/')));
      if (digest(content) !== file.sha256) return { ok: false, code: 'BASELINE_FILE_CHANGED', detail: `${file.path} 已被改动` };
    } catch {
      return { ok: false, code: 'BASELINE_FILE_CHANGED', detail: `${file.path} 已不可读` };
    }
  }
  return { ok: true, code: '', detail: '' };
}

/** 隔离副本读取：应用前从基准仓库再取一次真实字节并核对 SHA。 */
export async function readBaselineFile(baseline: { root: string }, file: RepoFileBinding): Promise<Buffer> {
  const content = await readFile(path.join(baseline.root, ...file.path.split('/')));
  if (content.length !== file.bytes || digest(content) !== file.sha256) throw new StoreError('BASELINE_FILE_CHANGED');
  return content;
}

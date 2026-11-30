/**
 * 统一 diff 只当数据解析：不调用 git apply、不拼 shell、不执行任何外部程序。
 * 只支持文本文件的 modify / add；其余操作（删除、重命名、模式变更、软链、子模块、二进制）
 * 明确拒绝，而不是“显示出来就算可应用”。
 */

export interface PatchHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
  oldNoNewline: boolean;
  newNoNewline: boolean;
}

export interface ParsedPatchFile {
  path: string | null;
  operation: 'modify' | 'add' | 'delete' | 'unsupported';
  hunks: PatchHunk[];
  problems: string[];
}

export interface ParsedPatch {
  files: ParsedPatchFile[];
  problems: string[];
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function cleanPath(raw: string): { path: string | null; problem: string | null } {
  let value = raw.trim();
  if (value === '/dev/null') return { path: null, problem: null };
  if (value.startsWith('"') || value.endsWith('"')) return { path: null, problem: 'PATCH_QUOTED_PATH' };
  if (value.includes('\t')) value = value.slice(0, value.indexOf('\t'));
  if (/^[A-Za-z]:/.test(value) || value.startsWith('/') || value.startsWith('\\')) return { path: null, problem: 'PATCH_ABSOLUTE_PATH' };
  if (value.startsWith('a/') || value.startsWith('b/')) value = value.slice(2);
  if (value.includes('\\')) return { path: null, problem: 'PATCH_BACKSLASH_PATH' };
  const segments = value.split('/');
  if (!value || segments.some(segment => segment === '' || segment === '.' || segment === '..')) return { path: null, problem: 'PATCH_PATH_TRAVERSAL' };
  if (segments[0].toLowerCase() === '.git') return { path: null, problem: 'PATCH_GIT_INTERNALS' };
  if (value.length > 400) return { path: null, problem: 'PATCH_PATH_TOO_LONG' };
  return { path: value, problem: null };
}

const blank = (): ParsedPatchFile => ({ path: null, operation: 'modify', hunks: [], problems: [] });

export function parseUnifiedDiff(text: string): ParsedPatch {
  const problems: string[] = [];
  if (typeof text !== 'string' || !text.length) return { files: [], problems: ['PATCH_EMPTY'] };
  if (Buffer.byteLength(text) > 400 * 1024) return { files: [], problems: ['PATCH_TOO_LARGE'] };
  const lines = text.split('\n').map(line => (line.endsWith('\r') ? line.slice(0, -1) : line));
  const files: ParsedPatchFile[] = [];
  let sourcePath: string | null = null;
  let sourceSeen = false;
  let targetPath: string | null = null;
  let declaredMode: 'modify' | 'add' | 'delete' | null = null;
  let open = false;

  const reset = () => {
    sourcePath = null;
    sourceSeen = false;
    targetPath = null;
    declaredMode = null;
  };
  const begin = (): ParsedPatchFile => {
    if (!open) {
      files.push(blank());
      reset();
      open = true;
    }
    return files[files.length - 1];
  };
  const next = (): ParsedPatchFile => {
    files.push(blank());
    reset();
    open = true;
    return files[files.length - 1];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.startsWith('diff --git ')) {
      const file = next();
      const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      if (!match) file.problems.push('PATCH_HEADER_UNSUPPORTED');
      else {
        const left = cleanPath(match[1]);
        const right = cleanPath(match[2]);
        if (left.problem) file.problems.push(left.problem);
        if (right.problem) file.problems.push(right.problem);
        if (left.path && right.path && left.path !== right.path) file.problems.push('PATCH_RENAME_UNSUPPORTED');
        sourcePath = left.path;
        targetPath = right.path;
      }
      continue;
    }
    if (line.startsWith('GIT binary patch') || line.startsWith('Binary files ')) {
      begin().problems.push('PATCH_BINARY_UNSUPPORTED');
      continue;
    }
    if (line.startsWith('rename from ') || line.startsWith('rename to ') || line.startsWith('copy from ') || line.startsWith('copy to ') || line.startsWith('similarity index')) {
      begin().problems.push('PATCH_RENAME_UNSUPPORTED');
      continue;
    }
    if (line.startsWith('old mode ') || line.startsWith('new mode ')) {
      begin().problems.push('PATCH_MODE_CHANGE_UNSUPPORTED');
      continue;
    }
    if (line.startsWith('deleted file mode ')) {
      begin();
      declaredMode = 'delete';
      continue;
    }
    if (line.startsWith('new file mode ')) {
      const file = begin();
      if (!/^new file mode 100644$/.test(line)) file.problems.push('PATCH_MODE_UNSUPPORTED');
      declaredMode = 'add';
      continue;
    }
    if (line.startsWith('--- ')) {
      const file = begin();
      const cleaned = cleanPath(line.slice(4));
      if (cleaned.problem) file.problems.push(cleaned.problem);
      sourcePath = cleaned.path;
      sourceSeen = true;
      continue;
    }
    if (line.startsWith('+++ ')) {
      const file = begin();
      const cleaned = cleanPath(line.slice(4));
      if (cleaned.problem) file.problems.push(cleaned.problem);
      targetPath = cleaned.path;
      continue;
    }
    const header = HUNK.exec(line);
    if (header) {
      const file = begin();
      const hunk: PatchHunk = {
        oldStart: Number(header[1]),
        oldLines: header[2] === undefined ? 1 : Number(header[2]),
        newStart: Number(header[3]),
        newLines: header[4] === undefined ? 1 : Number(header[4]),
        lines: [],
        oldNoNewline: false,
        newNoNewline: false,
      };
      let oldCount = 0;
      let newCount = 0;
      let j = i + 1;
      for (; j < lines.length; j += 1) {
        const body = lines[j];
        if (HUNK.test(body) || body.startsWith('diff --git ') || body.startsWith('--- ') || body.startsWith('+++ ')) break;
        if (body.startsWith('\\')) {
          const previous = hunk.lines[hunk.lines.length - 1];
          if (!previous) file.problems.push('PATCH_MALFORMED_HUNK');
          else if (previous.startsWith('-') || previous.startsWith(' ')) hunk.oldNoNewline = true;
          if (previous && (previous.startsWith('+') || previous.startsWith(' '))) hunk.newNoNewline = true;
          continue;
        }
        if (body === '') {
          if (oldCount >= hunk.oldLines && newCount >= hunk.newLines) break;
          hunk.lines.push(' ');
          oldCount += 1;
          newCount += 1;
          continue;
        }
        const prefix = body[0];
        if (prefix !== ' ' && prefix !== '+' && prefix !== '-') {
          file.problems.push('PATCH_MALFORMED_HUNK');
          break;
        }
        hunk.lines.push(body);
        if (prefix !== '+') oldCount += 1;
        if (prefix !== '-') newCount += 1;
      }
      if (oldCount !== hunk.oldLines || newCount !== hunk.newLines) file.problems.push('PATCH_HUNK_COUNT_MISMATCH');
      file.hunks.push(hunk);
      i = j - 1;
      continue;
    }
    if (line.startsWith('index ') || line === '') continue;
    if (open && files[files.length - 1].hunks.length === 0) {
      if (!/^(?:old|new|deleted|new file) /.test(line.trim()) && line.trim()) files[files.length - 1].problems.push('PATCH_HEADER_UNSUPPORTED');
    }
  }

  const out: ParsedPatchFile[] = files.map(file => {
    const problemsOfFile = [...file.problems];
    let operation: ParsedPatchFile['operation'] = declaredMode ?? 'modify';
    if (sourceSeen && sourcePath === null) operation = 'add';
    if (declaredMode === 'delete') operation = 'delete';
    if (targetPath === null) problemsOfFile.push('PATCH_TARGET_PATH_MISSING');
    if (targetPath && sourceSeen && sourcePath && targetPath !== sourcePath) problemsOfFile.push('PATCH_RENAME_UNSUPPORTED');
    if (operation === 'add' && file.hunks.some(hunk => hunk.oldLines !== 0)) problemsOfFile.push('PATCH_ADD_WITH_OLD_CONTENT');
    if (operation === 'delete') problemsOfFile.push('PATCH_DELETE_UNSUPPORTED');
    if (!file.hunks.length) problemsOfFile.push('PATCH_NO_HUNKS');
    return { path: targetPath, operation, hunks: file.hunks, problems: [...new Set(problemsOfFile)] };
  });
  if (!out.length) problems.push('PATCH_NO_FILES');
  return { files: out, problems };
}

export interface ApplyResult {
  ok: boolean;
  text: string;
  reasons: string[];
}

function splitLines(text: string): string[] {
  if (text === '') return [];
  const parts = text.split('\n');
  if (parts[parts.length - 1] === '') parts.pop();
  return parts;
}

export function applyHunks(base: string | null, parsed: ParsedPatchFile): ApplyResult {
  const reasons = [...parsed.problems];
  if (reasons.length) return { ok: false, text: '', reasons };
  if (parsed.operation === 'add') {
    if (base !== null) return { ok: false, text: '', reasons: ['PATCH_ADD_EXISTING_FILE'] };
    const hunk = parsed.hunks[0];
    if (parsed.hunks.length !== 1 || hunk.oldLines !== 0) return { ok: false, text: '', reasons: ['PATCH_ADD_SHAPE_INVALID'] };
    const added = hunk.lines.filter(line => line.startsWith('+')).map(line => line.slice(1));
    if (added.length !== hunk.newLines) return { ok: false, text: '', reasons: ['PATCH_ADD_COUNT_MISMATCH'] };
    const text = added.join('\n') + (hunk.newNoNewline ? '' : '\n');
    return { ok: true, text, reasons: [] };
  }
  if (base === null) return { ok: false, text: '', reasons: ['PATCH_BASE_MISSING'] };
  const lines = splitLines(base);
  const trailingNewline = base.endsWith('\n');
  const out: string[] = [];
  let cursor = 0;
  for (const hunk of parsed.hunks) {
    const target = hunk.oldLines === 0 ? hunk.oldStart : hunk.oldStart - 1;
    if (target < cursor || target > lines.length) return { ok: false, text: '', reasons: ['PATCH_HUNK_OVERLAP'] };
    for (let i = cursor; i < target; i++) out.push(lines[i]);
    cursor = target;
    for (const raw of hunk.lines) {
      const prefix = raw[0];
      const body = raw.slice(1);
      if (prefix === ' ' || prefix === '-') {
        if (cursor >= lines.length || lines[cursor] !== body) return { ok: false, text: '', reasons: ['PATCH_BASE_MISMATCH'] };
        cursor += 1;
      }
      if (prefix === ' ' || prefix === '+') out.push(body);
    }
  }
  for (let i = cursor; i < lines.length; i++) out.push(lines[i]);
  const last = parsed.hunks[parsed.hunks.length - 1];
  const keepNewline = trailingNewline && !last.newNoNewline;
  const text = out.join('\n') + (keepNewline ? '\n' : '');
  return { ok: true, text, reasons: [] };
}

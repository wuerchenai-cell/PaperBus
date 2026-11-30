import { experimentRelative, readExplicitEvidence } from './ExperimentArchive';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { digest } from '../store/storage-io';
import type { EvidenceLevel, PreviewRun } from '../../shared/experiment-api';

export interface RawEvidence {
  kind: 'log' | 'result_file' | 'stdout';
  path: string;
  sha256: string;
  bytes: number;
}

export interface EvidenceVerdict {
  verified: boolean;
  problems: string[];
  resolved: string[];
}

const MAX_EVIDENCE = 32 * 1024 * 1024;

function safeRelative(value: string): boolean {
  if (!value || value.includes('\\') || value.includes('\0')) return false;
  if (/^[A-Za-z]:/.test(value) || value.startsWith('/')) return false;
  return value.split('/').every(segment => segment !== '' && segment !== '.' && segment !== '..');
}

/**
 * 结果证据必须真实存在于返回包目录内、逐字节匹配声明摘要。
 * 不存在“Agent 说运行成功”这种结论：没有证据文件就只有外部声明等级。
 */
export async function verifyEvidenceFiles(baseDir: string, evidence: RawEvidence[]): Promise<EvidenceVerdict> {
  const problems: string[] = [];
  const resolved: string[] = [];
  for (const entry of evidence) {
    if (!experimentRelative(entry.path)) {
      problems.push(`EVIDENCE_PATH_INVALID:${entry.path.slice(0, 80)}`);
      continue;
    }
    const target = path.join(baseDir, ...entry.path.split('/'));
    let info;
    try {
      info = await lstat(target);
    } catch {
      problems.push(`EVIDENCE_MISSING:${entry.path}`);
      continue;
    }
    if (info.isSymbolicLink() || !info.isFile()) {
      problems.push(`EVIDENCE_NOT_A_FILE:${entry.path}`);
      continue;
    }
    if (info.size > MAX_EVIDENCE) {
      problems.push(`EVIDENCE_TOO_LARGE:${entry.path}`);
      continue;
    }
    let content: Buffer;
    try { content = await readExplicitEvidence(baseDir, entry.path, entry.bytes, entry.sha256); } catch (error) {
      const code = (error as Error).message;
      problems.push(code.includes('LINK') ? 'EVIDENCE_PATH_INVALID:' + entry.path : info.size !== entry.bytes ? 'EVIDENCE_SIZE_MISMATCH:' + entry.path : 'EVIDENCE_SHA_MISMATCH:' + entry.path);
      continue;
    }
    if (content.length !== entry.bytes) {
      problems.push(`EVIDENCE_SIZE_MISMATCH:${entry.path}`);
      continue;
    }
    if (digest(content) !== entry.sha256) {
      problems.push(`EVIDENCE_SHA_MISMATCH:${entry.path}`);
      continue;
    }
    resolved.push(entry.path);
  }
  return { verified: problems.length === 0, problems, resolved };
}

export function deriveEvidenceLevel(input: { status: 'succeeded' | 'failed' | 'cancelled' | 'not_run'; evidenceCount: number; evidenceVerified: boolean }): EvidenceLevel {
  if (input.status === 'not_run') return 'not_run';
  if (!input.evidenceCount) return 'external_claimed';
  if (!input.evidenceVerified) return 'external_claimed';
  // 本机从未执行外部代码：最高只到“外部证据已核验”，绝不自称 local_executed。
  return 'external_evidence_verified';
}

export interface CriteriaCheck {
  warnings: string[];
  comparisons: { criterionId: string; variantId: string; value: number; threshold: number | null; verdict: 'meets' | 'worse' | 'unknown' }[];
}

/** 更差变体照常保留，只标注，不淘汰、不改写。 */
export function compareCriteria(
  runs: PreviewRun[],
  criteria: { id: string; direction: 'higher_better' | 'lower_better' | 'exact'; threshold: number | null }[],
): CriteriaCheck {
  const warnings: string[] = [];
  const comparisons: CriteriaCheck['comparisons'] = [];
  for (const run of runs) {
    for (const metric of run.metrics) {
      const criterion = criteria.find(item => item.id === metric.criterionId);
      if (!criterion) {
        warnings.push(`UNKNOWN_CRITERION:${metric.criterionId}`);
        continue;
      }
      if (criterion.threshold === null) {
        comparisons.push({ criterionId: criterion.id, variantId: run.variantId, value: metric.value, threshold: null, verdict: 'unknown' });
        continue;
      }
      const meets =
        criterion.direction === 'higher_better'
          ? metric.value >= criterion.threshold
          : criterion.direction === 'lower_better'
            ? metric.value <= criterion.threshold
            : metric.value === criterion.threshold;
      if (!meets) warnings.push(`WORSE_VARIANT:${run.variantId}:${criterion.id}`);
      comparisons.push({ criterionId: criterion.id, variantId: run.variantId, value: metric.value, threshold: criterion.threshold, verdict: meets ? 'meets' : 'worse' });
    }
    for (const criterion of criteria) {
      if (!run.metrics.some(metric => metric.criterionId === criterion.id)) warnings.push(`MISSING_METRIC:${run.variantId}:${criterion.id}`);
    }
  }
  return { warnings, comparisons };
}

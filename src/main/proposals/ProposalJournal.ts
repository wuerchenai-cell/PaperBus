/**
 * 提案日志：可恢复的协作状态。
 *
 * 只存任务快照、候选（含候选原文）与已采用/已拒绝的决定；**规范正文只经 CommandService 写入**，
 * 本文件任何情况下都不改实体。日志缺失时视为空库，其余读取错误照常上抛。
 */
import { readFile } from 'node:fs/promises';
import type { VaultStore } from '../store/VaultStore';
import { atomic, checkedPath, encode, StoreError } from '../store/storage-io';
import {
  MAX_JOURNAL_BYTES,
  PROPOSAL_JOURNAL_FORMAT,
  ProposalJournalSchema,
  type ProposalJournal,
} from '../../shared/proposal-api';

export const PROPOSAL_JOURNAL_PATH = 'proposals/journal.json';

export function emptyProposalJournal(): ProposalJournal {
  return { format: PROPOSAL_JOURNAL_FORMAT, version: 1, tasks: [], candidates: [], applications: [] };
}

export async function readProposalJournal(vault: VaultStore): Promise<ProposalJournal> {
  let raw: string;
  try {
    raw = (await readFile(await checkedPath(vault.root, PROPOSAL_JOURNAL_PATH))).toString('utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyProposalJournal();
    throw error;
  }
  if (Buffer.byteLength(raw) > MAX_JOURNAL_BYTES) throw new StoreError('PROPOSAL_JOURNAL_LIMIT');
  return ProposalJournalSchema.parse(JSON.parse(raw));
}

export async function writeProposalJournal(vault: VaultStore, journal: ProposalJournal): Promise<void> {
  const serialized = encode(ProposalJournalSchema.parse(journal));
  if (Buffer.byteLength(serialized) > MAX_JOURNAL_BYTES) throw new StoreError('PROPOSAL_JOURNAL_LIMIT');
  await atomic(vault.root, PROPOSAL_JOURNAL_PATH, serialized, { windowsRenameRetries: 5 });
}

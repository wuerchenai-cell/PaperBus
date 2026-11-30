/** 轨道 Z 符号、公式与复习表单恢复主进程存储（2026-10-25）。
 * 独立于 VaultStore canonical HEAD，存储于 drafts/symbol-recovery-journal.json；
 * 支持 generation CAS、幂等键防重放、原子文件写入与未来格式只读保留。 */
import { z } from 'zod';
import { readFile } from 'node:fs/promises';
import { VaultStore } from '../store/VaultStore';
import { atomic, checkedPath, digest, encode, StoreError } from '../store/storage-io';
import { assertJson, IdSchema } from '../../shared/workspace';
import {
  SymbolRecoveryEntrySchema,
  SymbolRecoveryActionSchema,
  type SymbolRecoveryEntry,
  type SymbolRecoveryResult,
  type SymbolRecoveryAction
} from '../../shared/symbol-recovery-api';

const FILE = 'drafts/symbol-recovery-journal.json';
const MAX_BYTES = 16 * 1024 * 1024;
const generation = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 2);
const positive = generation.refine(n => n > 0);

const JournalSchema = z.object({
  format: z.literal(1),
  revision: positive,
  entries: z.array(SymbolRecoveryEntrySchema).max(64),
  versions: z.array(z.object({
    viewId: z.string().min(1).max(200),
    generation: positive
  }).strict()).max(1024),
  applied: z.array(z.object({
    requestId: IdSchema,
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    generation: positive
  }).strict()).max(256)
}).strict();
type JournalData = z.infer<typeof JournalSchema>;

const emptyJournal = (): JournalData => ({
  format: 1,
  revision: 1,
  entries: [],
  versions: [],
  applied: []
});

const canonicalSort = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonicalSort)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, x]) => [k, canonicalSort(x)])
        )
      : v;

function validateJournal(raw: unknown): JournalData {
  assertJson(raw);
  const r = JournalSchema.parse(raw);
  const viewKeys = new Map(r.versions.map(v => [v.viewId, v.generation]));
  if (viewKeys.size !== r.versions.length) {
    throw new StoreError('SYMBOL_RECOVERY_DUPLICATE_VERSION');
  }
  if (new Set(r.entries.map(e => e.record.viewId)).size !== r.entries.length) {
    throw new StoreError('SYMBOL_RECOVERY_DUPLICATE_ENTRY');
  }
  if (new Set(r.applied.map(e => e.requestId)).size !== r.applied.length) {
    throw new StoreError('SYMBOL_RECOVERY_DUPLICATE_APPLIED');
  }
  for (const e of r.entries) {
    if (viewKeys.get(e.record.viewId) !== e.generation) {
      throw new StoreError('SYMBOL_RECOVERY_GENERATION_MISMATCH');
    }
  }
  return r;
}

const buildPayload = (r: JournalData) => ({
  entries: structuredClone(r.entries),
  versions: structuredClone(r.versions)
});

const makeFailure = (e: unknown): SymbolRecoveryResult => ({
  status: 'error',
  entries: [],
  versions: [],
  persisted: false,
  code: (e as { code?: string })?.code ?? 'SYMBOL_RECOVERY_IO_OR_FORMAT',
  message: '符号表单恢复日记写入未确认。原输入与恢复文件保持，请明确重试。'
});

export class SymbolRecoveryStore {
  private constructor(private readonly vault: VaultStore) {}

  static async open(root: string) {
    return new SymbolRecoveryStore(await VaultStore.openExisting(root));
  }

  get root(): string {
    return this.vault.root;
  }

  private async read(): Promise<{ journal: JournalData | null; persisted: boolean; future: boolean }> {
    let bytes: Buffer;
    try {
      bytes = await readFile(await checkedPath(this.vault.root, FILE));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
        return { journal: emptyJournal(), persisted: false, future: false };
      }
      throw e;
    }
    if (bytes.length > MAX_BYTES) {
      throw new StoreError('SYMBOL_RECOVERY_LIMIT_EXCEEDED');
    }
    const raw = JSON.parse(bytes.toString('utf8'));
    assertJson(raw);
    if (raw && typeof raw === 'object' && Number.isInteger((raw as any).format) && (raw as any).format > 1) {
      return { journal: null, persisted: true, future: true };
    }
    return { journal: validateJournal(raw), persisted: true, future: false };
  }

  async load(): Promise<SymbolRecoveryResult> {
    try {
      const r = await this.read();
      if (r.future) {
        return {
          status: 'read_only',
          entries: [],
          versions: [],
          persisted: true,
          code: 'FUTURE_SYMBOL_RECOVERY',
          message: '符号表单恢复日记来自更新版本，原文件只读保留。'
        };
      }
      return {
        status: 'ready',
        ...buildPayload(r.journal!),
        persisted: r.persisted
      };
    } catch (e) {
      return makeFailure(e);
    }
  }

  async commit(raw: unknown): Promise<SymbolRecoveryResult> {
    try {
      assertJson(raw);
      const action = SymbolRecoveryActionSchema.parse(raw);
      if (Buffer.byteLength(encode(action), 'utf8') > 2 * 1024 * 1024) {
        throw new StoreError('SYMBOL_RECOVERY_PAYLOAD_LIMIT');
      }
      const fingerprint = digest(encode(canonicalSort(action)));

      return await this.vault.withWriter(async () => {
        const r = await this.read();
        if (r.future) {
          return {
            status: 'read_only',
            entries: [],
            versions: [],
            persisted: true,
            code: 'FUTURE_SYMBOL_RECOVERY',
            message: '符号表单恢复日记只读，原文件保持。'
          };
        }
        const j = r.journal!;
        const oldApplied = j.applied.find(a => a.requestId === action.requestId);
        if (oldApplied) {
          if (oldApplied.fingerprint === fingerprint) {
            return {
              status: 'saved',
              ...buildPayload(j),
              persisted: true,
              generation: oldApplied.generation,
              replayed: true
            };
          }
          return {
            status: 'conflict',
            ...buildPayload(j),
            persisted: r.persisted,
            code: 'SYMBOL_RECOVERY_REQUEST_REUSE',
            message: '此恢复请求已用于不同输入，未覆盖原稿。'
          };
        }

        const currentGen = j.versions.find(v => v.viewId === action.viewId)?.generation ?? 0;
        if (currentGen !== action.expectedGeneration) {
          return {
            status: 'conflict',
            ...buildPayload(j),
            persisted: r.persisted,
            code: 'STALE_SYMBOL_RECOVERY',
            message: '已有更新的符号恢复稿，未覆盖或清理它。'
          };
        }

        if (action.action === 'remove' && !j.entries.some(e => e.record.viewId === action.viewId)) {
          return {
            status: 'conflict',
            ...buildPayload(j),
            persisted: r.persisted,
            code: 'SYMBOL_RECOVERY_ABSENT',
            message: '此代次恢复稿已不存在。'
          };
        }

        const nextGeneration = currentGen + 1;
        let nextEntries: SymbolRecoveryEntry[] = [];

        if (action.action === 'put') {
          nextEntries = [
            ...j.entries.filter(e => e.record.viewId !== action.viewId),
            { record: action.record, generation: nextGeneration }
          ];
        } else if (action.action === 'remove') {
          nextEntries = j.entries.filter(e => e.record.viewId !== action.viewId);
        } else if (action.action === 'clear_pending') {
          nextEntries = j.entries.map(e => {
            if (e.record.viewId === action.viewId) {
              return {
                ...e,
                generation: nextGeneration,
                record: {
                  ...e.record,
                  pendingAction: null,
                  status: 'draft' as const
                }
              };
            }
            return e;
          });
        }

        const nextVersions = [
          ...j.versions.filter(v => v.viewId !== action.viewId),
          { viewId: action.viewId, generation: nextGeneration }
        ];

        const nextApplied = [
          ...j.applied,
          { requestId: action.requestId, fingerprint, generation: nextGeneration }
        ].slice(-256);

        const nextJournal: JournalData = {
          format: 1,
          revision: j.revision + 1,
          entries: nextEntries,
          versions: nextVersions,
          applied: nextApplied
        };

        validateJournal(nextJournal);
        const bytes = encode(nextJournal);
        if (Buffer.byteLength(bytes, 'utf8') > MAX_BYTES) {
          throw new StoreError('SYMBOL_RECOVERY_LIMIT_EXCEEDED');
        }
        await atomic(this.vault.root, FILE, bytes, { windowsRenameRetries: 5 });
        return {
          status: 'saved',
          ...buildPayload(nextJournal),
          persisted: true,
          generation: nextGeneration
        };
      });
    } catch (e) {
      return makeFailure(e);
    }
  }
}

export { validateJournal as validateSymbolRecoveryJournal };
export const SYMBOL_RECOVERY_JOURNAL_FILE = FILE;

import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { VaultStore } from '../store/VaultStore';
import { atomic, checkedPath, digest, encode } from '../store/storage-io';
import { assertJson, IdSchema } from '../../shared/workspace';
import { ResearchRecoveryIdentitySchema, ResearchRecoveryRecordSchema, researchRecoveryKey, type ResearchRecoveryMutation, type ResearchRecoveryResult } from '../../shared/research-recovery-api';
const FILE = 'drafts/research-drafts.json', MAX_BYTES = 16 * 1024 * 1024;
const generation = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1), positive = generation.refine(n => n > 0);
const Request = z.discriminatedUnion('action', [z.object({ action: z.literal('put'), record: ResearchRecoveryRecordSchema, expectedGeneration: generation, requestId: IdSchema }).strict(), z.object({ action: z.literal('remove'), identity: ResearchRecoveryIdentitySchema, expectedGeneration: generation, requestId: IdSchema }).strict()]);
const Journal = z.object({ format: z.literal(1), revision: positive, entries: z.array(z.object({ record: ResearchRecoveryRecordSchema, generation: positive }).strict()).max(1000), versions: z.array(z.object({ identity: ResearchRecoveryIdentitySchema, generation: positive }).strict()).max(4000), applied: z.array(z.object({ requestId: IdSchema, fingerprint: z.string().regex(/^[a-f0-9]{64}$/), generation: positive }).strict()).max(256) }).strict();
type JournalData = Omit<z.infer<typeof Journal>, 'entries'> & {
    entries: import('../../shared/research-recovery-api').ResearchRecoveryEntry[];
};
const empty = (): JournalData => ({ format: 1, revision: 1, entries: [], versions: [], applied: [] });
function canonical(v: unknown): unknown { return Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, canonical(x)])) : v; }
function validate(raw: unknown): JournalData { assertJson(raw); Journal.parse(raw); const j = raw as JournalData, keys = new Map(j.versions.map(v => [researchRecoveryKey(v.identity), v.generation])); if (keys.size !== j.versions.length || new Set(j.entries.map(e => researchRecoveryKey(e.record.identity))).size !== j.entries.length || new Set(j.applied.map(a => a.requestId)).size !== j.applied.length)
    throw Error('DUPLICATE_RECOVERY_IDENTITY'); for (const e of j.entries)
    if (keys.get(researchRecoveryKey(e.record.identity)) !== e.generation)
        throw Error('RECOVERY_GENERATION_MISMATCH'); return j; }
function payload(j: JournalData) { return { entries: structuredClone(j.entries), versions: structuredClone(j.versions) }; }
// Read-only inspectors reuse the exact storage validator; no second recovery format.
export {validate as validateResearchRecoveryJournal};
export const RESEARCH_RECOVERY_FILE = FILE;
/** Backup validates the same journal, retaining future bytes without interpreting them. */
export function validateResearchRecoveryPackage(bytes: Buffer): number {
    if (bytes.length > MAX_BYTES) throw Error('RECOVERY_JOURNAL_TOO_LARGE');
    const raw = JSON.parse(bytes.toString('utf8')); assertJson(raw);
    if (raw && typeof raw === 'object' && Number.isInteger(raw.format) && raw.format > 1) return 0;
    return validate(raw).entries.length;
}
const failure = (error: unknown): ResearchRecoveryResult => ({ status: 'error', entries: [], versions: [], persisted: false, code: String((error as {
        code?: string;
    })?.code ?? 'RESEARCH_RECOVERY_IO_OR_FORMAT_ERROR'), message: '恢复日记无法读取或写入，原文件与本地输入保持；请核对文件访问后重试。' });
/** Recovery-only storage. Never creates a canonical entity or advances HEAD. */
export class ResearchRecoveryStore {
    private constructor(private readonly vault: VaultStore) { }
    static async open(root: string): Promise<ResearchRecoveryStore> { return new ResearchRecoveryStore(await VaultStore.open(root)); }
    private async read(): Promise<{
        journal: JournalData | null;
        persisted: boolean;
        future: boolean;
    }> { let bytes: Buffer; try {
        bytes = await readFile(await checkedPath(this.vault.root, FILE));
    }
    catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT')
            return { journal: empty(), persisted: false, future: false };
        throw e;
    } if (bytes.length > MAX_BYTES)
        throw Error('RECOVERY_JOURNAL_TOO_LARGE'); const raw = JSON.parse(bytes.toString('utf8')); assertJson(raw); if (raw && typeof raw === 'object' && Number.isInteger(raw.format) && raw.format > 1)
        return { journal: null, persisted: true, future: true }; return { journal: validate(raw), persisted: true, future: false }; }
    async load(): Promise<ResearchRecoveryResult> { try {
        const r = await this.read();
        return r.future ? { status: 'read_only', entries: [], versions: [], persisted: true, code: 'FUTURE_RECOVERY_FORMAT', message: '此恢复日记来自更新版本，原文件只读保留。' } : { status: 'ready', ...payload(r.journal!), persisted: r.persisted };
    }
    catch (e) {
        return failure(e);
    } }
    async commit(raw: ResearchRecoveryMutation): Promise<ResearchRecoveryResult> {
        try {
            assertJson(raw);
            Request.parse(raw);
            if (Buffer.byteLength(encode(raw)) > 2 * 1024 * 1024)
                throw Error('RECOVERY_REQUEST_TOO_LARGE');
            const request = structuredClone(raw), fingerprint = digest(encode(canonical(request)));
            return await this.vault.withWriter(async () => {
                const read = await this.read();
                if (read.future)
                    return { status: 'read_only', entries: [], versions: [], persisted: true, code: 'FUTURE_RECOVERY_FORMAT', message: '此恢复日记只读，原文件保持。' };
                const j = read.journal!, known = j.applied.find(a => a.requestId === request.requestId);
                if (known)
                    return known.fingerprint === fingerprint ? { status: 'saved', ...payload(j), persisted: true, generation: known.generation, replayed: true } : { status: 'conflict', ...payload(j), persisted: read.persisted, code: 'RECOVERY_REQUEST_REUSE', message: '请求标识对应不同日记输入，本次原稿保留。' };
                const identity = request.action === 'put' ? request.record.identity : request.identity, key = researchRecoveryKey(identity), version = j.versions.find(v => researchRecoveryKey(v.identity) === key), current = version?.generation ?? 0;
                if (current !== request.expectedGeneration)
                    return { status: 'conflict', ...payload(j), persisted: read.persisted, code: 'STALE_RECOVERY_GENERATION', message: '已有更新的恢复稿，未覆盖或清理它。' };
                const old = j.entries.find(e => researchRecoveryKey(e.record.identity) === key);
                if (request.action === 'remove' && !old)
                    return { status: 'conflict', ...payload(j), persisted: read.persisted, code: 'RECOVERY_ALREADY_ABSENT', message: '此代次恢复稿已不存在，原状态保留。' };
                if (current >= Number.MAX_SAFE_INTEGER - 2 || j.revision >= Number.MAX_SAFE_INTEGER - 2)
                    throw Error('RECOVERY_REVISION_EXHAUSTED');
                const nextGeneration = current + 1, entries = j.entries.filter(e => researchRecoveryKey(e.record.identity) !== key);
                if (request.action === 'put')
                    entries.push({ record: request.record, generation: nextGeneration });
                const next: JournalData = { format: 1, revision: j.revision + 1, entries, versions: [...j.versions.filter(v => researchRecoveryKey(v.identity) !== key), { identity, generation: nextGeneration }], applied: [...j.applied, { requestId: request.requestId, fingerprint, generation: nextGeneration }].slice(-256) };
                validate(next);
                const bytes = encode(next);
                if (Buffer.byteLength(bytes) > MAX_BYTES)
                    throw Error('RECOVERY_JOURNAL_TOO_LARGE');
                await atomic(this.vault.root, FILE, bytes, { windowsRenameRetries: 5 });
                return { status: 'saved', ...payload(next), persisted: true, generation: nextGeneration };
            });
        }
        catch (e) {
            return failure(e);
        }
    }
}

import{z}from'zod';import{IdSchema,RevisionSchema}from'./workspace';
const hash=z.string().regex(/^[a-f0-9]{64}$/);
export const CleanupFileSchema=z.object({path:z.string().regex(/^assets\/[a-f0-9]{64}\.(pdf|bin)$/),sha256:hash,bytes:z.number().int().min(1).max(50*1024*1024)}).strict();
export const StorageCleanupPlanSchema=z.object({version:z.literal(1),rootKey:hash,expectedRevision:RevisionSchema,referenceSha256:hash,planSha256:hash,files:z.array(CleanupFileSchema).max(4096)}).strict().refine(p=>new Set(p.files.map(f=>f.path)).size===p.files.length,'Duplicate cleanup file');
export const StorageCleanupRequestSchema=z.object({requestId:IdSchema,plan:StorageCleanupPlanSchema,confirmed:z.literal(true)}).strict();
export type StorageCleanupPlan=z.infer<typeof StorageCleanupPlanSchema>;export type StorageCleanupRequest=z.infer<typeof StorageCleanupRequestSchema>;
export type StorageCleanupFailure={status:'error'|'conflict';code:string;message:string};
export type StorageCleanupPreview={status:'ready';plan:StorageCleanupPlan;reclaimableBytes:number;protectedBytes:number;protectedFiles:number;otherFiles:number;historyCommits:number;pendingRequest?:StorageCleanupRequest;message:string}|StorageCleanupFailure;
export type StorageCleanupResult={status:'completed'|'already_completed'|'stopped';requestId:string;removedFiles:number;removedBytes:number;alreadyAbsent:number;remainingFiles:number;message:string}|StorageCleanupFailure;
export interface StorageCleanupApi{previewStorageCleanup():Promise<StorageCleanupPreview>;applyStorageCleanup(request:StorageCleanupRequest):Promise<StorageCleanupResult>}
export const STORAGE_CLEANUP_FILE='maintenance/storage-cleanup.json';
const ProgressFileSchema=CleanupFileSchema.extend({outcome:z.enum(['pending','removed','absent'])}).strict();
export const StorageCleanupJournalSchema=z.object({version:z.literal(1),records:z.array(z.object({request:StorageCleanupRequestSchema,fingerprint:hash,status:z.enum(['pending','completed','stopped']),files:z.array(ProgressFileSchema).max(4096),message:z.string().max(2000)}).strict()).max(1000)}).strict();

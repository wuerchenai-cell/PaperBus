import { z } from 'zod';
import { IdSchema } from './workspace';
import {QualityRecoveryFieldsSchema,QualityRecoveryBaseSchema,QualityRecoveryPendingSchema,type QualityRecoveryOperation} from './quality-recovery';
import type {PaperQualityRecord} from './document-quality-api';
import { SaveDossierSchema, SaveResearchGoalSchema, SaveMembershipSchema } from './research-goal-input';
import type { SaveDossierRequest, SaveResearchGoalRequest, SaveMembershipRequest } from './research-goal-api';
import type { SaveResearchComparisonRequest } from './research-comparison-api';
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1), nullableId = IdSchema.nullable();
export const ResearchRecoveryIdentitySchema = z.object({ kind: z.enum(['dossier', 'goal', 'membership', 'comparison', 'quality']), viewId: IdSchema, entityId: nullableId, dossierId: nullableId, goalId: nullableId, paperVersionId: nullableId, baseRevision: revision }).strict().superRefine((v, c) => {
    const bad = (message: string) => c.addIssue({ code: z.ZodIssueCode.custom, message });
    if (v.kind === 'dossier' && (v.dossierId || v.goalId || v.paperVersionId))
        bad('Dossier has no parent context');
    if (v.kind === 'goal' && (!v.dossierId || v.goalId || v.paperVersionId))
        bad('Goal creation/edit scope requires its dossier');
    if (v.kind === 'membership' && (!v.dossierId || !v.goalId || !v.paperVersionId))
        bad('Membership requires exact research and paper version');
    if (v.kind === 'comparison' && (!v.dossierId || !v.goalId || v.paperVersionId))
        bad('Comparison requires its exact goal context');
    if (v.kind === 'quality' && (v.dossierId || v.goalId || !v.paperVersionId))
        bad('Quality requires only its exact paper version');
    if (v.kind !== 'comparison' && Boolean(v.entityId) !== (v.baseRevision > 0))
        bad('Entity creation/revision mismatch');
});
export type ResearchRecoveryIdentity = z.infer<typeof ResearchRecoveryIdentitySchema>;
export const researchRecoveryKey = (v: ResearchRecoveryIdentity): string => JSON.stringify([v.kind, v.viewId, v.entityId, v.dossierId, v.goalId, v.paperVersionId, v.baseRevision]);
// Drafts preserve whitespace and unfinished values; no trim or canonical write.
const dossier = z.object({ title: z.string().max(300), description: z.string().max(2000) }).strict();
const goal = z.object({ title: z.string().max(300), coreQuestion: z.string().max(2000), goalStatus: z.enum(['draft', 'in_progress', 'converging', 'completed', 'paused', 'archived']), completionCriteria: z.string().max(2000), comparisonFieldsText: z.string().max(11000), dossierIds: z.array(IdSchema).max(50) }).strict();
const membership = z.object({ purpose: z.string().max(1000), relevance: z.string().max(1000), exclusionReason: z.string().max(1000), membershipState: z.enum(['to_screen', 'skimmed', 'deep_read', 'background', 'deferred', 'excluded', 'evidence_extracted']) }).strict();
const dimension = z.object({ id: IdSchema, label: z.string().max(200), kind: z.enum(['question', 'method', 'condition', 'metric', 'other']), unit: z.string().max(100).nullable() }).strict();
const cell = z.object({ dimensionId: IdSchema, value: z.string().max(10000), unit: z.string().max(100).nullable(), evidenceIds: z.array(IdSchema).max(100) }).strict();
const row = z.object({ membershipId: IdSchema, paperVersionId: IdSchema, cells: z.array(cell).max(50) }).strict();
const assessment = z.object({ leftMembershipId: IdSchema, rightMembershipId: IdSchema, status: z.enum(['uncertain', 'comparable', 'not_comparable']), reason: z.string().max(4000), evidenceIds: z.array(IdSchema).max(100) }).strict();
const matrix = z.object({ title: z.string().max(300), dimensions: z.array(dimension).max(50), rows: z.array(row).max(100), assessments: z.array(assessment).max(4950) }).strict();
const pendingMatrix = z.object({ dossierId: IdSchema, goalId: IdSchema, expectedRevision: revision, requestId: IdSchema, fields: matrix.refine(v => v.title.length > 0 && v.dimensions.every(d => d.label.length > 0), 'Pending canonical request must be complete') }).strict();
// Validate pending requests with the canonical input contract without replacing
// their original bytes with a transformed parse result (e.g. trim()).
export const ComparisonRecoveryFormSchema=z.object({dimensionLabel:z.string().max(200),dimensionKind:z.enum(['question','method','condition','metric','other']),dimensionUnit:z.string().max(100),left:z.string().max(96),right:z.string().max(96),pairStatus:z.enum(['uncertain','comparable','not_comparable']),pairReason:z.string().max(4000),pairEvidenceIds:z.array(IdSchema).max(100)}).strict();
export type ComparisonRecoveryForm=z.infer<typeof ComparisonRecoveryFormSchema>;
export const ResearchRecoveryRecordSchema = z.object({ identity: ResearchRecoveryIdentitySchema, base: z.unknown(), draft: z.unknown(), pending: z.unknown().nullable(),unresolvedConflict:z.boolean().optional(),comparisonForm:ComparisonRecoveryFormSchema.optional(),qualityBase:QualityRecoveryBaseSchema.nullable().optional() }).strict().superRefine((v, c) => {
    if(v.comparisonForm&&v.identity.kind!=='comparison')c.addIssue({code:z.ZodIssueCode.custom,path:['comparisonForm'],message:'Comparison form has the wrong recovery kind'});
    const fieldSchema = { dossier, goal, membership, comparison: matrix, quality:QualityRecoveryFieldsSchema }[v.identity.kind];
    for (const k of ['base', 'draft'] as const)
        if (!fieldSchema.safeParse(v[k]).success)
            c.addIssue({ code: z.ZodIssueCode.custom, path: [k], message: 'Invalid research draft shape' });
    if(v.identity.kind==='quality'){
        const bad=(message:string)=>c.addIssue({code:z.ZodIssueCode.custom,message});
        const i=v.identity,q=v.qualityBase,b=v.base as z.infer<typeof QualityRecoveryFieldsSchema>;
        if(q===undefined||(q?.id??null)!==i.entityId||(q?.revision??0)!==i.baseRevision||(q&&q.paperVersionId!==i.paperVersionId))bad('Quality base identity mismatch');
        if(!QualityRecoveryFieldsSchema.safeParse(b).success||b.textCoverage!==(q?.textCoverage??'not_checked')||b.appendixState!==(q?.appendixState??'not_checked')||b.notes!==(q?.notes??'')||b.reason!=='')bad('Quality base fields mismatch');
        if(v.pending!==null){
            const parsed=QualityRecoveryPendingSchema.safeParse(v.pending);
            if(!parsed.success)bad('Invalid original quality request');
            else {
                // Validation may trim canonical fields; recovery keeps the original request.
                const op=v.pending as QualityRecoveryOperation,r=op.request;
                if(r.paperVersionId!==i.paperVersionId||r.expectedRevision!==i.baseRevision||(r.qualityId??null)!==i.entityId)bad('Quality pending identity mismatch');
                if(!QualityRecoveryFieldsSchema.safeParse(v.draft).success)bad('Invalid quality draft');
                else if(op.method==='save'&&Object.entries(op.request.fields).some(([k,value])=>value!==(v.draft as Record<string,unknown>)[k]))bad('Quality pending fields mismatch');
                else if(op.method==='rollback'&&op.request.reason!==(v.draft as {reason:string}).reason)bad('Quality rollback reason mismatch');
            }
        }
        return;
    }
    if(v.qualityBase!==undefined)c.addIssue({code:z.ZodIssueCode.custom,message:'Quality base has the wrong recovery kind'});
    if (v.pending === null)
        return;
    const schema = { dossier: SaveDossierSchema, goal: SaveResearchGoalSchema, membership: SaveMembershipSchema, comparison: pendingMatrix }[v.identity.kind], r = schema.safeParse(v.pending);
    if (!r.success) {
        c.addIssue({ code: z.ZodIssueCode.custom, path: ['pending'], message: 'Invalid original canonical request' });
        return;
    }
    const p = r.data as Record<string, unknown>, i = v.identity, entityField = { dossier: 'dossierId', goal: 'goalId', membership: 'membershipId', comparison: null,quality:null }[i.kind];
    const mismatch = p.expectedRevision !== i.baseRevision || (entityField && (p[entityField] ?? null) !== i.entityId) || (['membership', 'comparison'].includes(i.kind) && (p.dossierId !== i.dossierId || p.goalId !== i.goalId)) || (i.kind === 'membership' && p.paperVersionId !== i.paperVersionId) || (i.kind === 'goal' && !(p.fields as {
        dossierIds: string[];
    }).dossierIds.includes(i.dossierId!));
    if (mismatch)
        c.addIssue({ code: z.ZodIssueCode.custom, path: ['pending'], message: 'Pending request identity/context/base mismatch' });
});
export interface ResearchRecoveryFieldsByKind {
    quality: z.infer<typeof QualityRecoveryFieldsSchema>;
    dossier: z.infer<typeof dossier>;
    goal: z.infer<typeof goal>;
    membership: z.infer<typeof membership>;
    comparison: z.infer<typeof matrix>;
}
interface PendingByKind {
    quality: QualityRecoveryOperation;
    dossier: SaveDossierRequest;
    goal: SaveResearchGoalRequest;
    membership: SaveMembershipRequest;
    comparison: SaveResearchComparisonRequest;
}
export type ResearchRecoveryRecord = {
    [K in keyof ResearchRecoveryFieldsByKind]: {
        identity: ResearchRecoveryIdentity & {
            kind: K;
        };
        base: ResearchRecoveryFieldsByKind[K];
        draft: ResearchRecoveryFieldsByKind[K];
        pending: PendingByKind[K] | null;
        unresolvedConflict?:boolean;
        comparisonForm?:ComparisonRecoveryForm;
        qualityBase?:PaperQualityRecord|null;
    };
}[keyof ResearchRecoveryFieldsByKind];
export interface ResearchRecoveryEntry {
    record: ResearchRecoveryRecord;
    generation: number;
}
export interface ResearchRecoveryVersion {
    identity: ResearchRecoveryIdentity;
    generation: number;
}
export type ResearchRecoveryMutation = {
    action: 'put';
    record: ResearchRecoveryRecord;
    expectedGeneration: number;
    requestId: string;
} | {
    action: 'remove';
    identity: ResearchRecoveryIdentity;
    expectedGeneration: number;
    requestId: string;
};
export interface ResearchRecoveryResult {
    status: 'ready' | 'saved' | 'conflict' | 'read_only' | 'error';
    entries: ResearchRecoveryEntry[];
    versions: ResearchRecoveryVersion[];
    persisted: boolean;
    generation?: number;
    replayed?: boolean;
    code?: string;
    message?: string;
}
export interface ResearchRecoveryApi {
    loadResearchRecovery(): Promise<ResearchRecoveryResult>;
    commitResearchRecovery(request: ResearchRecoveryMutation): Promise<ResearchRecoveryResult>;
}

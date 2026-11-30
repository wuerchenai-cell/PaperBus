/** T11/A20 阶段二：可替换解析器、不可变解析版本、依赖待复核与锚点修复的共享契约。
 * 三层不混称：第一层原页/文字（本模块 blocks 只承载真实提取结果）；
 * 第二层结构（章节/段落，bbox 仅在有真实依据时给出，否则 null=未定位）；
 * 第三层解释属笔记/成果，不在解析版本里。离线导入必须带解析器/版本/来源，不伪造本机运行。 */
import{z}from'zod';import{IdSchema}from'./workspace';
export type AdapterKind='local_default'|'offline_import';
export type ParseStatus='parsed'|'failed'|'cancelled';
export type BlockKind='heading'|'paragraph'|'unplaced';
export type TriggerKind='new_parse'|'source_changed'|'evidence_changed';
export type ArtifactType='evidence'|'note'|'paper_map'|'paper_html'|'paper_artifact'|'comparison_matrix';
export type ImpactKind='changed'|'unchanged'|'undetermined';
export type ReviewStatus='pending'|'resolved_unchanged'|'resolved_reviewed'|'dismissed';
export type RepairStatus='proposed'|'confirmed'|'rejected';
export type ParseTextAvailability='saved_snapshot'|'legacy_reparse'|'not_retained';
export interface ParseBlock{order:number;page_index:number;kind:BlockKind;text:string;bbox:[number,number,number,number]|null}
export interface ParseRevisionRecord{textAvailability?:ParseTextAvailability;id:string;revision:number;paperVersionId:string;paperId:string;assetSha256:string;adapterKind:AdapterKind;adapterId:string;adapterVersion:string;adapterConfigDigest:string;adapterSourceNote:string|null;parentParseId:string|null;parseStatus:ParseStatus;pageCount:number;coveredPages:number[];blocks:ParseBlock[];pageTextSha256:string[];failureReason:string|null;creationRequestId:string;createdAt:string}
export interface ComparisonPendingRef{matrixId:string;goalId:string;membershipId:string;paperVersionId:string;parseRevisionId:string|null;dimensionIds:string[];evidenceIds:string[]}
export interface PendingReviewRecord{id:string;revision:number;paperVersionId:string;triggerParseId:string|null;triggerKind:TriggerKind;artifactType:ArtifactType;artifactId:string;impact:ImpactKind;changedPages:number[];reason:string;reviewStatus:ReviewStatus;history:{review_status:ReviewStatus;at:string;note:string}[];comparisonRef?:ComparisonPendingRef}
export interface AnchorRepairRecord{id:string;revision:number;evidenceId:string;paperVersionId:string;triggerParseId:string|null;oldAnchor:unknown;candidates:{match_kind:'exact'|'fuzzy';page_index:number;page_label:string|null;quote:string;note:string}[];chosenIndex:number|null;newAnchor:unknown;repairStatus:RepairStatus;history:{repair_status:RepairStatus;at:string;note:string}[]}
export type ParseListResult={status:'ready';parses:ParseRevisionRecord[]}|{status:'error'|'read_only';code:string;message:string}
export type PendingListResult={status:'ready';reviews:PendingReviewRecord[]}|{status:'error'|'read_only';code:string;message:string}
export type RepairListResult={status:'ready';repairs:AnchorRepairRecord[]}|{status:'error'|'read_only';code:string;message:string}
export type ParseRunResult={status:'saved'|'already_applied';record:ParseRevisionRecord;pendingCreated:number;storeRevision:number}|{status:'conflict';current:ParseRevisionRecord|null;message:string}|{status:'error'|'read_only';code:string;message:string}
export type PendingResolveResult={status:'saved'|'already_applied';record:PendingReviewRecord;storeRevision:number}|{status:'error'|'read_only';code:string;message:string}
export type RepairResult={status:'saved'|'already_applied';record:AnchorRepairRecord;storeRevision:number}|{status:'error'|'read_only';code:string;message:string}
const text=(max:number)=>z.string().max(max);
const sha=z.string().regex(/^[a-f0-9]{64}$/);
export const OfflinePayloadSchema=z.object({parser:z.object({id:z.string().trim().min(1).max(100),version:z.string().trim().min(1).max(40),source_note:z.string().trim().min(1).max(1000)}).strict(),page_count:z.number().int().min(1).max(100000),page_texts:z.array(z.string().max(200000)).min(1).max(100000),blocks:z.array(z.object({order:z.number().int().min(0),page_index:z.number().int().min(0).max(99999),kind:z.enum(['heading','paragraph','unplaced']),text:z.string().max(8000),bbox:z.tuple([z.number().finite(),z.number().finite(),z.number().finite(),z.number().finite()]).nullable()}).strict()).max(20000).default([])}).strict().refine(r=>r.page_texts.length===r.page_count&&r.blocks.every(b=>b.page_index<r.page_count&&(!b.bbox||(b.bbox[2]>b.bbox[0]&&b.bbox[3]>b.bbox[1])))&&new Set(r.blocks.map(b=>b.order)).size===r.blocks.length,'page counts, block pages and nonzero bounds must agree');
export const RunParseSchema=z.object({paperVersionId:IdSchema,adapterKind:z.enum(['local_default','offline_import']),requestId:IdSchema,offlinePayload:OfflinePayloadSchema.optional(),parentParseId:IdSchema.optional()}).strict().refine(r=>r.adapterKind==='offline_import'?Boolean(r.offlinePayload):r.offlinePayload===undefined,'offline import requires payload; local parsing accepts no offline payload');
export const ResolvePendingSchema=z.object({reviewId:IdSchema,expectedRevision:z.number().int().positive(),requestId:IdSchema,toStatus:z.enum(['resolved_unchanged','resolved_reviewed','dismissed']),note:z.string().max(2000)}).strict();
export const ProposeRepairSchema=z.object({evidenceId:IdSchema,parseId:IdSchema.optional(),requestId:IdSchema}).strict();
export const ConfirmRepairSchema=z.object({repairId:IdSchema,expectedRevision:z.number().int().positive(),requestId:IdSchema,chosenIndex:z.number().int().min(0),pageLabel:z.string().max(50).nullable(),note:z.string().max(2000)}).strict();
export const RejectRepairSchema=z.object({repairId:IdSchema,expectedRevision:z.number().int().positive(),requestId:IdSchema,note:z.string().max(2000)}).strict();
export interface ParseApi{
 cancelParse(requestId:string):Promise<{status:'cancel_requested'}>;
 runParse(request:z.infer<typeof RunParseSchema>):Promise<ParseRunResult>;
 listParses(paperVersionId:string):Promise<ParseListResult>;
 listPendingReviews(paperVersionId:string):Promise<PendingListResult>;
 resolvePendingReview(request:z.infer<typeof ResolvePendingSchema>):Promise<PendingResolveResult>;
 proposeAnchorRepair(request:z.infer<typeof ProposeRepairSchema>):Promise<RepairResult>;
 confirmAnchorRepair(request:z.infer<typeof ConfirmRepairSchema>):Promise<RepairResult>;
 rejectAnchorRepair(request:z.infer<typeof RejectRepairSchema>):Promise<RepairResult>;
 listAnchorRepairs(paperVersionId:string):Promise<RepairListResult>;
}

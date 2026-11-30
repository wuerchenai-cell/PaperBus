/** 轨道 Z（原T13/A22/A23），2026-10-24。符号记录、跨论文/跨章节映射与人工自评复习的共享契约。
 * 正文与资产不由本模块持有；写入一律经由主进程 SymbolReviewService 走 CommandService（CAS/幂等）。
 * 认知状态只来自用户明确自评；滚动、打开次数、AI 内容不属于输入，也不生成综合掌握分。 */
import{z}from'zod';import{IdSchema}from'./workspace';import{SourceAnchorSchema}from'./evidence-api';

export type SymbolShape='scalar'|'vector'|'matrix'|'tensor'|'set'|'function'|'distribution'|'other';
export type MappingStatus='suggested'|'confirmed'|'conditionally_equivalent'|'not_equivalent';
export type CognitionState='exposed'|'understanding'|'can_explain'|'can_apply'|'needs_review';
export type ReviewAction='forgot'|'explanation_problem'|'kept_new_understanding';

export interface SymbolRecord{id:string;revision:number;paperVersionId:string;paperId:string;notation:string;meaning:string;unit:string|null;shape:SymbolShape|null;domain:string|null;sectionScope:string;personalNotation:string|null;anchor:z.infer<typeof SourceAnchorSchema>;note:string}
export interface SymbolMappingRecord{id:string;revision:number;leftSymbolId:string;rightSymbolId:string;mappingStatus:MappingStatus;condition:string|null;note:string}
export interface CognitionSelfAssessmentEntry{kind:'self_assessment';state:CognitionState;at:string;question:string|null;note:string|null}
export interface CognitionReviewActionEntry{kind:'review_action';action:ReviewAction;at:string;note:string|null}
export type CognitionEntry=CognitionSelfAssessmentEntry|CognitionReviewActionEntry;
export interface SymbolCognitionRecord{id:string;revision:number;symbolId:string;entries:CognitionEntry[];currentState:CognitionState|null}
export interface SymbolReviewSnapshot{storeRevision:number;symbols:SymbolRecord[];mappings:SymbolMappingRecord[];cognitions:SymbolCognitionRecord[]}
export type SymbolReviewFailure={status:'error'|'read_only';code:string;message:string};
export type SymbolReviewListResult={status:'ready';snapshot:SymbolReviewSnapshot}|SymbolReviewFailure;
export type SymbolWriteResult<T>={status:'saved'|'already_applied';record:T;storeRevision:number}|{status:'conflict';current:T|null;message:string}|SymbolReviewFailure;

const text=(max:number)=>z.string().trim().max(max).refine(s=>!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s),'Invalid control character');
const required=(max:number)=>text(max).refine(s=>s.length>0,'Required');
const revision=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const nullableText=(max:number)=>text(max).nullable();

export const SymbolFieldsSchema=z.object({notation:required(200),meaning:required(2000),unit:nullableText(200),shape:z.enum(['scalar','vector','matrix','tensor','set','function','distribution','other']).nullable(),domain:nullableText(2000),sectionScope:required(300),personalNotation:nullableText(200),anchor:SourceAnchorSchema,note:text(2000)}).strict();
export const SaveSymbolSchema=z.object({symbolId:IdSchema.optional(),paperVersionId:IdSchema,expectedRevision:revision,requestId:IdSchema,fields:SymbolFieldsSchema}).strict().refine(r=>Boolean(r.symbolId)===(r.expectedRevision>0),'Creation and revision disagree');
export const MappingFieldsSchema=z.object({mappingStatus:z.enum(['suggested','confirmed','conditionally_equivalent','not_equivalent']),condition:nullableText(2000),note:text(2000)}).strict().refine(f=>f.mappingStatus!=='conditionally_equivalent'||Boolean(f.condition&&f.condition.trim()),'条件等价必须写明条件');
export const SaveMappingSchema=z.object({mappingId:IdSchema.optional(),leftSymbolId:IdSchema,rightSymbolId:IdSchema,expectedRevision:revision,requestId:IdSchema,fields:MappingFieldsSchema}).strict().refine(r=>Boolean(r.mappingId)===(r.expectedRevision>0),'Creation and revision disagree');
export const SaveCognitionSchema=z.object({cognitionId:IdSchema.optional(),symbolId:IdSchema,expectedRevision:revision,requestId:IdSchema,entry:z.object({state:z.enum(['exposed','understanding','can_explain','can_apply','needs_review']),question:nullableText(500),note:nullableText(2000)}).strict()}).strict().refine(r=>Boolean(r.cognitionId)===(r.expectedRevision>0),'Creation and revision disagree');
export const RecordReviewSchema=z.object({cognitionId:IdSchema.optional(),symbolId:IdSchema,expectedRevision:revision,requestId:IdSchema,entry:z.object({action:z.enum(['forgot','explanation_problem','kept_new_understanding']),note:nullableText(2000)}).strict()}).strict().refine(r=>Boolean(r.cognitionId)===(r.expectedRevision>0),'Creation and revision disagree');
export type SaveSymbolRequest=z.infer<typeof SaveSymbolSchema>;
export type SaveMappingRequest=z.infer<typeof SaveMappingSchema>;
export type SaveCognitionRequest=z.infer<typeof SaveCognitionSchema>;
export type RecordReviewRequest=z.infer<typeof RecordReviewSchema>;

export interface SymbolReviewApi{
 listSymbolReview():Promise<SymbolReviewListResult>;
 saveSymbol(request:SaveSymbolRequest):Promise<SymbolWriteResult<SymbolRecord>>;
 saveSymbolMapping(request:SaveMappingRequest):Promise<SymbolWriteResult<SymbolMappingRecord>>;
 saveSymbolCognition(request:SaveCognitionRequest):Promise<SymbolWriteResult<SymbolCognitionRecord>>;
 recordSymbolReview(request:RecordReviewRequest):Promise<SymbolWriteResult<SymbolCognitionRecord>>;
}

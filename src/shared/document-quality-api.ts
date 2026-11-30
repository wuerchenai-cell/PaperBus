/** A21（原T11前置/A21），2026-10-24。每篇论文（paper_version）独立的覆盖/质量记录与人工修订历史。
 * 状态只来自用户明确设定；未知默认 not_checked，不自动降级为低质量；
 * “未提供附录”是用户显式判断，与“资料未检查”和“作者没有说明”互不混淆；
 * 未实际 OCR 不声称已识别。写入一律经主进程 DocumentQualityService 走 CommandService（CAS/幂等）。 */
import{z}from'zod';import{IdSchema}from'./workspace';
export type TextCoverage='not_checked'|'text_usable'|'scanned_no_text'|'partial_garble'|'extraction_failed';
export type AppendixState='not_checked'|'provided_imported'|'not_provided';
export interface QualityRevisionEntry{kind:'initial'|'user_edit'|'user_rollback';at:string;author:'local_user';base_quality_revision:number;text_coverage:TextCoverage;appendix_state:AppendixState;notes:string;reason:string}
export interface PaperQualityRecord{id:string;revision:number;paperVersionId:string;paperId:string;assetSha256:string;textCoverage:TextCoverage;appendixState:AppendixState;notes:string;revisions:QualityRevisionEntry[]}
export interface DocumentQualitySnapshot{storeRevision:number;records:PaperQualityRecord[]}
export type DocumentQualityFailure={status:'error'|'read_only';code:string;message:string};
export type DocumentQualityListResult={status:'ready';snapshot:DocumentQualitySnapshot}|DocumentQualityFailure;
export type QualityWriteResult={status:'saved'|'already_applied';record:PaperQualityRecord;storeRevision:number}|{status:'conflict';current:PaperQualityRecord|null;message:string}|DocumentQualityFailure;
const TEXT_COVERAGE=['not_checked','text_usable','scanned_no_text','partial_garble','extraction_failed'] as const;
const APPENDIX_STATE=['not_checked','provided_imported','not_provided'] as const;
const text=(max:number)=>z.string().trim().max(max).refine(s=>!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s),'Invalid control character');
const revision=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const SaveQualitySchema=z.object({qualityId:IdSchema.optional(),paperVersionId:IdSchema,expectedRevision:revision,requestId:IdSchema,fields:z.object({textCoverage:z.enum(TEXT_COVERAGE),appendixState:z.enum(APPENDIX_STATE),notes:text(4000),reason:text(2000)}).strict()}).strict().refine(r=>Boolean(r.qualityId)===(r.expectedRevision>0),'Creation and revision disagree');
export const RollbackQualitySchema=z.object({qualityId:IdSchema,paperVersionId:IdSchema,expectedRevision:revision,requestId:IdSchema,targetRevisionEntry:z.number().int().min(1),reason:text(2000)}).strict();
export type SaveQualityRequest=z.infer<typeof SaveQualitySchema>;
export type RollbackQualityRequest=z.infer<typeof RollbackQualitySchema>;
export interface DocumentQualityApi{
 listDocumentQuality():Promise<DocumentQualityListResult>;
 saveDocumentQuality(request:SaveQualityRequest):Promise<QualityWriteResult>;
 rollbackDocumentQuality(request:RollbackQualityRequest):Promise<QualityWriteResult>;
}
export const TEXT_COVERAGE_LABEL:Record<TextCoverage,string>={not_checked:'资料未检查',text_usable:'可用文字',scanned_no_text:'扫描 / 无文字层',partial_garble:'局部乱码',extraction_failed:'提取失败'};
export const APPENDIX_STATE_LABEL:Record<AppendixState,string>={not_checked:'附录未检查',provided_imported:'附录已提供/已导入',not_provided:'未提供附录'};

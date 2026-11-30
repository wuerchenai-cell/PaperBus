import type{ExportLoss}from'../domain/export/note-markdown';
import {z} from 'zod';
export type OfficeExportFormat='docx'|'pptx';
/** 引文样式：GB/T 7714-2015 顺序编码制（默认）、IEEE、机构旧模板。 */
export type OfficeCitationStyle='gbt7714-2015-numeric'|'ieee'|'institution-legacy';
export const OFFICE_CITATION_STYLES:OfficeCitationStyle[]=['gbt7714-2015-numeric','ieee','institution-legacy'];
export interface OfficeExportRequest{note_id:string;format:OfficeExportFormat;overwrite?:boolean;citation_style?:OfficeCitationStyle;expectedRevision?:number}
export interface OfficeExportDegraded{code:string;detail:string;latex?:string}
export interface OfficeExportDiagnostic{code:string;severity:string;detail:string}
export type OfficeExportResult=
 |{status:'saved';note_id:string;format:OfficeExportFormat;revision:number;file_path:string;bytes:number;sha256:string;formula_count:number;degraded:OfficeExportDegraded[];diagnostics:OfficeExportDiagnostic[]}
 |{status:'cancelled'}
 |{status:'error';code:string;message:string;diagnostics?:OfficeExportDiagnostic[]};
export interface OfficeExportApi{exportNoteOffice(request:OfficeExportRequest):Promise<OfficeExportResult>}
const diagnostic=z.object({code:z.string(),detail:z.string()}).passthrough();
export const OfficeExportResultSchema=z.discriminatedUnion('status',[
 z.object({status:z.literal('saved'),note_id:z.string().min(1),format:z.enum(['docx','pptx']),revision:z.number().int().positive().safe(),file_path:z.string().min(1),bytes:z.number().int().positive().safe(),sha256:z.string().regex(/^[a-f0-9]{64}$/),formula_count:z.number().int().nonnegative().safe(),degraded:z.array(diagnostic),diagnostics:z.array(diagnostic.extend({severity:z.string()}))}).strict(),
 z.object({status:z.literal('cancelled')}).strict(),
 z.object({status:z.literal('error'),code:z.string(),message:z.string(),diagnostics:z.array(diagnostic.extend({severity:z.string()})).optional()}).strict(),
]);
export type{ExportLoss};

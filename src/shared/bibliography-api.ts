import{ReferenceDetailsSchema}from'./reference-details';
import{z}from'zod';import{IdSchema}from'./workspace';
const clean=(max:number)=>z.string().trim().max(max).refine(s=>!/[\u0000-\u001f\u007f]/.test(s),'Control characters are not allowed');
export const BibliographyFieldsSchema=z.object({title:clean(500).refine(s=>s.length>0),authors:z.array(clean(200).refine(s=>s.length>0)).max(200),year:z.number().int().min(1500).max(2200).nullable(),venue:clean(300).nullable(),doi:clean(200).nullable(),details:ReferenceDetailsSchema.nullable().optional()}).strict();
export type BibliographyFields=z.infer<typeof BibliographyFieldsSchema>;
export function normalizeBibliography(raw:unknown):BibliographyFields{
 const fields=BibliographyFieldsSchema.parse(raw);const doi=fields.doi?.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'').replace(/^doi:\s*/i,'').trim()||null;
 if(doi&&!/^10\.[0-9]{4,9}\/\S+$/i.test(doi))throw Error('INVALID_DOI');return{...fields,venue:fields.venue||null,doi};
}
export const BibliographyRequestSchema=z.object({paperVersionId:IdSchema}).strict();
export const BibliographyExportRequestSchema=BibliographyRequestSchema.extend({format:z.enum(['csl-json','bibtex','ris']).optional()}).strict();
export const BibliographySaveSchema=z.object({paperVersionId:IdSchema,expectedRevision:z.number().int().positive(),fields:BibliographyFieldsSchema}).strict();
export type BibliographyRequest=z.infer<typeof BibliographyRequestSchema>;
export type BibliographyExportRequest=z.infer<typeof BibliographyExportRequestSchema>;
export type BibliographySaveInput=z.infer<typeof BibliographySaveSchema>;
export type BibliographyRecord={paperId:string;paperVersionId:string;readingSha256:string;revision:number;fields:BibliographyFields;verification:'user_recorded_unverified'};
export type BibliographyReadResult={status:'ready';record:BibliographyRecord;citationKeyWarning?:string}|{status:'read_only'|'error';code:string;message:string};
/** already_applied acknowledges a historical operation; record is the current snapshot,
 * which may include later edits. Hosts must not restore the submitted older fields. */
export type BibliographySaveResult={status:'saved'|'already_applied';record:BibliographyRecord}|{status:'conflict';current:BibliographyRecord;message:string}|{status:'error'|'read_only';code:string;message:string};
export type BibliographyExportResult={status:'saved';file_path:string;bytes:number;sha256:string}|{status:'cancelled'}|{status:'error';code:string;message:string};
export interface BibliographyApi extends Partial<import('./bibliography-recovery-api').BibliographyRecoveryApi>{readBibliography(request:BibliographyRequest):Promise<BibliographyReadResult>;saveBibliography(request:BibliographySaveInput):Promise<BibliographySaveResult>;exportBibliography(request:BibliographyExportRequest):Promise<BibliographyExportResult>}

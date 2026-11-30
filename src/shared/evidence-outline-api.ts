import {z} from 'zod';
import {IdSchema} from './workspace';
import {QuestionSourceSchema} from './evidence-question-api';
import type {NoteRecord} from './workspace-api';

export const OUTLINE_SOURCE_LIMIT=30;
export const OUTLINE_TEXT_LIMIT=120000;
/** Only selected canonical identities cross IPC. Renderer text is never authority. */
export const EvidenceOutlineSchema=z.object({
 requestId:IdSchema,title:z.string().trim().min(1).max(300),
 sources:z.array(QuestionSourceSchema).min(1).max(OUTLINE_SOURCE_LIMIT),
}).strict().refine(r=>new Set(r.sources.map(s=>s.evidenceId)).size===r.sources.length,'Duplicate evidence');
export type EvidenceOutlineRequest=z.infer<typeof EvidenceOutlineSchema>;
export type EvidenceOutlineResult=
 |{status:'saved'|'already_saved';requestId:string;note:NoteRecord}
 |{status:'error'|'conflict'|'read_only';code:string;message:string};
export interface EvidenceOutlineApi {createEvidenceOutline(request:EvidenceOutlineRequest):Promise<EvidenceOutlineResult>}

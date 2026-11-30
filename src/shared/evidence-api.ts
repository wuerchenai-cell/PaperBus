import {z} from 'zod';
import {IdSchema} from './workspace';
import type {EntityHeader,EvidenceAnchor} from './domain';
const N=z.number().finite().min(0).max(1);
export const SourceAnchorSchema=z.object({
 paper_version_id:IdSchema,asset_sha256:z.string().regex(/^[a-f0-9]{64}$/),page_index:z.number().int().min(0),
 page_label:z.string().max(50).nullable(),coordinate_space:z.literal('unrotated_crop_top_left_normalized'),
 rectangles:z.array(z.tuple([N,N,N,N]).refine(r=>r[0]<r[2]&&r[1]<r[3])).min(1).max(100),
 quote:z.string().max(20000),prefix:z.string().max(1000),suffix:z.string().max(1000),
}).strict();
export const CaptureEvidenceSchema=z.object({anchor:SourceAnchorSchema,idempotencyKey:IdSchema}).strict();
export type CaptureEvidenceInput=z.infer<typeof CaptureEvidenceSchema>;
export interface EvidenceRecord extends EntityHeader {entity_type:'evidence';source_kind:'direct_excerpt';verification:'source_checked'|'unreviewed';anchor:EvidenceAnchor}
export interface CaptureEvidenceResult {status:'saved'|'conflict'|'error';evidence?:EvidenceRecord;message?:string}
export interface EvidenceApi {listEvidence():Promise<EvidenceRecord[]>;captureEvidence(request:CaptureEvidenceInput):Promise<CaptureEvidenceResult>}

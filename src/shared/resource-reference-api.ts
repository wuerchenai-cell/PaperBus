import {z} from 'zod';
import {IdSchema} from './workspace';
export const ResourceReferenceRequestSchema=z.object({resourceId:IdSchema}).strict();
export type ResourceReferenceCategory='canonical'|'view'|'draft'|'recovery'|'external_task';
export interface ReferenceResource{id:string;type:string;title:string;revision:number;lifecycle:'active'|'archived'|'deleted'}
export interface ResourceUse{category:ResourceReferenceCategory;ownerId:string;ownerTitle:string;ownerType:string;ownerState:string;field:string;frozen:boolean}
export const REFERENCE_SOURCES=['deletion_recovery','workbench_ui','canonical','canvas','note_drafts','research_drafts','parse_drafts','ai_reading','ai_question','ai_map','proposal_journal','experiment_journal'] as const;
export type ReferenceSource=typeof REFERENCE_SOURCES[number];
export interface ReferenceCoverage{source:ReferenceSource;status:'checked'|'missing'|'incomplete';reason?:string}
export interface ReferenceObservation{observedAt:string;observationSha256:string;revision:number;complete:boolean;coverage:ReferenceCoverage[];scopeNote:string}
export type ReferenceFailure={status:'error';code:string;message:string};
export type ResourceCatalogResult=({status:'ready';resources:ReferenceResource[]}&ReferenceObservation)|ReferenceFailure;
export type ResourceUsesResult=({status:'ready';resource:ReferenceResource;uses:ResourceUse[]}&ReferenceObservation)|ReferenceFailure;
export interface ResourceReferenceApi{
 listReferenceResources():Promise<ResourceCatalogResult>;
 inspectResourceUses(request:{resourceId:string}):Promise<ResourceUsesResult>;
}

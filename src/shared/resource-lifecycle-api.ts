import {z} from 'zod';
import {IdSchema,RevisionSchema} from './workspace';
import type {CommandReceipt} from './domain';
import type {ReferenceObservation,ReferenceResource,ResourceUse} from './resource-reference-api';

export const ResourceLifecycleTargetSchema=z.enum(['active','archived','deleted']);
export const ResourceLifecyclePreviewSchema=z.object({resourceId:IdSchema,targetLifecycle:ResourceLifecycleTargetSchema}).strict();
export const ResourceLifecycleProposalSchema=ResourceLifecyclePreviewSchema.extend({expectedResourceRevision:RevisionSchema,expectedStoreRevision:RevisionSchema,relatedResources:z.array(z.object({id:IdSchema,revision:RevisionSchema}).strict()).max(4096).optional(),observationSha256:z.string().regex(/^[a-f0-9]{64}$/),requestId:IdSchema.max(96)}).strict();
export const ResourceLifecycleConfirmSchema=ResourceLifecycleProposalSchema.extend({confirmed:z.literal(true)}).strict();
export type ResourceLifecycleProposal=z.infer<typeof ResourceLifecycleProposalSchema>;
export type ResourceLifecycleConfirmation=z.infer<typeof ResourceLifecycleConfirmSchema>;
export interface ResourceLifecycleBlocker{code:string;resourceId:string;use?:ResourceUse}
export type ResourceLifecycleFailure={status:'error'|'conflict';code:string;message:string};
export type ResourceLifecyclePreview=({status:'preview';resource:ReferenceResource;targetLifecycle:z.infer<typeof ResourceLifecycleTargetSchema>;canApply:boolean;relatedResources?:ReferenceResource[];retainedResources?:ReferenceResource[];blockers:ResourceLifecycleBlocker[];retainedUses:ResourceUse[];proposal:ResourceLifecycleProposal}&ReferenceObservation)|ResourceLifecycleFailure;
export type ResourceLifecycleResult={status:'applied'|'already_applied';receipt:CommandReceipt;resource:Record<string,any>}|ResourceLifecycleFailure;
export interface ResourceLifecycleApi{
 previewResourceLifecycle(request:{resourceId:string;targetLifecycle:'active'|'archived'|'deleted'}):Promise<ResourceLifecyclePreview>;
 applyResourceLifecycle(request:ResourceLifecycleConfirmation):Promise<ResourceLifecycleResult>;
}
/** Observation is only a first-write precondition. A known request is identified by
 * requestId and resource/target/both base revisions even after subsequent observations. */

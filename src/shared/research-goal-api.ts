/** Frozen integration types, 2026-10-22. Canonical records use the existing writer. */
export type GoalStatus='draft'|'in_progress'|'converging'|'completed'|'paused'|'archived';
export type MembershipState='to_screen'|'skimmed'|'deep_read'|'background'|'deferred'|'excluded'|'evidence_extracted';
export interface DossierFields{title:string;description:string}
export interface DossierRecord extends DossierFields{id:string;revision:number}
export interface ResearchGoalFields{title:string;coreQuestion:string;goalStatus:GoalStatus;comparisonFields:string[];completionCriteria:string;dossierIds:string[]}
export interface ResearchGoalRecord extends ResearchGoalFields{id:string;revision:number}
export interface MembershipFields{purpose:string;relevance:string|null;exclusionReason:string|null;membershipState:MembershipState}
export interface ResearchMembershipRecord extends MembershipFields{id:string;revision:number;dossierId:string;goalId:string;paperId:string;paperVersionId:string|null}
export interface ResearchGoalSelection{dossierId:string;goalId:string}
export interface ResearchGoalSnapshot{storeRevision:number;dossiers:DossierRecord[];goals:ResearchGoalRecord[];memberships:ResearchMembershipRecord[]}
export type ResearchFailure={status:'error'|'read_only';code:string;message:string};
export type ResearchListResult={status:'ready';snapshot:ResearchGoalSnapshot}|ResearchFailure;
export type ResearchWriteResult<T>={status:'saved'|'already_applied';record:T;storeRevision:number}|{status:'conflict';current:T|null;message:string}|ResearchFailure;
/** expectedRevision=0 creates. Keep requestId and the complete payload on uncertain retry. */
export interface SaveDossierRequest{dossierId?:string;expectedRevision:number;requestId:string;fields:DossierFields}
export interface SaveResearchGoalRequest{goalId?:string;expectedRevision:number;requestId:string;fields:ResearchGoalFields}
export interface SaveMembershipRequest extends ResearchGoalSelection{membershipId?:string;paperVersionId:string;expectedRevision:number;requestId:string;fields:MembershipFields}
export interface ResearchGoalApi{
 listResearchGoals():Promise<ResearchListResult>;
 saveResearchDossier(request:SaveDossierRequest):Promise<ResearchWriteResult<DossierRecord>>;
 saveResearchGoal(request:SaveResearchGoalRequest):Promise<ResearchWriteResult<ResearchGoalRecord>>;
 saveResearchMembership(request:SaveMembershipRequest):Promise<ResearchWriteResult<ResearchMembershipRecord>>;
}

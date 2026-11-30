import type{ResearchGoalSelection,ResearchWriteResult,ResearchFailure}from'./research-goal-api';
export type ComparisonDimensionKind='question'|'method'|'condition'|'metric'|'other';
export interface ComparisonDimension{id:string;label:string;kind:ComparisonDimensionKind;unit:string|null}
export interface ComparisonCell{dimensionId:string;value:string;unit:string|null;evidenceIds:string[]}
export interface ComparisonRow{membershipId:string;paperVersionId:string;cells:ComparisonCell[]}
export interface ComparabilityAssessment{leftMembershipId:string;rightMembershipId:string;status:'uncertain'|'comparable'|'not_comparable';reason:string;evidenceIds:string[]}
export interface ResearchComparisonFields{title:string;dimensions:ComparisonDimension[];rows:ComparisonRow[];assessments:ComparabilityAssessment[]}
export interface ResearchComparisonRecord extends ResearchComparisonFields,ResearchGoalSelection{id:string;revision:number;verification:'user_recorded_unverified'}
export interface SaveResearchComparisonRequest extends ResearchGoalSelection{expectedRevision:number;requestId:string;fields:ResearchComparisonFields}
export type ResearchComparisonReadResult={status:'ready';record:ResearchComparisonRecord|null;storeRevision:number}|ResearchFailure;
export interface ResearchComparisonApi{
 readResearchComparison(request:ResearchGoalSelection):Promise<ResearchComparisonReadResult>;
 saveResearchComparison(request:SaveResearchComparisonRequest):Promise<ResearchWriteResult<ResearchComparisonRecord>>;
}

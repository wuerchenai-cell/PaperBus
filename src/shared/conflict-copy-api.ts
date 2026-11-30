import type {DraftEnvelope,WorkspaceDocument} from './workspace';

/** User-requested recovery copy, not a canonical note/layout commit. */
export type ConflictCopyRequest=
 | {kind:'canvas';local:WorkspaceDocument;remote:WorkspaceDocument;pending:unknown[]}
 | {kind:'drafts';local:DraftEnvelope;remote:DraftEnvelope;pending:unknown[]};
export type ConflictCopyResult=
 | {status:'saved';path:string;bytes:number;sha256:string}
 | {status:'error';code:string;message:string};
export type PreserveConflictCopy=(request:ConflictCopyRequest)=>Promise<ConflictCopyResult>;
export interface ConflictCopyApi {saveConflictCopy:PreserveConflictCopy}

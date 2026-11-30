import type {ViewCommand,WorkspaceDocument} from './workspace';
import type {CanvasDiagnostic} from './canvas-diagnostic';
export interface CanvasLoadResult{status:'ready'|'read_only'|'error';document:WorkspaceDocument|null;persisted:boolean;message?:string;code?:string;diagnostic?:CanvasDiagnostic}
export interface CanvasCommitRequest{expectedRevision:number;idempotencyKey:string;command:ViewCommand}
export interface CanvasCommitResult{status:'saved'|'conflict'|'read_only'|'error';document:WorkspaceDocument|null;replayed?:boolean;message?:string;code?:string;diagnostic?:CanvasDiagnostic}
export interface CanvasApi{
 loadCanvas():Promise<CanvasLoadResult>;
 commitCanvas(request:CanvasCommitRequest):Promise<CanvasCommitResult>;
 onBeforeClose(listener:()=>Promise<boolean>):()=>void;
 /** Synchronous content check after every asynchronous saver, immediately before the native reply. */
 onFinalizeClose?(listener:()=>boolean):()=>void;
 onCloseCancelled(listener:()=>void):()=>void;
}

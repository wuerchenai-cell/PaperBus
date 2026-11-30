import {z} from 'zod';
/** Metadata only: no arbitrary errors, messages, URLs, paths or content. */
export const UiProblemSchema=z.object({
 id:z.string().regex(/^PB-UI-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/),
 at:z.string().datetime(),
 surface:z.enum(['workbench','note','pdf','image','html','compare','web','map','tool']),
 event:z.enum(['render','async']),
 kind:z.enum(['Error','TypeError','RangeError','ReferenceError','SyntaxError']),
}).strict();
export type UiProblem=z.infer<typeof UiProblemSchema>;
export const UiProblemFileSchema=z.object({format:z.literal('paperbus-ui-diagnostic-v1'),entries:z.array(UiProblemSchema).max(100)}).strict();
export type UiProblemWriteResult={status:'saved'}|{status:'error';code:'UI_DIAGNOSTIC_UNAVAILABLE'};
export type UiProblemReadResult={status:'ready';entries:UiProblem[]}|{status:'error';code:'UI_DIAGNOSTIC_UNAVAILABLE'};
export type UiProblemExportResult={status:'exported';bytes:number;sha256:string}|{status:'cancelled'}|{status:'error';code:'UI_DIAGNOSTIC_UNAVAILABLE'|'UI_DIAGNOSTIC_EXPORT_BUSY'|'UI_DIAGNOSTIC_TARGET_EXISTS'|'UI_DIAGNOSTIC_EXPORT_FAILED'};
export interface UiProblemApi {
 recordUiProblem?:(entry:UiProblem)=>Promise<UiProblemWriteResult>;
 readUiProblems?:()=>Promise<UiProblemReadResult>;
 exportUiProblems?:()=>Promise<UiProblemExportResult>;
}

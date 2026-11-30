import {z} from 'zod';import {IdSchema} from './workspace';
export const FormulaOcrRequestSchema=z.object({requestId:IdSchema,assetId:IdSchema,assetSha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export const FormulaOcrCancelSchema=z.object({requestId:IdSchema}).strict();
export type FormulaOcrRequest=z.infer<typeof FormulaOcrRequestSchema>;
export type FormulaOcrResult={status:'recognized';requestId:string;assetId:string;assetSha256:string;latex:string;engine:string;elapsedMs:number;verification:'unreviewed'}|{status:'error'|'cancelled';code:string;message:string};
export interface FormulaOcrApi{recognizeFormula(request:FormulaOcrRequest):Promise<FormulaOcrResult>;cancelFormulaRecognition(request:{requestId:string}):Promise<{status:'cancelled'|'not_running'}>}

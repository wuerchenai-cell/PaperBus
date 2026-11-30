import {z} from 'zod';
export const WriterRecoveryRequestSchema=z.object({expectedToken:z.string().min(1).max(128),confirmed:z.literal(true)}).strict();
export type WriterRecoveryRequest=z.infer<typeof WriterRecoveryRequestSchema>;
export type WriterRecoveryFailure={status:'error';code:string;message:string};
export type WriterRecoveryState={status:'available'}|{status:'locked';ownerPid:number;ownerStopped:boolean;expectedToken:string}|WriterRecoveryFailure;
export type WriterRecoveryResult={status:'recovered'}|WriterRecoveryFailure;
export interface WriterRecoveryApi{readWriterRecovery():Promise<WriterRecoveryState>;recoverWriter(request:WriterRecoveryRequest):Promise<WriterRecoveryResult>}

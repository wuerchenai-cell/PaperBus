import{z}from'zod';
import{IdSchema,assertJson}from'./workspace';
import{RunParseSchema,ResolvePendingSchema,ProposeRepairSchema,ConfirmRepairSchema,RejectRepairSchema}from'./parse-api';
export const PARSE_RECOVERY_FILE='drafts/parse-drafts.json';
export const PARSE_RECOVERY_LIMITS={rawBytes:20*1024*1024,recordBytes:64*1024*1024,journalBytes:128*1024*1024,entries:32}as const;
const generation=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER-2);
export const ParseRecoveryIdentitySchema=z.object({viewId:IdSchema,paperVersionId:IdSchema,assetSha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export type ParseRecoveryIdentity=z.infer<typeof ParseRecoveryIdentitySchema>;
export const parseRecoveryKey=(i:ParseRecoveryIdentity)=>JSON.stringify([i.viewId,i.paperVersionId,i.assetSha256]);
export const ParseRecoveryFieldsSchema=z.object({offlineJson:z.string().max(PARSE_RECOVERY_LIMITS.rawBytes),actionNote:z.string().max(2000)}).strict().superRefine((v,c)=>{if(new TextEncoder().encode(v.offlineJson).length>PARSE_RECOVERY_LIMITS.rawBytes)c.addIssue({code:'custom',message:'Raw parse draft exceeds the 20MiB UTF-8 limit'});});
export type ParseRecoveryFields=z.infer<typeof ParseRecoveryFieldsSchema>;
export const ParseRecoveryOperationSchema=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('run'),request:RunParseSchema}).strict(),
 z.object({kind:z.literal('resolve'),request:ResolvePendingSchema}).strict(),
 z.object({kind:z.literal('propose'),request:ProposeRepairSchema}).strict(),
 z.object({kind:z.literal('confirm'),request:ConfirmRepairSchema}).strict(),
 z.object({kind:z.literal('reject'),request:RejectRepairSchema}).strict(),
]);
export type ParseRecoveryOperation=z.infer<typeof ParseRecoveryOperationSchema>;
// RunParse validation trims parser metadata and defaults blocks. Recovery must
// validate those rules while retaining the exact original request for replay.
const OriginalOperationSchema=z.custom<ParseRecoveryOperation>(v=>ParseRecoveryOperationSchema.safeParse(v).success,'Invalid original parse operation');
const canonical=(v:unknown):unknown=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,canonical(x)])):v;
export const parseRecoveryFingerprintText=(v:unknown)=>JSON.stringify(canonical(v));
export const ParseRecoveryRecordSchema=z.object({identity:ParseRecoveryIdentitySchema,fields:ParseRecoveryFieldsSchema,editVersion:generation.default(0),pending:z.object({operation:OriginalOperationSchema,submitted:ParseRecoveryFieldsSchema,submittedVersion:generation.default(0)}).strict().nullable()}).strict().superRefine((r,c)=>{
 const bad=(message:string)=>c.addIssue({code:'custom',message});const p=r.pending;if(!p)return;
 if(p.submittedVersion>r.editVersion)bad('Submitted version exceeds the current draft');
 const op=p.operation;
 if(op.kind==='run'){
  if(op.request.paperVersionId!==r.identity.paperVersionId)bad('Parse request has a different paper identity');
  if(op.request.adapterKind==='offline_import')try{const raw=JSON.parse(p.submitted.offlineJson);if(parseRecoveryFingerprintText(raw)!==parseRecoveryFingerprintText(op.request.offlinePayload))bad('Original offline request differs from its submitted text');}catch{bad('Submitted offline import is not valid JSON');}
 }else if(op.kind==='resolve'||op.kind==='confirm'||op.kind==='reject')if(op.request.note!==p.submitted.actionNote)bad('Original operation note differs from its submitted text');
});
export type ParseRecoveryRecord=z.infer<typeof ParseRecoveryRecordSchema>;
export const ParseRecoveryMutationSchema=z.discriminatedUnion('action',[
 z.object({action:z.literal('put'),record:ParseRecoveryRecordSchema,expectedGeneration:generation,requestId:IdSchema}).strict(),
 z.object({action:z.literal('remove'),identity:ParseRecoveryIdentitySchema,expectedGeneration:generation,requestId:IdSchema}).strict(),
]);
export type ParseRecoveryMutation=z.infer<typeof ParseRecoveryMutationSchema>;
export interface ParseRecoveryVersion{identity:ParseRecoveryIdentity;generation:number}
export interface ParseRecoverySummary extends ParseRecoveryVersion{hasPending:boolean;offlineBytes:number;noteCharacters:number}
export interface ParseRecoveryFailure{status:'error'|'conflict'|'read_only';code:string;message:string;persisted:boolean;definitive?:boolean}
export type ParseRecoveryListResult={status:'ready';entries:ParseRecoverySummary[];versions:ParseRecoveryVersion[];persisted:boolean}|ParseRecoveryFailure;
export type ParseRecoveryReadResult={status:'ready';record:ParseRecoveryRecord|null;generation:number;persisted:boolean}|ParseRecoveryFailure;
export type ParseRecoveryCommitResult={status:'saved';generation:number;versions:ParseRecoveryVersion[];persisted:true;replayed:boolean}|ParseRecoveryFailure;
export interface ParseRecoveryApi{
 loadParseRecovery():Promise<ParseRecoveryListResult>;
 readParseRecovery(identity:ParseRecoveryIdentity):Promise<ParseRecoveryReadResult>;
 commitParseRecovery(request:ParseRecoveryMutation):Promise<ParseRecoveryCommitResult>;
 exportParseRecoveryInput(request:{identity:ParseRecoveryIdentity;fields:ParseRecoveryFields}):Promise<{status:'exported';filePath:string;bytes:number;sha256:string}|{status:'cancelled'}|{status:'error';code:string;message:string}>;
}
/** Validate without replacing the original request with Zod's trimmed/defaulted output. */
export function assertParseRecoveryRecord(raw:unknown):asserts raw is ParseRecoveryRecord{assertJson(raw);ParseRecoveryRecordSchema.parse(raw);}

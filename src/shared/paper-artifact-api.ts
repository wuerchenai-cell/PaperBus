import {PackageImportOriginSchema} from './package-import-api';
import{z}from'zod';import{IdSchema,RevisionSchema}from'./workspace';
export const PaperArtifactSchema=z.object({schema_version:z.literal('1.0'),package_import:PackageImportOriginSchema.optional(),entity_type:z.literal('paper_artifact'),id:IdSchema,revision:RevisionSchema,created_at:z.string().datetime({offset:true}),updated_at:z.string().datetime({offset:true}),lifecycle:z.enum(['active','archived','deleted']),title:z.string().min(1).max(300),artifact_kind:z.enum(['skim','deep']),paper_version_id:IdSchema,asset_sha256:z.string().regex(/^[a-f0-9]{64}$/),note_id:IdSchema,creation_request_id:IdSchema,registration_fingerprint:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export type PaperArtifactRecord=z.infer<typeof PaperArtifactSchema>;
export const ArtifactSourceSchema=z.object({paperVersionId:IdSchema,assetSha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export const RegisterPaperArtifactSchema=ArtifactSourceSchema.extend({kind:z.enum(['skim','deep']),noteId:IdSchema,expectedRevision:RevisionSchema,requestId:IdSchema}).strict();
export type ArtifactSource=z.infer<typeof ArtifactSourceSchema>;export type RegisterPaperArtifactRequest=z.infer<typeof RegisterPaperArtifactSchema>;
export type PaperArtifactFailure={status:'error'|'conflict';code:string;message:string};
export type PaperArtifactList={status:'ready'|'read_only';revision:number;artifacts:PaperArtifactRecord[];unavailable:{id:string;reason:string}[];message?:string}|PaperArtifactFailure;
export type RegisterPaperArtifactResult={status:'registered'|'existing';revision:number;artifact:PaperArtifactRecord}|PaperArtifactFailure;
export interface PaperArtifactApi{listPaperArtifacts(source:ArtifactSource):Promise<PaperArtifactList>;registerPaperArtifact(request:RegisterPaperArtifactRequest):Promise<RegisterPaperArtifactResult>}

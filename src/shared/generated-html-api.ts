import{z}from'zod';import{IdSchema,RevisionSchema}from'./workspace';import{ArtifactSourceSchema}from'./paper-artifact-api';import{AiProvenanceSchema}from'./ai-reading-api';import type{HtmlMetadata,HtmlFailure}from'./html-artifact-api';
const sha=z.string().regex(/^[a-f0-9]{64}$/);
export const GeneratedFromSchema=z.object({version:z.literal(1),kind:z.literal('committed_note_snapshot'),note_id:IdSchema,note_revision:RevisionSchema,body_sha256:sha,source_store_revision:RevisionSchema,source_commit_id:z.string().regex(/^c_[a-f0-9]{32}$/),note_object_sha256:sha,paper_version_id:IdSchema,asset_sha256:sha,template:z.enum(['paperbus-reading-html@1','paperbus-reading-html@2','paperbus-reading-html@3','paperbus-reading-html@4','paperbus-reading-html@5']),request_sha256:sha,ai_provenance:AiProvenanceSchema.optional()}).strict();
export type GeneratedFrom=z.infer<typeof GeneratedFromSchema>;
export const GenerateHtmlSchema=ArtifactSourceSchema.extend({noteId:IdSchema,expectedNoteRevision:RevisionSchema,expectedRevision:RevisionSchema,requestId:IdSchema,confirmed:z.literal(true)}).strict();
export type GenerateHtmlRequest=z.infer<typeof GenerateHtmlSchema>;
export type GenerateHtmlResult={status:'generated'|'existing';artifact:HtmlMetadata;revision:number;losses:{code:string;message:string}[]}|HtmlFailure;
export interface GeneratedHtmlApi{generatePaperHtml(request:GenerateHtmlRequest):Promise<GenerateHtmlResult>}

/** External package import is an independent origin, never a fabricated AI task. */
import {z} from 'zod';
import {IdSchema,RevisionSchema} from './workspace';
import {InputKeySchema,PackageShaSchema,RelativeFileSchema} from './reading-package-api';
export const PackageImportOriginSchema=z.object({version:z.literal(1),import_id:IdSchema,artifact_key:InputKeySchema,source_kind:z.literal('external_package'),verification:z.literal('unreviewed')}).strict();
export type PackageImportOrigin=z.infer<typeof PackageImportOriginSchema>;
export const ReadingPackageImportRecordSchema=z.object({
 schema_version:z.literal('1.0'),entity_type:z.literal('reading_package_import'),id:IdSchema,revision:RevisionSchema,created_at:z.string().datetime({offset:true}),updated_at:z.string().datetime({offset:true}),lifecycle:z.enum(['active','archived','deleted']),
 package_id:IdSchema,request_id:IdSchema,preview_id:z.string().regex(/^rpp_[a-f0-9]{48}$/),expected_project_revision:RevisionSchema,
 content_fingerprint:PackageShaSchema,manifest_sha256:PackageShaSchema,source_bundle_id:InputKeySchema,source_bundle_revision:RevisionSchema,
 verification:z.literal('unreviewed'),source_kind:z.literal('external_package'),markdown_adapter:z.literal('local-images-v1').optional(),
 files:z.array(z.object({file:RelativeFileSchema,asset_id:IdSchema,sha256:PackageShaSchema,bytes:z.number().int().min(1).max(50*1024*1024)}).strict()).min(2).max(130),
 papers:z.array(z.object({key:InputKeySchema,paper_version_id:IdSchema,source_sha256:PackageShaSchema}).strict()).min(1).max(2),
 outputs:z.array(z.object({artifact_key:InputKeySchema,entity_id:IdSchema,entity_type:z.enum(['note','paper_artifact','paper_html','paper_map','asset']),initial_entity_sha256:PackageShaSchema}).strict()).max(128),
 counts:z.object({created:z.number().int().nonnegative(),reused:z.number().int().nonnegative(),notProvided:z.number().int().nonnegative()}).strict()
}).strict().superRefine((r,c)=>{
 if(new Set(r.files.map(f=>f.file)).size!==r.files.length||new Set(r.papers.map(p=>p.key)).size!==r.papers.length||new Set(r.outputs.map(o=>o.entity_id)).size!==r.outputs.length)c.addIssue({code:'custom',message:'duplicate package import identity'});
});
export type ReadingPackageImportRecord=z.infer<typeof ReadingPackageImportRecordSchema>;

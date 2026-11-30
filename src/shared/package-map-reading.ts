import{z}from'zod';import{IdSchema,ViewportSchema}from'./workspace';
export const PackageMapReadingSchema=z.object({version:z.literal(1),map_id:IdSchema,selected_node_id:IdSchema.nullable(),presentation:z.enum(['relations','overview']),layout:z.enum(['original','relations']),relation_viewport:ViewportSchema.optional()}).strict();
export type PackageMapReading=z.infer<typeof PackageMapReadingSchema>;

import{z}from'zod';
export const HtmlSourcePageMessageSchema=z.object({kind:z.literal('paperbus-html-source-page'),version:z.literal(1),token:z.string().regex(/^[a-f0-9]{64}$/),page:z.number().int().min(1).max(1000000)}).strict();
export type HtmlSourcePageMessage=z.infer<typeof HtmlSourcePageMessageSchema>;
/** Page is the PDF's physical 1-based page, not a printed page label. The source
 * identity comes exclusively from the registered HTML view, never its payload. */

import{z}from'zod';import{IdSchema,ResourceRefSchema,ViewportSchema}from'./workspace';
const offset=z.number().finite().min(0).max(1e9);
const ReadingPositionFieldsSchema=z.object({scroll_left:offset.optional(),scroll_top:offset.optional(),page_index:z.number().int().min(0).max(99999).optional(),pdf_scale:z.number().finite().min(.001).max(5).optional(),pdf_fit_mode:z.enum(['width','manual']).optional(),pdf_layout_mode:z.enum(['continuous','single','spread']).optional(),pdf_page_offset:offset.optional(),pdf_spread:z.enum(['single','facing']).optional(),pdf_cover_separate:z.boolean().optional(),reading_font_size:z.number().finite().min(12).max(28).optional(),note_presentation:z.enum(['read','edit']).optional()}).strict();
export const ReadingPositionSchema=ReadingPositionFieldsSchema.superRefine((value,context)=>{if(value.pdf_scale!==undefined&&value.pdf_scale<.25&&value.pdf_fit_mode!=='width')context.addIssue({code:z.ZodIssueCode.custom,path:['pdf_scale'],message:'sub-25% scale requires width fit'});});
export type ReadingPosition=z.infer<typeof ReadingPositionSchema>;
export const HtmlReadingReturnSchema=z.object({version:z.literal(1),workspaceId:IdSchema,ownerId:IdSchema,sourceViewId:IdSchema,sourceNoteId:IdSchema.optional(),paperVersionId:IdSchema,assetSha256:z.string().regex(/^[a-f0-9]{64}$/),ownerRefs:z.string().max(131072),presentation:z.enum(['canvas','docked','focus']),focusViewId:IdSchema.nullable(),viewport:ViewportSchema.strict(),ownerToolType:z.string().min(1).max(100),ownerToolVersion:z.string().min(1).max(100),ownerStateVersion:z.number().int().min(1),mode:z.enum(['original','skim','deep','canvas']).optional(),readingPosition:ReadingPositionSchema.optional()}).strict().superRefine((r,c)=>{try{const refs=z.array(ResourceRefSchema.strict()).max(200).parse(JSON.parse(r.ownerRefs));if(!refs.some(ref=>(ref.paper_version_id===r.paperVersionId||ref.entity_type==='paper_version'&&ref.entity_id===r.paperVersionId)&&(!ref.asset_sha256||ref.asset_sha256===r.assetSha256)))throw Error('source');}catch{c.addIssue({code:z.ZodIssueCode.custom,message:'invalid reading source identity'});}});
export type StoredHtmlReadingReturn=z.infer<typeof HtmlReadingReturnSchema>;
export type ReadingOrigin=Omit<StoredHtmlReadingReturn,'version'>;
/** Store only bounded reading geometry. Never copy body, form input or scripts. */
export function readingPosition(raw:unknown):ReadingPosition{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return{};const out:Record<string,unknown>={};
 for(const key of Object.keys(ReadingPositionFieldsSchema.shape)){const value=(raw as Record<string,unknown>)[key];if(value!==undefined&&ReadingPositionFieldsSchema.shape[key as keyof typeof ReadingPositionFieldsSchema.shape].safeParse(value).success)out[key]=value;}
 if(typeof out.pdf_scale==='number'&&out.pdf_scale<.25&&out.pdf_fit_mode!=='width')delete out.pdf_scale;
 return ReadingPositionSchema.parse(out);
}

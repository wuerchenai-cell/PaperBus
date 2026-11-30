import{z}from'zod';import{IdSchema}from'./workspace';
export const NATIVE_NOTE_LAYOUT_FILE='layout/native-note-windows.json';
export const NativeNoteSlotSchema=z.object({noteId:IdSchema,viewId:IdSchema,bounds:z.object({x:z.number().finite().int().min(-100000).max(100000),y:z.number().finite().int().min(-100000).max(100000),width:z.number().int().positive().max(100000),height:z.number().int().positive().max(100000)}).strict()}).strict();
export const NativeNoteLayoutSchema=z.object({format:z.literal(1),revision:z.number().int().positive().max(Number.MAX_SAFE_INTEGER),slots:z.array(NativeNoteSlotSchema).max(128)}).strict().superRefine((v,ctx)=>{if(new Set(v.slots.map(s=>s.viewId)).size!==v.slots.length)ctx.addIssue({code:'custom',message:'Duplicate native window view identity'});});
export type NativeNoteSlot=z.infer<typeof NativeNoteSlotSchema>;

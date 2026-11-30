import{z}from'zod';import{randomUUID}from'node:crypto';import{VaultStore}from'../store/VaultStore';import{atomic,checkedPath,encode}from'../store/storage-io';import{readBoundedFile}from'../store/bounded-file';import{IdSchema}from'../../shared/workspace';
import{NativeNoteLayoutSchema as format,NativeNoteSlotSchema as slot,type NativeNoteSlot}from'../../shared/native-note-layout';
export type{NativeNoteSlot}from'../../shared/native-note-layout';
/** Window metadata only. Canonical note bodies and drafts remain in their existing stores. */
export class NativeNoteLayoutStore{
 private constructor(private readonly vault:VaultStore){}
 static async open(root:string){return new NativeNoteLayoutStore(await VaultStore.openExisting(root));}
 private async read(){try{const f=await checkedPath(this.vault.root,'layout/native-note-windows.json'),raw=JSON.parse((await readBoundedFile(f,256*1024)).toString('utf8')),v=format.parse(raw);if(new Set(v.slots.map(s=>s.viewId)).size!==v.slots.length)throw Error('Duplicate native view identity');return v;}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return{format:1 as const,revision:1,slots:[]as NativeNoteSlot[]};throw e;}}
 private async write(v:z.infer<typeof format>){if(v.revision>=Number.MAX_SAFE_INTEGER)throw Error('Native window metadata exhausted');await atomic(this.vault.root,'layout/native-note-windows.json',encode(format.parse({...v,revision:v.revision+1})),{windowsRenameRetries:5});}
 async reserve(noteId:string,occupied:readonly string[]){IdSchema.parse(noteId);return this.vault.withWriter(async()=>{const state=await this.read(),old=[...state.slots].reverse().find(s=>s.noteId===noteId&&!occupied.includes(s.viewId));if(old)return structuredClone(old);const entry:NativeNoteSlot={noteId,viewId:'v_nwin_'+randomUUID().replaceAll('-',''),bounds:{x:120,y:100,width:850,height:680}};state.slots.push(entry);await this.write(state);return structuredClone(entry);});}
 async save(raw:NativeNoteSlot){const entry=slot.parse(raw);await this.vault.withWriter(async()=>{const state=await this.read(),old=state.slots.find(s=>s.viewId===entry.viewId);if(old&&old.noteId!==entry.noteId)throw Error('Native view belongs to another note');state.slots=state.slots.filter(s=>s.viewId!==entry.viewId);state.slots.push(entry);await this.write(state);});}
}

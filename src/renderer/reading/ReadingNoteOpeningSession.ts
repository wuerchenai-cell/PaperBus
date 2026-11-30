import type {PaperAsset,NoteRecord} from '../../shared/workspace-api';

/** Retains only the ID of a saved note until its view opens. Creation itself
 * remains in the existing durable NoteCreationSession and canonical writer. */
export class ReadingNoteOpeningSession{
 private saved=new Map<string,string>();
 private busy=false;
 constructor(private options:{create:(paper:PaperAsset)=>Promise<NoteRecord|null>;read:()=>Promise<readonly NoteRecord[]>;open:(note:NoteRecord)=>Promise<void>;context:()=>string|null}){}
 async run(paper:PaperAsset):Promise<boolean>{
  if(this.busy)return false;
  const context=this.options.context();if(!context)return false;
  const source=structuredClone(paper),key=JSON.stringify([context,source.paperVersionId,source.sha256]);this.busy=true;
  try{
   let id=this.saved.get(key);
   if(!id){const note=await this.options.create(source);if(!note)return false;if(note.entity_type!=='note'||note.note_scope!=='paper'||note.paper_version_id!==source.paperVersionId)throw Error('READING_NOTE_WRONG_SOURCE');id=note.id;this.saved.set(key,id);}
   if(this.options.context()!==context)throw Error('READING_NOTE_PROJECT_CHANGED');
   const current=(await this.options.read()).find(n=>n.id===id&&n.entity_type==='note'&&n.lifecycle==='active'&&n.note_scope==='paper'&&n.paper_version_id===source.paperVersionId);
   if(!current)throw Error('READING_NOTE_SAVED_BUT_UNAVAILABLE');
   if(this.options.context()!==context)throw Error('READING_NOTE_PROJECT_CHANGED');
   await this.options.open(current);if(this.options.context()!==context)throw Error('READING_NOTE_PROJECT_CHANGED');
   this.saved.delete(key);return true;
  }finally{this.busy=false;}
 }
}

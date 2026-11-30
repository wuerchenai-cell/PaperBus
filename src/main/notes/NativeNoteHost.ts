import {noteOriginOf} from '../../domain/notes/note-origin';
import {NoteConnectionsRequestSchema,OpenNoteConnectionSchema} from '../../shared/note-connections-api';
import type{WorkspaceService}from'../workspace/WorkspaceService';import type{DraftJournalStore}from'../workspace/DraftJournalStore';import type{DraftLoadResult,DraftCommitResult}from'../../shared/draft-api';import{assertJson,IdSchema}from'../../shared/workspace';
import {FormulaOcrRequestSchema,FormulaOcrCancelSchema} from '../../shared/formula-ocr-api';
import {NoteHistoryListSchema,NoteHistoryReadSchema} from '../../shared/note-history-api';
import{NativeSaveSchema,NativeCopySchema,NativeDraftMutationSchema,type NativeBinding}from'../../shared/native-note-runtime';
import {boundDraftConflict} from './NativeDraftConflict';
import type {PreserveConflictCopy,ConflictCopyResult} from '../../shared/conflict-copy-api';
/** A bound port over the real canonical store. No second note repository or revision authority. */
export class NativeNoteHost{
 private preparedImages=new Map<string,Set<string>>();
 constructor(private readonly workspace:Pick<WorkspaceService,'snapshot'|'saveNote'>&Partial<Pick<WorkspaceService,'readAsset'|'writeAsset'|'listNoteHistory'|'readNoteHistory'|'recognizeFormula'|'cancelFormulaRecognition'|'cancelFormulaRecognitionOwner'|'listNoteConnections'|'resolveNoteConnection'>>,private readonly drafts:Pick<DraftJournalStore,'load'|'commit'>,private readonly preserveDraftConflict?:PreserveConflictCopy){}
 async saveDraftConflict(binding:NativeBinding,raw:unknown):Promise<ConflictCopyResult>{
  try{
   const request=boundDraftConflict(binding,raw);await this.read(binding);
   if(!this.preserveDraftConflict)return{status:'error',code:'NATIVE_DRAFT_RECOVERY_UNAVAILABLE',message:'本窗口暂不能保存双方草稿副本，冲突与当前输入保持。'};
   return await this.preserveDraftConflict(request);
  }catch(error){
   const rawCode=(error as Error)?.message,code=typeof rawCode==='string'&&/^NATIVE_DRAFT_RECOVERY_[A-Z_]+$/.test(rawCode)?rawCode:'NATIVE_DRAFT_RECOVERY_INVALID';
   return{status:'error',code,message:'未确认本窗口的双方草稿副本，当前输入和冲突保持；未访问其他笔记或窗口。'};
  }
 }
 private imageKey(binding:NativeBinding){return binding.noteId+'/'+binding.viewId;}
 async hasBoundEvidence(binding:NativeBinding,raw:unknown):Promise<boolean>{
  const id=IdSchema.parse(raw),note=await this.read(binding);
  const contains=(node:any):boolean=>Boolean(node&&typeof node==='object'&&(node.node_type==='evidence_ref'&&node.evidence_id===id||Array.isArray(node.children)&&node.children.some(contains)));
  if(contains(note.body.root))return true;
  const own=await this.loadDrafts(binding);
  return Boolean(own.document?.drafts.some(draft=>contains((draft.body as any).root))||own.trash?.some(entry=>contains((entry.record.body as any).root)));
 }
 release(binding:NativeBinding){this.workspace.cancelFormulaRecognitionOwner?.('native:'+this.imageKey(binding));this.preparedImages.delete(this.imageKey(binding));}
 async writeAsset(binding:NativeBinding,raw:unknown){await this.read(binding);if(!this.workspace.writeAsset)throw Error('Image writer unavailable');const result=await this.workspace.writeAsset(raw);if(result.status==='saved'){const key=this.imageKey(binding),ids=this.preparedImages.get(key)??new Set<string>();if(ids.size>=256)ids.delete(ids.values().next().value!);ids.add(result.assetId);this.preparedImages.set(key,ids);}return result;}
 async readAsset(binding:NativeBinding,id:string){
  const note=await this.read(binding);if(!this.workspace.readAsset)throw Error('Image reader unavailable');
  const contains=(node:any):boolean=>Boolean(node&&typeof node==='object'&&(node.node_type==='image'&&node.asset_id===id||Array.isArray(node.children)&&node.children.some(contains)));
  if(!this.preparedImages.get(this.imageKey(binding))?.has(id)&&!contains(note.body.root)){
   const own=await this.loadDrafts(binding);if(!own.document?.drafts.some(draft=>contains((draft.body as any).root))&&!own.trash?.some(entry=>contains((entry.record.body as any).root)))throw Error('Image is not bound to this note or durable draft');
  }
  return this.workspace.readAsset(id);
 }
 async recognizeFormula(binding:NativeBinding,raw:unknown){const r=FormulaOcrRequestSchema.parse(raw);await this.readAsset(binding,r.assetId);if(!this.workspace.recognizeFormula)throw Error('Formula recognizer unavailable');return this.workspace.recognizeFormula(r,'native:'+this.imageKey(binding));}
 cancelFormulaRecognition(binding:NativeBinding,raw:unknown){const r=FormulaOcrCancelSchema.parse(raw);if(!this.workspace.cancelFormulaRecognition)throw Error('Formula recognizer unavailable');return this.workspace.cancelFormulaRecognition(r,'native:'+this.imageKey(binding));}
 async listNoteHistory(binding:NativeBinding,raw:unknown){const r=NoteHistoryListSchema.parse(raw);if(r.noteId!==binding.noteId)throw Error('Unbound note history');await this.read(binding);if(!this.workspace.listNoteHistory)throw Error('Note history unavailable');return this.workspace.listNoteHistory(r);}
 async readNoteHistory(binding:NativeBinding,raw:unknown){const r=NoteHistoryReadSchema.parse(raw);if(r.noteId!==binding.noteId)throw Error('Unbound note history');await this.read(binding);if(!this.workspace.readNoteHistory)throw Error('Note history unavailable');const result=await this.workspace.readNoteHistory(r);if(result.status==='ready'){if(result.note.id!==binding.noteId)throw Error('Wrong historical note');const ids=this.preparedImages.get(this.imageKey(binding))??new Set<string>();const walk=(n:any)=>{if(n.node_type==='image'&&typeof n.asset_id==='string'){if(ids.size>=256)ids.delete(ids.values().next().value!);ids.add(n.asset_id);}for(const child of n.children??[])walk(child);};walk(result.note.body.root);this.preparedImages.set(this.imageKey(binding),ids);}return result;}
 async listNoteConnections(binding:NativeBinding,raw:unknown){const r=NoteConnectionsRequestSchema.parse(raw);if(r.noteId!==binding.noteId)throw Error('Unbound note connections');await this.read(binding);if(!this.workspace.listNoteConnections)throw Error('Note connections unavailable');return this.workspace.listNoteConnections(r);}
 async resolveNoteConnection(binding:NativeBinding,raw:unknown){const r=OpenNoteConnectionSchema.parse(raw);if(r.noteId!==binding.noteId)throw Error('Unbound note connection');await this.read(binding);if(!this.workspace.resolveNoteConnection)throw Error('Note connections unavailable');return this.workspace.resolveNoteConnection(r);}
 async read(binding:NativeBinding){const n=(await this.workspace.snapshot()).notes.find(n=>n.id===binding.noteId&&n.lifecycle==='active');if(!n)throw Error('Native note no longer available');return n;}
 async snapshot(binding:NativeBinding){const s=await this.workspace.snapshot(),notes=s.notes.filter(n=>n.id===binding.noteId),byId=new Map(s.notes.map(n=>[n.id,n]));return{...s,notes,papers:[],noteOrigins:Object.fromEntries(notes.map(n=>[n.id,noteOriginOf(n,id=>byId.get(id))]))};}
 async save(binding:NativeBinding,raw:unknown){assertJson(raw);const r=NativeSaveSchema.parse(raw);if(r.noteId!==binding.noteId||r.viewId!==binding.viewId)throw Error('Unbound note or view');await this.read(binding);const{viewId,...input}=r;return this.workspace.saveNote(input);}
 private filter<T extends DraftLoadResult|DraftCommitResult>(binding:NativeBinding,r:T):T{const own=(v:{note_id:string;view_id:string})=>v.note_id===binding.noteId&&v.view_id===binding.viewId;return{...r,...(r.trash?{trash:r.trash.filter(entry=>own(entry.record))}:{}),document:r.document?{...r.document,drafts:r.document.drafts.filter(own)}:null,versions:r.versions.filter(own)};}
 async loadDrafts(binding:NativeBinding){return this.filter(binding,await this.drafts.load());}
 async commitDraft(binding:NativeBinding,raw:unknown){assertJson(raw);const r=NativeDraftMutationSchema.parse(raw),identity=r.action==='put'?r.draft:r.identity;if(identity.note_id!==binding.noteId||identity.view_id!==binding.viewId||r.action==='restore_recycled'&&r.sourceViewId!==binding.viewId)throw Error('Unbound draft identity');return this.filter(binding,await this.drafts.commit(r));}
 async copy(binding:NativeBinding,raw:unknown){assertJson(raw);const r=NativeCopySchema.parse(raw),n=await this.read(binding),state=await this.loadDrafts(binding),matches=(body:unknown)=>JSON.stringify(body)===JSON.stringify(r.body);if(state.status!=='ready'||!state.document?.drafts.some(d=>matches(d.body))&&!state.trash?.some(entry=>matches(entry.record.body)))throw Error('Copy requires this window durable draft');const{noteId,...input}=r;return this.workspace.saveNote({...input,...(n.paper_version_id?{paperVersionId:n.paper_version_id}:{})});}
}

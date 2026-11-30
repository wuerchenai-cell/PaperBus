import type{NativeNoteWindowInitData,NativeNoteUpdatedEvent}from'./native-note-api';
import type{NativeNoteEvent}from'../main/notes/NativeNoteWindowHostManager';
export type NativeNoteUiCommand='save'|'undo'|'redo'|'toggle-reading'|'history';
export interface NativeNoteUiCommandEvent{noteId:string;viewId:string;command:NativeNoteUiCommand}
export interface NativeNoteWindowPort{onCommand?(callback:(event:NativeNoteUiCommandEvent)=>void):()=>void;init():Promise<NativeNoteWindowInitData>;resetToPrimary():Promise<void>;jumpEvidence(id:string):Promise<boolean>;onNoteUpdated(callback:(event:NativeNoteUpdatedEvent)=>void):()=>void;}
export interface NativeNoteWorkspacePort{openNativeNote?(input:{noteId:string}):Promise<{status:'opened';noteId:string;windowId:string;viewId:string}>;onNativeNoteEvent?(callback:(event:NativeNoteEvent)=>void):()=>void;}
declare global{interface Window{paperbusNativeNote?:NativeNoteWindowPort}}

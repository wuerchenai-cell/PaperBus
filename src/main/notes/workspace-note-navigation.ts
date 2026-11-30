import type {BrowserWindow} from 'electron';
import type {NativeNoteEvent} from './NativeNoteWindowHostManager';

type ReadingWindow = Pick<BrowserWindow, 'isDestroyed' | 'isMinimized' | 'restore' | 'show' | 'focus' | 'close'>;

/** A delivery receipt confirms transfer to this workspace, not PDF rendering. */
export function deliverNativeNoteEvent(window:(ReadingWindow & Pick<BrowserWindow,'webContents'>)|null,event:NativeNoteEvent,expectedUrl:string,ready=true):boolean {
  try {
    if(!ready||!window||window.isDestroyed()||window.webContents.isDestroyed()||window.webContents.getURL()!==expectedUrl)return false;
    if(event.kind==='evidence'&&!revealReadingWorkspace(window))return false;
    window.webContents.send('workspace:native-note-event',event);
    return true;
  } catch { return false; }
}

/** Bring back the existing workspace, keeping this note and its draft alive. */
export function revealReadingWorkspace(window: ReadingWindow | null): boolean {
  if (!window || window.isDestroyed()) return false;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  return true;
}

/** Deliberately call close, not destroy/quit. The application owner retains
 * responsibility for renderer save and every native note's close check. */
export function requestWorkspaceClose(window: Pick<BrowserWindow, 'isDestroyed' | 'close'> | null): boolean {
  if (!window || window.isDestroyed()) return false;
  window.close();
  return true;
}

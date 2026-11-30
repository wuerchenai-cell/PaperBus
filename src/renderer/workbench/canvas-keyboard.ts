import{CanvasShortcutsSchema,DEFAULT_CANVAS_SHORTCUTS,type CanvasShortcuts}from'../../shared/canvas-shortcuts';
type KeyInput={key:string;target:EventTarget|null;ctrlKey?:boolean;metaKey?:boolean;altKey?:boolean;shiftKey?:boolean;isComposing?:boolean;keyCode?:number};
export function canvasKeyAction(e:KeyInput,custom?:CanvasShortcuts):'remove'|'zoom-in'|'zoom-out'|'reset'|'all'|'selected'|'undo'|'redo'|'focus'|'duplicate'|null{
 if(e.isComposing||e.keyCode===229||e.altKey)return null;
 const el=e.target instanceof Element?e.target:null;
 if(el?.closest('button,a,input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="dialog"],[role="alertdialog"],[role="menu"],.wb-window-body,.wb-focus-content'))return null;
 const modifier=e.ctrlKey||e.metaKey;
 const keys=custom&&CanvasShortcutsSchema.safeParse(custom).success?custom:DEFAULT_CANVAS_SHORTCUTS,pressed=(modifier?'Ctrl+':'')+(e.shiftKey?'Shift+':'')+(e.key.length===1?e.key.toUpperCase():e.key);
 for(const action of['all','selected','focus','duplicate']as const)if(keys[action]===pressed)return action;
 if(modifier){if(e.key.toLowerCase()==='z')return e.shiftKey?'redo':'undo';if(e.key.toLowerCase()==='y')return'redo';if(e.key==='='||e.key==='+')return'zoom-in';if(e.key==='-')return'zoom-out';if(e.key==='0')return'reset';if(e.key.toLowerCase()==='w')return'remove';return null;}
 if(e.key==='Delete')return'remove';return null;
}

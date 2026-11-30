import type{NativeNoteLayoutStore}from'./NativeNoteLayoutStore';
import{BrowserWindow,Menu,screen,ipcMain,type IpcMainInvokeEvent}from'electron';import{randomUUID}from'node:crypto';import{z}from'zod';import{IdSchema,assertJson}from'../../shared/workspace';import{NativeOpenSchema,type NativeBinding}from'../../shared/native-note-runtime';import type{NativeNoteHost}from'./NativeNoteHost';import type{ManualAnswerService}from'../ai/ManualAnswerService';
import {createNativeNoteMenu,type NativeNoteMenuNavigation} from './createNativeNoteMenu';
export const NATIVE_NOTE_URL='paperbus://app/note-window.html';
export type NativeNoteEvent={kind:'updated';noteId:string}|{kind:'evidence';noteId:string;evidenceId:string};
type Bounds={x:number;y:number;width:number;height:number};
export function clampBoundsToDisplays(b:Bounds,ds:{workArea:Bounds}[],primary:{workArea:Bounds}):Bounds{const p=primary.workArea,area=ds.find(d=>Math.min(b.x+b.width,d.workArea.x+d.workArea.width)-Math.max(b.x,d.workArea.x)>=100&&Math.min(b.y+b.height,d.workArea.y+d.workArea.height)-Math.max(b.y,d.workArea.y)>=100)?.workArea??p;const width=Math.min(Math.max(420,b.width),area.width),height=Math.min(Math.max(320,b.height),area.height);return{x:Math.min(Math.max(area.x,b.x),area.x+area.width-width),y:Math.min(Math.max(area.y,b.y),area.y+area.height-height),width,height};}
type Entry=NativeBinding&{menu?:Menu;windowId:string;browserWindow:BrowserWindow;bounds:Bounds;closing:boolean;pending:Map<string,{resolve:(ok:boolean)=>void;timer:ReturnType<typeof setTimeout>}>};
interface Options extends NativeNoteMenuNavigation{canOpen?:()=>boolean;recordUiProblem?:(value:unknown)=>Promise<import('../../shared/ui-problem-api').UiProblemWriteResult>;layout?:NativeNoteLayoutStore;host:NativeNoteHost;preloadPath:string;rendererUrl?:string;notify?:(event:NativeNoteEvent)=>void|boolean;readManualAnswer?:ManualAnswerService['read']}
/** Actual-store adapter over the candidate shell; per-view draft port and a fail-closed close handshake. */
export class NativeNoteWindowManager{
 private windows=new Map<string,Entry>();private senders=new Map<number,string>();private channels:string[]=[];private closed=false;
 constructor(private readonly options:Options){if(options.rendererUrl&&options.rendererUrl!==NATIVE_NOTE_URL)throw Error('Native note renderer must be local fixed URL');}
 getWindow(id:string){return this.windows.get(id);}
 get size(){return this.windows.size;}
 private applyMenu(entry:Entry){
  const win=entry.browserWindow;
  if(process.platform==='darwin'||win.isDestroyed()||typeof win.setMenu!=='function')return;
  const ready=()=>!this.closed&&!entry.closing&&!entry.pending.size&&!win.isDestroyed()&&win.webContents.getURL()===NATIVE_NOTE_URL;
  const navigationReady=()=>ready()&&![...this.windows.values()].some(other=>other.pending.size>0);
  entry.menu??=Menu.buildFromTemplate(createNativeNoteMenu(command=>{
   if(!ready())return;
   win.webContents.send('native-note:ui-command',{noteId:entry.noteId,viewId:entry.viewId,command});
  },()=>{if(!win.isDestroyed())win.close();},{
   ...(this.options.returnToWorkspace?{returnToWorkspace:()=>{if(navigationReady())this.options.returnToWorkspace!();}}:{}),
   ...(this.options.requestQuit?{requestQuit:()=>{if(navigationReady())this.options.requestQuit!();}}:{}),
  }));
  win.setMenu(entry.menu);win.setAutoHideMenuBar(false);win.setMenuBarVisibility(true);
 }
 refreshMenus(){for(const entry of this.windows.values())this.applyMenu(entry);}
 private canOpenWindow(){return !this.closed&&this.windows.size<16&&![...this.windows.values()].some(entry=>entry.pending.size>0)&&(this.options.canOpen?.()??true);}
 async openNoteWindow(raw:unknown){if(!this.canOpenWindow())throw Error('Native note window unavailable');assertJson(raw);const req=NativeOpenSchema.parse(raw),remembered=await this.options.layout?.reserve(req.noteId,[...this.windows.values()].map(e=>e.viewId)),viewId=remembered?.viewId??'v_nwin_'+randomUUID().replaceAll('-',''),windowId='nwin_'+randomUUID().replaceAll('-',''),binding={noteId:req.noteId,viewId};const note=await this.options.host.read(binding);if(!this.canOpenWindow())throw Error('Native note window unavailable');const bounds=clampBoundsToDisplays(remembered?.bounds??{x:100+this.size*24,y:100+this.size*24,width:850,height:680},screen.getAllDisplays(),screen.getPrimaryDisplay());const win=new BrowserWindow({...bounds,minWidth:420,minHeight:320,show:false,title:note.title+' · PaperBus',backgroundColor:'#ffffff',webPreferences:{preload:this.options.preloadPath,sandbox:true,contextIsolation:true,webSecurity:true,nodeIntegration:false}}),entry:Entry={...binding,windowId,browserWindow:win,bounds,closing:false,pending:new Map()};const contentsId=win.webContents.id;this.windows.set(windowId,entry);this.senders.set(contentsId,windowId);
  this.applyMenu(entry);win.on('focus',()=>this.applyMenu(entry));
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',(event,url)=>{if(url!==NATIVE_NOTE_URL)event.preventDefault();});
  const update=()=>{if(!win.isDestroyed())entry.bounds=win.getBounds();};win.on('move',update);win.on('resize',update);
  win.on('close',event=>{if(entry.closing)return;event.preventDefault();void this.checkClose(entry).then(ok=>{if(ok&&!win.isDestroyed()){entry.closing=true;win.destroy();}else this.cancelChecks();});});
  win.on('closed',()=>{for(const p of entry.pending.values()){clearTimeout(p.timer);p.resolve(false);}entry.pending.clear();this.senders.delete(contentsId);this.windows.delete(windowId);this.options.host.release?.(entry);});
  try{await this.options.layout?.save({...binding,bounds});await win.loadURL(NATIVE_NOTE_URL);win.show();return{status:'opened' as const,windowId,viewId,noteId:note.id};}catch(error){win.destroy();throw error;}
 }
 private verify(event:IpcMainInvokeEvent,args:unknown[],count:number,binaryImage=false){const id=this.senders.get(event.sender.id),entry=id&&this.windows.get(id);if(this.closed||!entry||entry.browserWindow.isDestroyed()||event.sender!==entry.browserWindow.webContents||event.senderFrame!==entry.browserWindow.webContents.mainFrame||event.senderFrame?.url!==NATIVE_NOTE_URL||args.length!==count)throw Error('Untrusted native note request');if(args.length){if(binaryImage){const raw=args[0] as any;if(!raw||typeof raw!=='object'||Object.keys(raw).length!==1||!Object.hasOwn(raw,'bytes')||!ArrayBuffer.isView(raw.bytes)||Object.prototype.toString.call(raw.bytes)!=='[object Uint8Array]'||raw.bytes.byteLength<1||raw.bytes.byteLength>20*1024*1024)throw Error('Invalid native image payload');}else{assertJson(args[0]);if(Buffer.byteLength(JSON.stringify(args[0]),'utf8')>2*1024*1024)throw Error('Native note request too large');}}return entry;}
 registerIpc(){if(this.channels.length)return;const route=(name:string,count:number,fn:(entry:Entry,arg?:unknown)=>unknown,binaryImage=false)=>{this.channels.push(name);ipcMain.handle(name,(event,...args)=>fn(this.verify(event,args,count,binaryImage),args[0]));};
  route('native-note:ui-problem',1,(_entry,arg)=>this.options.recordUiProblem?.(arg)??{status:'error',code:'UI_DIAGNOSTIC_UNAVAILABLE'});
  route('native-note:init',0,async e=>{const note=await this.options.host.read(e);return{windowId:e.windowId,noteId:e.noteId,viewId:e.viewId,title:note.title,revision:note.revision,body:note.body,note,bounds:e.bounds,manualAnswerAvailable:Boolean(note.manual_answer)};});
  route('native-note:snapshot',0,e=>this.options.host.snapshot(e));
  route('native-note:connections-list',1,(e,arg)=>this.options.host.listNoteConnections(e,arg));
  route('native-note:connection-open',1,async(e,arg)=>{
   const ready=()=>!this.closed&&this.windows.get(e.windowId)===e&&!e.browserWindow.isDestroyed()&&!e.closing&&![...this.windows.values()].some(w=>w.pending.size>0);
   if(!ready())throw Error('Native note close check pending');
   const resolved=await this.options.host.resolveNoteConnection(e,arg);if(resolved.status!=='ready')return resolved;
   if(!ready())throw Error('Native note owner changed');
   await this.openNoteWindow({noteId:resolved.noteId});return{status:'opened',noteId:resolved.noteId};
  });
  route('native-note:formula-recognize',1,(e,arg)=>this.options.host.recognizeFormula(e,arg));
  route('native-note:formula-cancel',1,(e,arg)=>this.options.host.cancelFormulaRecognition(e,arg));
  route('native-note:history-list',1,(e,arg)=>this.options.host.listNoteHistory(e,arg));
  route('native-note:history-read',1,(e,arg)=>this.options.host.readNoteHistory(e,arg));
  route('native-note:write-asset',1,(e,arg)=>this.options.host.writeAsset(e,arg),true);
  route('native-note:read-asset',1,(e,arg)=>{const r=z.object({assetId:IdSchema}).strict().parse(arg);return this.options.host.readAsset(e,r.assetId);});
  route('native-note:save',1,async(e,arg)=>{const result=await this.options.host.save(e,arg);if(result.status==='saved')await this.notifyUpdated(e.noteId,e.viewId);return result;});
  route('native-note:copy',1,async(e,arg)=>{const result=await this.options.host.copy(e,arg);if(result.status==='saved'&&result.note)this.options.notify?.({kind:'updated',noteId:result.note.id});return result;});
  route('native-note:drafts-load',0,e=>this.options.host.loadDrafts(e));route('native-note:drafts-commit',1,(e,arg)=>this.options.host.commitDraft(e,arg));
  route('native-note:drafts-conflict-copy',1,(e,arg)=>this.options.host.saveDraftConflict(e,arg));
  route('native-note:read-manual-answer',1,(e,arg)=>{const r=z.object({noteId:IdSchema}).strict().parse(arg);if(r.noteId!==e.noteId||!this.options.readManualAnswer)throw Error('Unbound original answer');return this.options.readManualAnswer(r);});
  route('native-note:reset-to-primary',0,e=>{const p=screen.getPrimaryDisplay(),b=e.bounds,w=Math.min(b.width,p.workArea.width),h=Math.min(b.height,p.workArea.height);e.browserWindow.setBounds({x:p.workArea.x+Math.floor((p.workArea.width-w)/2),y:p.workArea.y+Math.floor((p.workArea.height-h)/2),width:w,height:h});});
  route('native-note:jump-evidence',1,async(e,arg)=>{const ready=()=>!this.closed&&this.windows.get(e.windowId)===e&&!e.browserWindow.isDestroyed()&&!e.closing&&![...this.windows.values()].some(w=>w.pending.size>0)&&(this.options.canOpen?.()??true);if(!ready())throw Error('Source workspace unavailable or note closed');const r=z.object({evidenceId:IdSchema}).strict().parse(arg);if(!await this.options.host.hasBoundEvidence(e,r.evidenceId))throw Error('Evidence not bound to this note or its durable drafts');if(!ready())throw Error('Source owner changed or workspace unavailable');if(!this.options.notify||this.options.notify({kind:'evidence',noteId:e.noteId,evidenceId:r.evidenceId})===false)throw Error('Source workspace delivery unavailable');return true;});
  route('native-note:close-reply',1,(e,arg)=>{const r=z.object({token:z.string().regex(/^[a-f0-9]{32}$/),saved:z.boolean()}).strict().parse(arg),p=e.pending.get(r.token);if(!p)throw Error('Unknown native close token');clearTimeout(p.timer);e.pending.delete(r.token);p.resolve(r.saved);});
 }
 async notifyUpdated(noteId:string,excludeViewId?:string){this.options.notify?.({kind:'updated',noteId});for(const entry of this.windows.values()){if(entry.viewId===excludeViewId||entry.noteId!==noteId||entry.browserWindow.isDestroyed())continue;const note=await this.options.host.read(entry).catch(()=>null);if(note)entry.browserWindow.webContents.send('native-note:note-updated',{noteId,title:note.title,revision:note.revision,body:note.body});}}
 private async checkClose(entry:Entry):Promise<boolean>{if(entry.browserWindow.isDestroyed())return true;try{await this.options.layout?.save({noteId:entry.noteId,viewId:entry.viewId,bounds:entry.browserWindow.getBounds()});}catch{return false;}const token=randomUUID().replaceAll('-','');return new Promise(resolve=>{const timer=setTimeout(()=>{entry.pending.delete(token);resolve(false);},10000);entry.pending.set(token,{resolve,timer});entry.browserWindow.webContents.send('native-note:close-check',{token});});}
 async prepareAll(){const results=await Promise.all([...this.windows.values()].map(e=>this.checkClose(e)));const okay=results.every(Boolean);if(!okay)this.cancelChecks();return okay;}
 cancelChecks(){for(const e of this.windows.values())if(!e.browserWindow.isDestroyed())e.browserWindow.webContents.send('native-note:close-cancelled');}
 dispose(){this.closed=true;for(const channel of this.channels)ipcMain.removeHandler(channel);this.channels=[];for(const e of [...this.windows.values()]){e.closing=true;if(!e.browserWindow.isDestroyed())e.browserWindow.destroy();}this.windows.clear();this.senders.clear();}
}

import path from 'node:path';import {z} from 'zod';
import {assertLocalCall,type LocalWindow} from '../workspace/RequestGuard';
import {ReadingPackageSourceRegistry,type PackageSourceOwner} from './ReadingPackageSourceRegistry';
import type {ReadingPackagePreviewService} from './ReadingPackagePreviewService';
import type {ReadingPackageImportService} from './ReadingPackageImportService';
import type {ReadingPackageCatalog} from './ReadingPackageCatalog';
type Window=LocalWindow&{webContents:LocalWindow['webContents']&{id:number}};
type Event={sender:unknown;senderFrame:{url:string}|null};
type Ipc={handle:(channel:string,fn:(event:Event,...args:unknown[])=>unknown)=>unknown;removeHandler:(channel:string)=>unknown};
export const READING_PACKAGE_CHANNELS=['choose','drop','begin','preview','commit','cancel','job','list'] as const;
const chosen=z.object({kind:z.enum(['file','directory'])}).strict();
/** All owner identities are derived from the guarded sender/current project.
 * The renderer can neither choose an owner nor read a source path back.
 */
export function registerReadingPackageIpc(ipc:Ipc,getWindow:()=>Window|null,projectKey:()=>string,ports:{sources:ReadingPackageSourceRegistry;preview:ReadingPackagePreviewService;importer:ReadingPackageImportService;catalog:ReadingPackageCatalog;choose:(kind:'file'|'directory')=>Promise<string|null>}){
 let choosing=false;
 const owner=(window:Window):PackageSourceOwner=>({webContentsId:window.webContents.id,projectKey:projectKey()});
 function register(name:typeof READING_PACKAGE_CHANNELS[number],fn:(args:unknown,window:Window)=>unknown,count=1){ipc.handle('workspace:reading-package-'+name,(event,...args)=>{const w=getWindow();assertLocalCall(event,w,args,count);return fn(args[0],w!);});}
 register('choose',async(raw,w)=>{
  const kind=chosen.parse(raw).kind;if(choosing)return{status:'cancelled'};choosing=true;const original=owner(w);
  try{const selected=await ports.choose(kind);if(!selected)return{status:'cancelled'};if(getWindow()!==w||w.isDestroyed()||projectKey()!==original.projectKey)throw Error('Package chooser owner changed');return{status:'selected',sourceToken:ports.sources.issue(selected,original)};}finally{choosing=false;}
 });
 register('drop',(raw,w)=>{const request=z.object({path:z.string().min(1).max(32767)}).strict().parse(raw);if(!path.isAbsolute(request.path))throw Error('Local dropped File required');return{status:'selected',sourceToken:ports.sources.issue(request.path,owner(w))};});
 register('begin',(raw,w)=>ports.preview.beginReadingPackagePreview(raw,owner(w)));
 register('preview',(raw,w)=>ports.preview.previewReadingPackage(raw,owner(w)));
 register('commit',(raw,w)=>ports.importer.commitReadingPackage(raw,owner(w)));
 register('cancel',(raw,w)=>ports.preview.cancelReadingPackage(raw,owner(w)));
 register('job',(raw,w)=>ports.preview.getReadingPackageJob(raw,owner(w)));
 register('list',async()=>{const result=await ports.catalog.list();return{status:result.status,revision:result.revision,items:result.packages,unavailable:result.unavailable};},0);
 return()=>{for(const name of READING_PACKAGE_CHANNELS)ipc.removeHandler('workspace:reading-package-'+name);const w=getWindow();if(w)ports.sources.revokeWebContents(w.webContents.id);};
}

import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {z} from 'zod';
import {StoreError} from '../store/storage-io';

const OwnerSchema=z.object({webContentsId:z.number().int().positive().max(Number.MAX_SAFE_INTEGER),projectKey:z.string().min(1).max(512)}).strict();
export type PackageSourceOwner=z.infer<typeof OwnerSchema>;
export function samePackageOwner(a:PackageSourceOwner,b:PackageSourceOwner):boolean{return a.webContentsId===b.webContentsId&&a.projectKey===b.projectKey;}
/** Main-process capability registry. Owner comes from actual IPC sender/project,
 * never request JSON. Paths are issued by native chooser or real dropped Files.
 */
export class ReadingPackageSourceRegistry{
 private sources=new Map<string,{path:string;owner:PackageSourceOwner;expires:number}>();
 private now:()=>number;private ttlMs:number;private maxSources:number;
 constructor(options:{now?:()=>number;ttlMs?:number;maxSources?:number}={}){this.now=options.now??Date.now;this.ttlMs=options.ttlMs??600000;this.maxSources=options.maxSources??32;if(!Number.isSafeInteger(this.ttlMs)||this.ttlMs<1||!Number.isSafeInteger(this.maxSources)||this.maxSources<1)throw Error('invalid source registry limits');}
 issue(selectedPath:string,rawOwner:PackageSourceOwner):string{
  const owner=OwnerSchema.parse(rawOwner);
  if(typeof selectedPath!=='string'||!path.isAbsolute(selectedPath)||/[\u0000-\u001f\u007f]/.test(selectedPath)||selectedPath.split(/[\\/]/).some(p=>p.toLowerCase()==='.workbuddy'))throw new StoreError('PACKAGE_INVALID_SOURCE');
  const now=this.now();for(const[token,r]of this.sources)if(r.expires<=now)this.sources.delete(token);
  if(this.sources.size>=this.maxSources)throw new StoreError('PACKAGE_SOURCE_LIMIT');
  const token='rps_'+randomBytes(24).toString('hex');this.sources.set(token,{path:selectedPath,owner,expires:now+this.ttlMs});return token;
 }
 resolve(token:string,rawOwner:PackageSourceOwner):string{
  const owner=OwnerSchema.parse(rawOwner),row=this.sources.get(token);
  if(!row||row.expires<=this.now()){if(row)this.sources.delete(token);throw new StoreError('PACKAGE_SOURCE_EXPIRED');}
  if(!samePackageOwner(owner,row.owner))throw new StoreError('PACKAGE_SOURCE_OWNER');return row.path;
 }
 revokeWebContents(id:number){for(const[token,row]of this.sources)if(row.owner.webContentsId===id)this.sources.delete(token);}
 revokeProject(projectKey:string){for(const[token,row]of this.sources)if(row.owner.projectKey===projectKey)this.sources.delete(token);}
}

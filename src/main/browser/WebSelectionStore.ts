import {randomUUID} from 'node:crypto';
import {WebSelectionSchema,type WebSelection} from '../../shared/web-selection-api';
import {safeWebUrl} from '../../shared/web-tool-api';
/** Called only by the trusted native context-menu action. Not a clipboard or DOM reader. */
export class WebSelectionStore{
 private entries=new Map<string,WebSelection>();
 constructor(private now:()=>number=Date.now){}
 capture(input:{viewId:string;text:string;url:string;title:string}):WebSelection{
  const url=new URL(safeWebUrl(input.url));if(!['http:','https:'].includes(url.protocol))throw Error('WEB_SELECTION_URL');url.search='';url.hash='';
  const value=WebSelectionSchema.parse({id:'wsc_'+randomUUID().replaceAll('-',''),viewId:input.viewId,text:input.text,url:url.href,title:input.title.slice(0,500),capturedAt:new Date(this.now()).toISOString()});
  if(this.entries.size>=32)this.entries.delete(this.entries.keys().next().value!);this.entries.set(value.id,structuredClone(value));return structuredClone(value);
 }
 read(id:string):WebSelection{const entry=this.entries.get(id),age=entry?this.now()-Date.parse(entry.capturedAt):Infinity;if(!entry||age<0||age>5*60*1000){this.entries.delete(id);throw Object.assign(Error('网页选区已失效，请在网页中重新明确带回。'),{code:'WEB_SELECTION_EXPIRED'});}return structuredClone(entry);}
 clear(){this.entries.clear();}
}

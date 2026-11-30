import { app, BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { TEXT_LIMITS } from './TextDocumentAdapter';
import { StoreError } from '../store/storage-io';

/** Private conversion window. No preload, Node, JavaScript or external resources. */
export async function printPrivateDocument(html:string,owner?:BrowserWindow,inlineImageUrls:readonly string[]=[]):Promise<Buffer>{
 if(!app.isReady()||owner?.isDestroyed())throw new StoreError('TEXT_RENDER_RUNTIME_UNAVAILABLE');
 if(!Array.isArray(inlineImageUrls)||inlineImageUrls.length>20||inlineImageUrls.some(u=>typeof u!=='string'||!/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(u))||inlineImageUrls.reduce((n,u)=>n+u.length,0)>17*1024*1024)throw new StoreError('DOCUMENT_IMAGE_LIMIT');const images=new Set(inlineImageUrls);
 if(typeof html!=='string'||Buffer.byteLength(html,'utf8')>(images.size?20:3)*1024*1024)throw new StoreError('DOCUMENT_HTML_SIZE');const url='data:text/html;charset=utf-8,'+encodeURIComponent(html);
 const window=new BrowserWindow({show:false,width:900,height:1000,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,javascript:false,webSecurity:true,backgroundThrottling:false,partition:'paperbus-text-print-'+randomUUID()}});
 const contents=window.webContents,session=contents.session;
 session.setPermissionRequestHandler((_c,_p,callback)=>callback(false));session.setPermissionCheckHandler(()=>false);
 session.webRequest.onBeforeRequest({urls:['<all_urls>']},(details,callback)=>callback({cancel:details.url!==url&&details.url!=='about:blank'&&!images.has(details.url)}));
 contents.setWindowOpenHandler(()=>({action:'deny'}));contents.on('will-navigate',event=>event.preventDefault());contents.on('will-attach-webview',event=>event.preventDefault());
 let timer:ReturnType<typeof setTimeout>|undefined,rejectStopped!:(error:Error)=>void;
 const stopped=new Promise<never>((_resolve,reject)=>{rejectStopped=reject;timer=setTimeout(()=>reject(new StoreError('TEXT_PRINT_TIMEOUT')),15000);});
 const ownerClosed=()=>rejectStopped(new StoreError('TEXT_PRINT_OWNER_CLOSED'));
 const crashed=()=>rejectStopped(new StoreError('TEXT_PRINT_RENDERER_FAILED'));
 owner?.once('closed',ownerClosed);contents.once('render-process-gone',crashed);
 try{
  const render=(async()=>{await window.loadURL(url);const bytes=await contents.printToPDF({printBackground:true,preferCSSPageSize:true,displayHeaderFooter:false});if(bytes.length<5||bytes.length>TEXT_LIMITS.pdfBytes)throw new StoreError('TEXT_READING_COPY_SIZE');return bytes;})();
  return await Promise.race([render,stopped]);
 }finally{
  if(timer)clearTimeout(timer);owner?.removeListener('closed',ownerClosed);if(!contents.isDestroyed())contents.removeListener('render-process-gone',crashed);if(!window.isDestroyed())window.destroy();
 }
}

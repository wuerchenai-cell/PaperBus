import type {BrowserRequest,BrowserState} from '../../shared/workspace-api';
interface Controller {execute(request:BrowserRequest):Promise<BrowserState>;dispose():void}
const empty=():BrowserState=>({visible:false,url:'about:blank',title:'',loading:false,error:null});

/** A window owns one session; geometry and overlay IPC never allocate a native web page. */
export class BrowserSession {
 private controller:Controller|null=null;
 private overlay=false;
 private bounds:BrowserRequest['bounds'];
 private queue:Promise<unknown>=Promise.resolve();
 private closed=false;
 constructor(private readonly create:()=>Controller){}
 execute(request:BrowserRequest):Promise<BrowserState>{
  const run=this.queue.then(()=>this.perform(request));
  this.queue=run.catch(()=>undefined);
  return run;
 }
 private async perform(request:BrowserRequest):Promise<BrowserState>{
  if(this.closed)throw new Error('Browser session closed');
  if(request.action==='overlay')this.overlay=!!request.overlay;
  if(request.action==='bounds'&&request.bounds)this.bounds={...request.bounds};
  if(!this.controller){
   if(request.action!=='open'&&request.action!=='navigate')return empty();
   const owner=this.create();this.controller=owner;
   try{
    await owner.execute({action:'overlay',overlay:this.overlay});
    if(this.closed)throw new Error('Browser session closed');
    if(this.bounds)await owner.execute({action:'bounds',bounds:{...this.bounds}});
    if(this.closed)throw new Error('Browser session closed');
   }catch(error){if(this.controller===owner){this.controller=null;owner.dispose();}throw error;}
  }
  const owner=this.controller;
  if(request.action==='close'){
   try{return await owner.execute(request);}
   finally{if(this.controller===owner){this.controller=null;owner.dispose();}}
  }
  return owner.execute(request);
 }
 dispose():void{this.closed=true;const owner=this.controller;this.controller=null;owner?.dispose();}
}

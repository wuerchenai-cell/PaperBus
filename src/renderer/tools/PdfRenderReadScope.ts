/** Owns only one render generation's asynchronous reads. Cancelling this wait
 * does not pretend to terminate PDF.js or publish an incomplete page. */
export class PdfRenderReadScope {
 private ended=false;
 private readonly waits=new Set<()=>void>();

 read<T>(work:()=>PromiseLike<T>|T,deadline?:{milliseconds:number;message:string;onTimeout?:()=>void}):Promise<T>{
  if(this.ended)return Promise.reject(this.cancelled());
  if(deadline&&(!Number.isFinite(deadline.milliseconds)||deadline.milliseconds<=0))throw Error('Invalid PDF read deadline');
  return new Promise<T>((resolve,reject)=>{
   let settled=false;
   let timer:ReturnType<typeof setTimeout>|null=null;
   const finish=(ok:boolean,value:unknown)=>{
    if(settled)return;
    settled=true;this.waits.delete(cancel);if(timer!==null)clearTimeout(timer);
    if(ok)resolve(value as T);else reject(value);
   };
   const cancel=()=>finish(false,this.cancelled());
   this.waits.add(cancel);
   if(deadline)timer=setTimeout(()=>{
    timer=null;
    if(deadline.onTimeout){try{deadline.onTimeout();}catch(error){finish(false,error);}}
    else finish(false,Object.assign(Error(deadline.message),{code:'PDF_READ_TIMEOUT'}));
   },deadline.milliseconds);
   // Both continuations remain attached after cancellation. A late rejection
   // from a retired PDF worker cannot become an unhandled rejection.
   void Promise.resolve().then(()=>{
    if(this.ended)throw this.cancelled();
    return work();
   }).then(value=>finish(true,value),error=>finish(false,error));
  });
 }

 cancel():void{
  if(this.ended)return;
  this.ended=true;
  for(const cancel of [...this.waits])cancel();
 }

 private cancelled():Error{
  const error=new Error('PDF page preparation belongs to a retired render generation');
  error.name='RenderingCancelledException';
  return error;
 }
}

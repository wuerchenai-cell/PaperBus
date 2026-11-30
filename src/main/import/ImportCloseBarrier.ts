/** A close request may wait for imports, but never cancels an in-flight commit. */
export async function waitForImportsForClose(
 ready:()=>Promise<void>,
 continueWaiting:()=>Promise<boolean>,
 timeoutMs=3000,
):Promise<boolean>{
 const settled=ready().then(()=>true);
 for(;;){
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
   const done=await Promise.race([settled,new Promise<false>(resolve=>{timer=setTimeout(()=>resolve(false),timeoutMs)})]);
   if(done)return true;
  }finally{if(timer!==undefined)clearTimeout(timer)}
  if(!await continueWaiting())return false;
 }
}

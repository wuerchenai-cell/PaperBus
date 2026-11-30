export class LocalReadTimeout extends Error {
  constructor(){super('本地读取超时，请重试。');this.name='LocalReadTimeout';}
}

/** Bounds the caller's wait. The underlying read may still finish, so callers
 * must guard any subsequent work or side effects with their own identity. */
export async function withLocalReadDeadline<T>(read:()=>Promise<T>,milliseconds=6000):Promise<T>{
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    return await Promise.race([
      Promise.resolve().then(read),
      new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new LocalReadTimeout()),milliseconds);}),
    ]);
  }finally{if(timer!==undefined)clearTimeout(timer);}
}

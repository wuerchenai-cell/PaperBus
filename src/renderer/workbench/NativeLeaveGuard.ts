/** Late completion of a cancelled close must never release a newer close attempt. */
export class NativeLeaveGuard{
 private owner:string|null=null;
 constructor(private readonly acquire:(owner:string)=>boolean,private readonly release:(owner:string)=>void){}
 begin(){const owner='native-close-'+crypto.randomUUID();if(!this.acquire(owner))return null;this.owner=owner;return owner;}
 isCurrent(owner:string){return this.owner===owner;}
 cancel(){const owner=this.owner;this.owner=null;if(owner)this.release(owner);}
 finish(owner:string,ready:boolean){if(!ready||!this.isCurrent(owner)){this.release(owner);if(this.isCurrent(owner))this.owner=null;}}
}

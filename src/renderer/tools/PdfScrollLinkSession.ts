export interface LinkedPdfView {id:string;identity:string;label:string;active:boolean}
type Receive=(progress:number)=>boolean|void;
interface Entry {view:LinkedPdfView;receive:Receive}
interface Snapshot {views:readonly LinkedPdfView[];peers:Readonly<Record<string,string>>;notices:Readonly<Record<string,string>>}

/** Ephemeral pairs belong to one project/workspace, never to paper content. */
export class PdfScrollLinkSession {
 private entries=new Map<string,Entry>();
 private peers=new Map<string,string>();
 private notices=new Map<string,string>();
 private listeners=new Set<()=>void>();
 private delivering=false;
 private snapshot:Snapshot={views:[],peers:Object.create(null),notices:Object.create(null)};
 getSnapshot=()=>this.snapshot;
 subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
 private changed(){
  this.snapshot={views:[...this.entries.values()].map(e=>({...e.view})),peers:Object.assign(Object.create(null),Object.fromEntries(this.peers)),notices:Object.assign(Object.create(null),Object.fromEntries(this.notices))};
  for(const listener of this.listeners)listener();
 }
 private detach(id:string){const peer=this.peers.get(id);this.peers.delete(id);if(peer&&this.peers.get(peer)===id)this.peers.delete(peer);}
 register(view:LinkedPdfView,receive:Receive){
  this.detach(view.id);
  const entry:Entry={view:{...view},receive};this.entries.set(view.id,entry);this.notices.delete(view.id);this.changed();
  return {
   update:(next:LinkedPdfView,receiver?:Receive)=>{
    if(this.entries.get(view.id)!==entry||next.id!==view.id)return;
    if(entry.view.identity!==next.identity){this.detach(view.id);this.notices.set(view.id,'原件已变化，原联动已停止。');}
    const changed=JSON.stringify(entry.view)!==JSON.stringify(next);
    entry.view={...next};if(receiver)entry.receive=receiver;if(changed)this.changed();
   },
   publish:(progress:number)=>{if(this.entries.get(view.id)===entry)this.publish(view.id,progress);},
   remove:()=>{if(this.entries.get(view.id)!==entry)return;const peer=this.peers.get(view.id);this.detach(view.id);this.entries.delete(view.id);this.notices.delete(view.id);if(peer)this.notices.set(peer,'另一原文视图已关闭，联动已停止。');this.changed();},
  };
 }
 pair(source:string,target:string){
  const a=this.entries.get(source),b=this.entries.get(target);
  if(!a||!b||a===b||!a.view.active||!b.view.active)return false;
  if(this.peers.get(target)&&this.peers.get(target)!==source){this.notices.set(source,'另一视图已配对，请先停止它的联动。');this.changed();return false;}
  this.detach(source);this.peers.set(source,target);this.peers.set(target,source);this.notices.delete(source);this.notices.delete(target);this.changed();return true;
 }
 unpair(id:string){const peer=this.peers.get(id);this.detach(id);this.notices.delete(id);if(peer)this.notices.delete(peer);this.changed();}
 publish(id:string,progress:number){
  if(this.delivering||!Number.isFinite(progress)||progress<0||progress>1)return;
  const source=this.entries.get(id),peerId=this.peers.get(id),target=peerId?this.entries.get(peerId):undefined;
  if(!source?.view.active||!target?.view.active)return;
  this.delivering=true;
  try{
   if(target.receive(progress)===false)throw new Error('Linked position rejected');
  }catch{
   this.detach(id);const message='联动位置未应用，已停止联动；原位置与输入保留，请查看布局保存状态。';
   this.notices.set(id,message);this.notices.set(target.view.id,message);this.changed();
  }finally{this.delivering=false;}
 }
}

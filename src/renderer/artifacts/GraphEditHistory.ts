import type{MapGraph}from'../../shared/map-artifact-api';
export type GraphEditOptions={historyGroup?:string};
/** React Flow position frames share a token until their final non-dragging frame. */
export class GraphDragGesture{
 private active:{nodes:string;key:string}|null=null;
 reset(){this.active=null;}
 next(changes:readonly{type:string;id?:string;position?:unknown;dragging?:boolean}[]){
  if(changes.some(c=>c.type==='remove')){this.reset();return undefined;}
  const positions=changes.filter(c=>c.type==='position'&&c.position&&c.id);if(!positions.length)return undefined;
  const nodes=positions.map(c=>c.id).sort().join('|');if(!this.active||this.active.nodes!==nodes)this.active={nodes,key:'drag_'+crypto.randomUUID()};
  const key=this.active.key;if(positions.every(c=>c.dragging!==true))this.reset();return key;
 }
}
type Step={before:MapGraph;after:MapGraph;group?:string;bytes:number};
const same=(a:MapGraph,b:MapGraph)=>JSON.stringify(a)===JSON.stringify(b);
/** Session-only content history. Never contains paper text, provenance or viewports. */
export class GraphEditHistory{
 private past:Step[]=[];private future:Step[]=[];message='';
 constructor(private readonly maxSteps=50,private readonly maxBytes=2*1024*1024){}
 get undoCount(){return this.past.length;}get redoCount(){return this.future.length;}get bytes(){return[...this.past,...this.future].reduce((n,s)=>n+s.bytes,0);}
 clear(message=''){this.past=[];this.future=[];this.message=message;}
 record(before:MapGraph,after:MapGraph,group?:string){
  if(same(before,after))return;this.message='';this.future=[];
  const last=this.past.at(-1),merge=Boolean(group&&last?.group===group&&same(last.after,before));
  const step:Step={before:structuredClone(merge?last!.before:before),after:structuredClone(after),group,bytes:0};step.bytes=new TextEncoder().encode(JSON.stringify([step.before,step.after])).length;
  if(merge)this.past.pop();if(same(step.before,step.after))return;this.past.push(step);
  while(this.past.length+this.future.length>this.maxSteps||this.bytes>this.maxBytes){this.past.shift();this.message=this.past.length?'已清理最早的撤销记录，以限制内存。':'本次图修改超出撤销缓存上限，图仍按原流程保存。';if(!this.past.length)break;}
 }
 canUndo(current:MapGraph){const step=this.past.at(-1);return Boolean(step&&same(step.after,current));}
 canRedo(current:MapGraph){const step=this.future.at(-1);return Boolean(step&&same(step.before,current));}
 undoTarget(current:MapGraph){return this.canUndo(current)?structuredClone(this.past.at(-1)!.before):null;}
 redoTarget(current:MapGraph){return this.canRedo(current)?structuredClone(this.future.at(-1)!.after):null;}
 acceptUndo(current:MapGraph){if(!this.undoTarget(current))return false;this.future.push(this.past.pop()!);return true;}
 acceptRedo(current:MapGraph){if(!this.redoTarget(current))return false;this.past.push(this.future.pop()!);return true;}
}

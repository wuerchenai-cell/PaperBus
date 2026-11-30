import type{ViewCommand,WorkspaceDocument}from'../../shared/workspace';
type Entry={undo:ViewCommand;redo:ViewCommand;key:string;at:number};
export class CanvasHistory{
 private past:Entry[]=[];private future:Entry[]=[];version=0;
 get canUndo(){return this.past.length>0;}get canRedo(){return this.future.length>0;}
 record(doc:WorkspaceDocument,command:ViewCommand,now=Date.now()){
  let undo:ViewCommand|null=null,key='';if(command.type==='SetCanvasRect'){const view=doc.view_instances.find(v=>v.view_id===command.view_id);if(view){undo={type:'SetCanvasRect',view_id:view.view_id,rect:structuredClone(view.rect)};key='rect:'+view.view_id;}}
  if(command.type==='RemoveView'){const view=doc.view_instances.find(v=>v.view_id===command.view_id);if(view)undo={type:'OpenResourceView',view:structuredClone(view)};}
  if(command.type==='OpenResourceView')undo={type:'RemoveView',view_id:command.view.view_id};
  // Dockview synchronizes its tree after closing a panel. That persistence echo
  // must not erase the close entry the user is about to undo.
  if(['SetPresentation','StartReadingWorkspace','BindMapResource'].includes(command.type)){this.past=[];this.future=[];this.version++;return;}
  if(!undo)return;const last=this.past.at(-1);if(key&&last?.key===key&&now-last.at<400){last.redo=structuredClone(command);last.at=now;}else{this.past.push({undo,redo:structuredClone(command),key,at:now});if(this.past.length>100)this.past.shift();}this.future=[];this.version++;
 }
 target(direction:'undo'|'redo'){const e=(direction==='undo'?this.past:this.future).at(-1),c=e?.[direction];return c?c.type==='OpenResourceView'?c.view.view_id:'view_id'in c?c.view_id:null:null;}
 kind(direction:'undo'|'redo'){return(direction==='undo'?this.past:this.future).at(-1)?.[direction].type??null;}
 at(direction:'undo'|'redo'){return(direction==='undo'?this.past:this.future).at(-1)?.at??0;}
 apply(direction:'undo'|'redo',dispatch:(command:ViewCommand)=>boolean){const from=direction==='undo'?this.past:this.future,to=direction==='undo'?this.future:this.past,e=from.at(-1);if(!e||!dispatch(structuredClone(e[direction])))return false;from.pop();to.push(e);this.version++;return true;}
}

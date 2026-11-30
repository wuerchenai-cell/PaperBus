import {createContext,useCallback,useContext,useLayoutEffect,useRef,useState,useSyncExternalStore,type ReactNode,type PointerEvent,type MouseEvent,type KeyboardEvent,type DragEvent} from 'react';
import {createPortal} from 'react-dom';
import type {ToolViewInstance} from '../../shared/workspace';
import {ToolVisibilityContext} from '../tools/tool-visibility';
import {ProtectedToolContent} from '../recovery/ReadingErrorBoundary';
import {RetainedSourceContent} from './RetainedSourceContent';
import {moveToolContainer} from './move-tool-container';

export interface ToolSlotEvents{
  activate?:()=>void;
  pointerDown?:(event:PointerEvent<HTMLDivElement>)=>void;
  mouseMove?:(event:MouseEvent<HTMLDivElement>)=>void;
  contextMenu?:(event:MouseEvent<HTMLDivElement>)=>void;
  keyDown?:(event:KeyboardEvent<HTMLDivElement>)=>void;
  dragOver?:(event:DragEvent<HTMLDivElement>)=>void;
  drop?:(event:DragEvent<HTMLDivElement>)=>void;
}
export const CanvasToolInputContext=createContext<ToolSlotEvents|null>(null);
interface Ticket{id:string;owner:symbol}
interface Entry{
  id:string;element:HTMLDivElement;owner:symbol|null;events:ToolSlotEvents|null;
  visible:boolean;connected:boolean;generation:number;
}

class Instances{
  views=new Map<string,ToolViewInstance>();
  entries=new Map<string,Entry>();
  private parking:HTMLDivElement|null=null;
  private version=0;
  private listeners=new Set<()=>void>();
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
  snapshot=()=>this.version;
  private publish(){this.version++;for(const listener of [...this.listeners])listener();}
  private move(entry:Entry,target:HTMLElement){
    if(moveToolContainer(entry.element,target,entry.connected))entry.generation++;
    entry.connected ||= entry.element.isConnected;
  }
  parkingRef=(element:HTMLDivElement|null)=>{
    this.parking=element;if(!element)return;
    let changed=false;
    for(const entry of this.entries.values())if(!entry.owner&&entry.element.parentElement!==element){this.move(entry,element);changed=true;}
    if(changed)this.publish();
  };
  claim(id:string,target:HTMLDivElement,visible:boolean,events:ToolSlotEvents|null):Ticket|null{
    if(!this.views.has(id))return null;
    let entry=this.entries.get(id);
    if(!entry){
      const element=document.createElement('div');element.dataset.persistentView=id;
      Object.assign(element.style,{height:'100%',width:'100%',minHeight:'0'});
      entry={id,element,owner:null,events:null,visible:false,connected:false,generation:0};this.entries.set(id,entry);
    }
    const owner=Symbol(id);entry.owner=owner;entry.events=events;entry.visible=visible;
    this.move(entry,target);this.publish();return{id,owner};
  }
  release(ticket:Ticket|null){
    if(!ticket)return;const entry=this.entries.get(ticket.id);
    if(!entry||entry.owner!==ticket.owner)return;
    entry.owner=null;entry.events=null;entry.visible=false;
    if(this.parking)this.move(entry,this.parking);else entry.element.remove();
    this.publish();
  }
  update(ticket:Ticket|null,visible:boolean,events:ToolSlotEvents|null){
    if(!ticket)return;const entry=this.entries.get(ticket.id);
    if(!entry||entry.owner!==ticket.owner)return;
    entry.events=events;
    if(entry.visible!==visible){entry.visible=visible;this.publish();}
  }
  prune(){
    for(const[id,entry]of this.entries)if(!this.views.has(id)){entry.element.remove();this.entries.delete(id);}
  }
}
const Context=createContext<Instances|null>(null);

/** One workspace-local React owner per visited view, independent of projection.
 * This holds UI instances only. Canonical bodies and CAS remain in their hosts. */
export function PersistentToolProvider({views,renderTool,onInteraction,children}:{views:readonly ToolViewInstance[];renderTool:(view:ToolViewInstance)=>ReactNode;onInteraction?:(target:EventTarget)=>void;children:ReactNode}){
  const[instances]=useState(()=>new Instances());
  instances.views=new Map(views.map(view=>[view.view_id,view]));
  useSyncExternalStore(instances.subscribe,instances.snapshot,instances.snapshot);
  useLayoutEffect(()=>{instances.prune();},[instances,views]);
  return <Context.Provider value={instances}>
    {children}
    <div ref={instances.parkingRef} hidden aria-hidden="true" data-testid="persistent-tool-parking"/>
    {[...instances.entries.values()].map(entry=>{
      const view=instances.views.get(entry.id);if(!view)return null;
      return createPortal(<ToolVisibilityContext.Provider value={entry.visible}>
        <div style={{height:'100%',width:'100%',minHeight:0}}
          onFocusCapture={event=>{onInteraction?.(event.target);entry.events?.activate?.();}}
          onPointerDownCapture={event=>{onInteraction?.(event.target);entry.events?.activate?.();entry.events?.pointerDown?.(event);}}
          onClick={()=>entry.events?.activate?.()}
          onMouseMoveCapture={event=>entry.events?.mouseMove?.(event)}
          onContextMenuCapture={event=>entry.events?.contextMenu?.(event)}
          onKeyDown={event=>entry.events?.keyDown?.(event)}
          onDragOver={event=>entry.events?.dragOver?.(event)} onDrop={event=>entry.events?.drop?.(event)}>
          <ProtectedToolContent surface={view.tool_type} render={()=><RetainedSourceContent defer={view.tool_type==='pdf'||view.tool_type==='image'}>{()=>renderTool(view)}</RetainedSourceContent>}/>
        </div>
      </ToolVisibilityContext.Provider>,entry.element,entry.id+':'+entry.generation);
    })}
  </Context.Provider>;
}

/** Slot ownership is released by the ref callback before its DOM is removed. */
export function PersistentToolSlot({viewId,visible=true,events,children}:{viewId:string;visible?:boolean;events?:ToolSlotEvents;children:ReactNode}){
  const instances=useContext(Context),canvasEvents=useContext(CanvasToolInputContext);
  const ticket=useRef<Ticket|null>(null),latest=useRef({visible,events:events??canvasEvents});
  latest.current={visible,events:events??canvasEvents};
  const attach=useCallback((element:HTMLDivElement|null)=>{
    if(!instances)return;
    if(element)ticket.current=instances.claim(viewId,element,latest.current.visible,latest.current.events);
    else{instances.release(ticket.current);ticket.current=null;}
  },[instances,viewId]);
  useLayoutEffect(()=>{instances?.update(ticket.current,visible,events??canvasEvents);},[instances,visible,events,canvasEvents]);
  if(!instances)return <>{children}</>;
  return <div ref={attach} data-tool-slot={viewId} style={{height:'100%',width:'100%',minHeight:0}}/>;
}

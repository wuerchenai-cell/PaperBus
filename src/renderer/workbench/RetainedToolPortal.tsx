import {Fragment,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {moveToolContainer} from './move-tool-container';

const returnHomeHandlers=new WeakMap<Element,()=>void>();
/** Called by the focus slot's ref detach, before React removes its DOM. */
export function returnRetainedToolsFrom(slot:HTMLElement):void{
  for(const child of Array.from(slot.children))returnHomeHandlers.get(child)?.();
}

/** React owns the portal subtree; this component owns only its outer container.
 * Moving that fixed container changes geometry without recreating the tool. */
export function RetainedToolPortal({id,target,placeholder,children}:{id:string;target:HTMLElement|null;placeholder?:ReactNode;children:ReactNode}){
  const home=useRef<HTMLDivElement>(null);
  const connectedOnce=useRef(false),frameReset=useRef(false);
  const [generation,setGeneration]=useState(0);
  const [container]=useState(()=>{
    const element=document.createElement('div');
    element.dataset.retainedTool=id;
    Object.assign(element.style,{height:'100%',width:'100%',minHeight:'0'});
    return element;
  });
  useLayoutEffect(()=>{
    const move=(destination:HTMLElement|null)=>{
      if(!destination||container.parentElement===destination)return;
      const restartFrame=moveToolContainer(container,destination,connectedOnce.current);
      frameReset.current=frameReset.current||restartFrame;
      connectedOnce.current ||= container.isConnected;
    };
    returnHomeHandlers.set(container,()=>{if(home.current?.isConnected)move(home.current);});
    move(target??home.current);
    if(frameReset.current){frameReset.current=false;setGeneration(value=>value+1);}
    // Return the live subtree before React removes the old focus overlay.
    return()=>{if(home.current?.isConnected)move(home.current);};
  },[container,target]);
  useLayoutEffect(()=>()=>{returnHomeHandlers.delete(container);container.remove();},[container]);
  return <div ref={home} style={{height:'100%',width:'100%',minHeight:0}}>
    {placeholder}{createPortal(<Fragment key={generation}>{children}</Fragment>,container,id)}
  </div>;
}

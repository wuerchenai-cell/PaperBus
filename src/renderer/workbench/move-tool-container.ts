/** Return true when an old engine must recreate an iframe's load handshake. */
export function moveToolContainer(container:HTMLElement,destination:HTMLElement,connectedBefore:boolean):boolean{
  if(container.parentElement===destination)return false;
  const focused=document.activeElement;
  const restore=focused instanceof HTMLElement&&container.contains(focused);
  const atomicMove=(destination as HTMLElement&{moveBefore?:(node:Node,before:Node|null)=>void}).moveBefore;
  let restartFrame=false;
  if(typeof atomicMove==='function'&&container.isConnected&&destination.isConnected&&container.ownerDocument===destination.ownerDocument){
    atomicMove.call(destination,container,null);
  }else{
    restartFrame=connectedBefore&&Boolean(container.querySelector('iframe'));
    destination.appendChild(container);
  }
  if(restore&&focused.isConnected&&document.activeElement!==focused)focused.focus({preventScroll:true});
  return restartFrame;
}

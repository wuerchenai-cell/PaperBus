import {useLayoutEffect,useRef,type RefObject} from 'react';

const activeModals:HTMLElement[]=[];
const selector='button,input,select,textarea,a[href],summary,[tabindex],[contenteditable="true"],iframe';

function available(element:HTMLElement):boolean{
  if(!element.isConnected||element.matches(':disabled')||element.getAttribute('type')==='hidden')return false;
  for(let ancestor:HTMLElement|null=element;ancestor;ancestor=ancestor.parentElement){
    if(ancestor.hidden||ancestor.hasAttribute('inert')||ancestor.getAttribute('aria-hidden')==='true')return false;
    const style=getComputedStyle(ancestor);
    if(style.display==='none'||style.visibility==='hidden'||style.visibility==='collapse')return false;
    if(ancestor.tagName==='DETAILS'&&!ancestor.hasAttribute('open')){
      const summary=Array.from(ancestor.children).find(child=>child.tagName==='SUMMARY');
      if(!summary?.contains(element))return false;
    }
  }
  return true;
}
function controls(root:HTMLElement):HTMLElement[]{
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(element=>element.tabIndex>=0&&available(element));
}

/** Keeps the existing form mounted. Closing remains the caller's business
 * decision; busy state and unsaved-input guards are never bypassed here. */
export function useModalFocus<T extends HTMLElement>(ref:RefObject<T>,open:boolean,onClose:()=>void,fallbackFocus?:RefObject<HTMLElement|null>):void{
  const latest=useRef(onClose);latest.current=onClose;
  useLayoutEffect(()=>{
    const root=ref.current;if(!open||!root)return;
    const previous=document.activeElement;
    activeModals.push(root);
    const isTop=()=>activeModals.at(-1)===root;
    const foreignModal=(target:EventTarget|null)=>{
      const modal=target instanceof Element?target.closest<HTMLElement>('[role="dialog"][aria-modal="true"],[role="alertdialog"][aria-modal="true"]'):null;
      return modal&&modal!==root&&available(modal);
    };
    const first=()=>{const target=controls(root)[0]??root;target.focus({preventScroll:true});};
    const focus=(event:FocusEvent)=>{
      if(!isTop()||root.contains(event.target as Node)||foreignModal(event.target))return;
      first();
    };
    const key=(event:KeyboardEvent)=>{
      if(!isTop()||event.defaultPrevented||event.isComposing||event.keyCode===229||foreignModal(event.target))return;
      if(event.key==='Escape'){
        event.preventDefault();event.stopPropagation();latest.current();return;
      }
      if(event.key!=='Tab')return;
      const nodes=controls(root),active=document.activeElement,position=nodes.findIndex(node=>node===active);
      if(!nodes.length){event.preventDefault();root.focus({preventScroll:true});return;}
      if(position<0||event.shiftKey&&position===0||!event.shiftKey&&position===nodes.length-1){
        event.preventDefault();(event.shiftKey?nodes.at(-1)!:nodes[0]).focus({preventScroll:true});
      }
    };
    document.addEventListener('focusin',focus,true);document.addEventListener('keydown',key,true);
    if(isTop())first();
    return()=>{
      const wasTop=isTop(),index=activeModals.lastIndexOf(root);
      if(index>=0)activeModals.splice(index,1);
      document.removeEventListener('focusin',focus,true);document.removeEventListener('keydown',key,true);
      const parent=activeModals.at(-1);
      // React restores its own pre-commit selection after layout cleanups. Wait
      // for that commit, and never steal focus from a newly opened modal.
      if(wasTop)queueMicrotask(()=>{
        if(activeModals.at(-1)!==parent)return;
        const fallback=fallbackFocus?.current;
        if(previous instanceof HTMLElement&&previous!==document.body&&previous!==document.documentElement&&
           available(previous)&&(!parent||parent.contains(previous))){
          previous.focus({preventScroll:true});
          return;
        }
        // A completed action can remove its opener from the list. Keep focus
        // in that task without overriding another control that already owns it.
        const active=document.activeElement;
        if(fallback&&available(fallback)&&(!parent||parent.contains(fallback))&&
           (!active||active===document.body||active===document.documentElement||root.contains(active)))
          fallback.focus({preventScroll:true});
      });
    };
  },[open,ref,fallbackFocus]);
}

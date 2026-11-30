import{useEffect,useRef,useState,type ReactNode}from'react';
/** Defer only the first original-byte reader mount. After it has been visited,
 * retain the owner even when off-screen, so an editor/HTML living in the reader
 * is never silently destroyed in the middle of composition or interaction.
 */
export function RetainedSourceContent({defer,children}:{defer:boolean;children:()=>ReactNode}){
 const[visited,setVisited]=useState(!defer||typeof IntersectionObserver==='undefined'),host=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(visited||!defer||!host.current)return;const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){setVisited(true);observer.disconnect();}},{rootMargin:'240px'});observer.observe(host.current);return()=>observer.disconnect();},[visited,defer]);
 return <div ref={host} style={{height:'100%',minHeight:80}}>{visited||!defer?children():<p role="status">移入可见范围后加载原件；已保存的页码、倍率和草稿保持。</p>}</div>;
}

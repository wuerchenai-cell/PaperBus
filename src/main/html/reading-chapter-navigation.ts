/** Fixed presentation code. No source content, request or user script is evaluated. */
export const CHAPTER_NAVIGATION_SCRIPT=String.raw`
(()=>{
 'use strict';
 const toc=document.getElementById('pb-reader-toc'),search=document.getElementById('pb-reader-search'),header=document.querySelector('body>header');
 if(!toc||!search||!header)return;
 const measure=()=>{
  const height=window.innerWidth<=560?0:Math.ceil(header.getBoundingClientRect().height)+12;
  document.documentElement.style.setProperty('--pb-reader-top-offset',height+'px');
 };
 measure();
 if(typeof ResizeObserver==='function')new ResizeObserver(measure).observe(header);
 addEventListener('resize',measure,{passive:true});
 for(const link of toc.querySelectorAll(':scope > a[href^="#pb-section-"]')){
  const section=document.getElementById(link.getAttribute('href').slice(1)),summary=section?.querySelector(':scope > summary');
  if(!section||!summary)continue;
  summary.tabIndex=0;
  link.addEventListener('click',event=>{
   event.preventDefault();
   search.value='';search.dispatchEvent(new Event('input'));
   section.hidden=false;section.open=true;
   requestAnimationFrame(()=>{
    measure();
    section.scrollIntoView({block:'start'});
    summary.focus({preventScroll:true});
   });
  });
 }
})();
`;

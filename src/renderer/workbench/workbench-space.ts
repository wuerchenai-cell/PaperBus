/** Display constraints only. Never overwrite the user's stored width/fraction. */
export function sidebarPresentationWidth(total:number,preferred:number,browserOpen:boolean){
 const width=Math.min(520,Math.max(200,preferred));
 return browserOpen&&total>0?Math.min(width,Math.max(200,total-568)):width;
}
export function browserPresentationWidth(total:number,occupied:number,fraction:number){
 const available=Math.max(0,total-occupied),reading=Math.min(280,available/2),minimum=Math.min(240,available/2);
 return Math.min(available-reading,Math.max(minimum,available*Math.min(.75,Math.max(.25,fraction))));
}
export function occupiedSidebarWidth(parent:HTMLElement){
 return ['.wb-toolbox','.wb-sidebar-resizer'].reduce((width,selector)=>width+(parent.querySelector<HTMLElement>(':scope > '+selector)?.getBoundingClientRect().width??0),0);
}

/** DOM client coordinates are transformed by the outer canvas, scroll offsets
 * are not. Normalize to local CSS pixels before preserving the reading point. */
export function zoomPdfAtPointer(input:{scale:number;left:number;top:number;clientX:number;clientY:number;deltaY:number;deltaMode:number;box:{left:number;top:number;width:number;height:number};width:number;height:number;origin?:{left:number;top:number;nextLeft:number;nextTop:number}}){
 const i=input;if(![i.scale,i.left,i.top,i.clientX,i.clientY,i.deltaY,i.box.left,i.box.top,i.box.width,i.box.height,i.width,i.height].every(Number.isFinite)||i.scale<=0||i.width<=0||i.height<=0||i.box.width<=0||i.box.height<=0)return null;
 const pixels=i.deltaY*(i.deltaMode===1?16:i.deltaMode===2?i.height:1),scale=Math.min(5,Math.max(.25,i.scale*Math.exp(-pixels*.0015))),x=(i.clientX-i.box.left)*i.width/i.box.width,y=(i.clientY-i.box.top)*i.height/i.box.height,ratio=scale/i.scale;
 const origin=i.origin??{left:0,top:0,nextLeft:0,nextTop:0};
 if(!Object.values(origin).every(Number.isFinite))return null;
 return{pdf_scale:scale,pdf_fit_mode:'manual' as const,scroll_left:Math.max(0,origin.nextLeft+(i.left+x-origin.left)*ratio-x),scroll_top:Math.max(0,origin.nextTop+(i.top+y-origin.top)*ratio-y)};
}

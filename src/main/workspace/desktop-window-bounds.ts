/** All values are Electron device-independent coordinates, including monitors
 * left of the primary one. Never start larger than the usable work area. */
export function desktopWindowBounds(area:{x:number;y:number;width:number;height:number}){
 if(!Object.values(area).every(Number.isFinite)||area.width<1||area.height<1)throw Error('INVALID_DISPLAY_WORK_AREA');
 const usableWidth=Math.max(1,Math.floor(area.width)-Math.min(24,Math.floor(area.width)-1)),usableHeight=Math.max(1,Math.floor(area.height)-Math.min(24,Math.floor(area.height)-1));
 const width=Math.min(1280,usableWidth),height=Math.min(800,usableHeight);
 return{x:Math.floor(area.x+(area.width-width)/2),y:Math.floor(area.y+(area.height-height)/2),width,height,minWidth:Math.min(800,width),minHeight:Math.min(560,height)};
}

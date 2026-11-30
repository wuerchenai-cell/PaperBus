/** T17/§13.1：图表取数坐标变换核心（纯函数，无 I/O，主进程与 renderer 共用）。
 * 校准=每轴两个参考点（像素↔数据）；线性 data=v1+(v2-v1)*(px-px1)/(px2-px1)；
 * log data=v1*(v2/v1)^((px-px1)/(px2-px1))（v1>0,v2>0）；反向轴=两点数据自然递减，无特殊模式。
 * 所有退化/非法输入抛 ChartTransformError（带 code）：同像素、零数据跨度、log 非正值、NaN/无穷、近零跨度。 */
export class ChartTransformError extends Error{readonly code:string;constructor(code:string){super(code);this.code=code;}}
export interface CalibrationPoint{px:{x:number;y:number};data:number}
export interface AxisCalibration{axis:'x'|'y';scale:'linear'|'log';p1:CalibrationPoint;p2:CalibrationPoint}
export interface ChartCalibration{xAxis:AxisCalibration;yAxis:AxisCalibration}
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n);
const pxOf=(p:CalibrationPoint,axis:'x'|'y')=>{const v=axis==='x'?p.px.x:p.px.y;if(!finite(v))throw new ChartTransformError('CHART_CALIBRATION_PIXEL_NOT_FINITE');return v;};
function axisProjector(cal:AxisCalibration){
 const{axis,scale,p1,p2}=cal;
 if(!p1||!p2||typeof p1!=='object'||typeof p2!=='object')throw new ChartTransformError('CHART_CALIBRATION_INVALID');
 const a=pxOf(p1,axis),b=pxOf(p2,axis);
 const v1=p1.data,v2=p2.data;
 if(!finite(v1)||!finite(v2))throw new ChartTransformError('CHART_CALIBRATION_DATA_NOT_FINITE');
 if(Math.abs(b-a)<1e-9)throw new ChartTransformError('CHART_CALIBRATION_SAME_PIXEL');
 if(scale==='log'){
  if(v1<=0||v2<=0)throw new ChartTransformError('CHART_LOG_NONPOSITIVE_DATA');
  if(v1===v2)throw new ChartTransformError('CHART_CALIBRATION_ZERO_SPAN');
  const l1=Math.log(v1),l2=Math.log(v2);
  // 近零对数跨度：两点几乎同值（<1e-12 个 decade）无实际标定意义
  if(Math.abs(l2-l1)<1e-12)throw new ChartTransformError('CHART_CALIBRATION_ZERO_SPAN');
  return{
   pxToValue:(px:number)=>{
    if(!finite(px))throw new ChartTransformError('CHART_PIXEL_NOT_FINITE');
    const exponent=l1+(l2-l1)*((px-a)/(b-a));
    if(!finite(exponent))throw new ChartTransformError('CHART_DATA_NOT_FINITE');
    const val=Math.exp(exponent);
    if(!finite(val)||val<=0)throw new ChartTransformError('CHART_DATA_NOT_FINITE');
    return val;
   },
   valueToPx:(v:number)=>{
    if(!finite(v)||v<=0)throw new ChartTransformError('CHART_LOG_NONPOSITIVE_DATA');
    const px=a+(b-a)*((Math.log(v)-l1)/(l2-l1));
    if(!finite(px))throw new ChartTransformError('CHART_PIXEL_NOT_FINITE');
    return px;
   }
  };
 }
 const span=v2-v1;
 // 线性近零跨度：相对跨度 < 1e-12 视为退化
 if(Math.abs(span)<1e-12*(Math.max(Math.abs(v1),Math.abs(v2),1)))throw new ChartTransformError('CHART_CALIBRATION_ZERO_SPAN');
 return{
  pxToValue:(px:number)=>{
   if(!finite(px))throw new ChartTransformError('CHART_PIXEL_NOT_FINITE');
   const val=v1+span*((px-a)/(b-a));
   if(!finite(val))throw new ChartTransformError('CHART_DATA_NOT_FINITE');
   return val;
  },
  valueToPx:(v:number)=>{
   if(!finite(v))throw new ChartTransformError('CHART_DATA_NOT_FINITE');
   const px=a+(b-a)*((v-v1)/span);
   if(!finite(px))throw new ChartTransformError('CHART_PIXEL_NOT_FINITE');
   return px;
  }
 };
}
export function makeTransform(cal:ChartCalibration){
 if(!cal||typeof cal!=='object')throw new ChartTransformError('CHART_CALIBRATION_INVALID');
 const x=axisProjector(cal.xAxis),y=axisProjector(cal.yAxis);
 return{
  forward(px:{x:number;y:number}):{x:number;y:number}{
   if(!px||typeof px!=='object')throw new ChartTransformError('CHART_PIXEL_NOT_FINITE');
   const xx=px.x,yy=px.y;
   if(!finite(xx)||!finite(yy))throw new ChartTransformError('CHART_PIXEL_NOT_FINITE');
   return{x:x.pxToValue(xx),y:y.pxToValue(yy)};
  },
  inverse(data:{x:number;y:number}):{x:number;y:number}{
   if(!data||typeof data!=='object')throw new ChartTransformError('CHART_DATA_NOT_FINITE');
   const dx=data.x,dy=data.y;
   if(!finite(dx)||!finite(dy))throw new ChartTransformError('CHART_DATA_NOT_FINITE');
   return{x:x.valueToPx(dx),y:y.valueToPx(dy)};
  },
 };
}
export function validateCalibrationShape(raw:unknown):ChartCalibration{
 const c=raw as ChartCalibration;
 if(!c||typeof c!=='object')throw new ChartTransformError('CHART_CALIBRATION_INVALID');
 for(const key of['xAxis','yAxis'] as const){
  const a=c[key];
  if(!a||typeof a!=='object'||(a.axis!=='x'&&a.axis!=='y')||(a.scale!=='linear'&&a.scale!=='log')||!a.p1||!a.p2)throw new ChartTransformError('CHART_CALIBRATION_INVALID');
 }
 if(c.xAxis.axis!=='x'||c.yAxis.axis!=='y')throw new ChartTransformError('CHART_CALIBRATION_INVALID');
 return c;
}

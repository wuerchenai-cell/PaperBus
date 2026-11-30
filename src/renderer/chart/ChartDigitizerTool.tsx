import{useToolCompositionGuard}from'../workbench/useToolCompositionGuard';
import{ChartFormDraftSchema,readChartDraft,type ChartFormDraft}from'../../shared/chart-form-draft';
/** T17/§13.1/A41：图表取数工具视图（人工点选基线，无自动提取）。
 * 进入方式：工具箱放置 → 选择论文与页 → 渲染原件页面 → 拖选图表区域 → 依次点选
 * x1/x2/y1/y2 校准点并填写数据值 → 逐点点选数据点 → 保存（CAS/幂等）→ 导出 CSV/JSON。
 * 结果与导出始终标记「图像近似数字化 · 非作者原始数据」；数据坐标由标定实时换算。 */
import{useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore}from'react';
import*as pdfjsLib from'pdfjs-dist';
import type{ToolViewInstance,ViewCommand}from'../../shared/workspace';
import type{PaperAsset}from'../../shared/workspace-api';
import type{ChartDigitizerSession}from'./ChartDigitizerSession';
import type{ChartCalibration,DigitizerRecord,DigitizerExportResult,SaveRecordRequest}from'../../shared/chart-digitizer-api';
import{makeTransform,validateCalibrationShape,ChartTransformError}from'../../shared/chart-transform';
import{canvasContentBox,pointInsideContent,cssPointToBasis,cssDragToAnchor}from'./chart-pixel-geometry';
import type{PdfViewportGeometry,PdfCropBox,PdfMatrix}from'../tools/pdf-geometry';
import'./chart-digitizer.css';

if(typeof window!=='undefined'&&!pdfjsLib.GlobalWorkerOptions.workerSrc){
 try{pdfjsLib.GlobalWorkerOptions.workerSrc=new URL('pdfjs-dist/build/pdf.worker.min.mjs',import.meta.url).toString();}catch{/* 降级为默认 */}
}
export interface ChartLocalState{selected_paper_version_id:string|null;page_index:number;pick_mode:'idle'|'region'|'axis_x1'|'axis_x2'|'axis_y1'|'axis_y2'|'points';scroll_left:number;scroll_top:number;form_draft?:unknown}
interface ChartPageMeta{token:number;paperVersionId:string;assetSha256:string;pageIndex:number;scale:number;rotation:number;crop:PdfCropBox;viewport:PdfViewportGeometry;basis:{width:number;height:number}}
const chartPageScale=1.4;
const normalizeRotation=(value:number)=>((Math.round(value/90)*90)%360+360)%360;
const PICK_STEPS:{mode:ChartLocalState['pick_mode'];label:string;axis:'xAxis'|'yAxis';slot:'p1'|'p2'}[]=[
 {mode:'region',label:'① 拖选图表区域（或整页）',axis:'xAxis',slot:'p1'},
 {mode:'axis_x1',label:'② 点选 X 轴参考点 1',axis:'xAxis',slot:'p1'},
 {mode:'axis_x2',label:'③ 点选 X 轴参考点 2',axis:'xAxis',slot:'p2'},
 {mode:'axis_y1',label:'④ 点选 Y 轴参考点 1',axis:'yAxis',slot:'p1'},
 {mode:'axis_y2',label:'⑤ 点选 Y 轴参考点 2',axis:'yAxis',slot:'p2'},
 {mode:'points',label:'⑥ 逐点点选数据点',axis:'xAxis',slot:'p1'},
];
function readChartState(raw:unknown):ChartLocalState|null{
 if(!raw||typeof raw!=='object')return null;const s=raw as Record<string,unknown>;
 if(s.selected_paper_version_id!==null&&typeof s.selected_paper_version_id!=='string')return null;
 if(typeof s.page_index!=='number'||!Number.isFinite(s.page_index))return null;
 const mode=s.pick_mode;const modes=['idle','region','axis_x1','axis_x2','axis_y1','axis_y2','points'];
 if(typeof mode!=='string'||!modes.includes(mode))return null;
 return{selected_paper_version_id:s.selected_paper_version_id,page_index:s.page_index,pick_mode:mode as ChartLocalState['pick_mode'],scroll_left:0,scroll_top:0,...(s.form_draft!==undefined?{form_draft:s.form_draft}:{})};
}
type CalPointDraft={px:{x:number;y:number};data:number};
type CalDraft={xAxis:{scale:'linear'|'log';p1:CalPointDraft|null;p2:CalPointDraft|null};yAxis:{scale:'linear'|'log';p1:CalPointDraft|null;p2:CalPointDraft|null}};
const emptyCal=():CalDraft=>({xAxis:{scale:'linear',p1:null,p2:null},yAxis:{scale:'linear',p1:null,p2:null}});
function calComplete(c:CalDraft):c is CalDraft&{xAxis:{p1:CalPointDraft;p2:CalPointDraft};yAxis:{p1:CalPointDraft;p2:CalPointDraft}}{return Boolean(c.xAxis.p1&&c.xAxis.p2&&c.yAxis.p1&&c.yAxis.p2);}
function calToEntity(c:CalDraft):ChartCalibration{return{xAxis:{axis:'x',scale:c.xAxis.scale,p1:c.xAxis.p1!,p2:c.xAxis.p2!},yAxis:{axis:'y',scale:c.yAxis.scale,p1:c.yAxis.p1!,p2:c.yAxis.p2!}};}

export function ChartDigitizerTool({view,papers,session,onCommand,onPersist}:{view:ToolViewInstance;papers:readonly PaperAsset[];session:ChartDigitizerSession;onCommand:(action:ViewCommand)=>boolean;onPersist?:()=>Promise<void>}){
 const composition=useToolCompositionGuard(session,view.view_id);
 const snap=useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot);
 const latest=useRef(view.local_state);const pendingLocal=useRef<Record<string,unknown>|null>(null);
 const propLocal=view.local_state as Record<string,unknown>;
 if(pendingLocal.current&&Object.entries(pendingLocal.current).every(([key,value])=>JSON.stringify(propLocal[key])===JSON.stringify(value)))pendingLocal.current=null;
 latest.current=pendingLocal.current?{...propLocal,...pendingLocal.current}:view.local_state;
 let local:ChartLocalState|null=null;try{local=readChartState(latest.current);}catch{local=null;}
 const current=local?.selected_paper_version_id?papers.find(p=>p.paperVersionId===local!.selected_paper_version_id)??null:null;
 const recovered=readChartDraft(latest.current&&typeof latest.current==='object'?(latest.current as Record<string,unknown>).form_draft:undefined,current?{paperVersionId:current.paperVersionId,sha256:current.sha256,pageIndex:local?.page_index??0}:null),initialDraft=recovered.status==='ready'?recovered.draft:null;
 const[error,setError]=useState(''),[exportMessage,setExportMessage]=useState(''),[dirty,setDirty]=useState(initialDraft?.dirty??false);
 const[cal,setCal]=useState<CalDraft>(initialDraft?.cal??emptyCal()),[picks,setPicks]=useState<{name:string;px:{x:number;y:number}}[]>(initialDraft?.picks??[]),[seriesName,setSeriesName]=useState(initialDraft?.seriesName??'系列 1');
 const[region,setRegion]=useState<[number,number,number,number]|null>(initialDraft?.region??null),[imgSize,setImgSize]=useState<{width:number;height:number}|null>(initialDraft?.imagePixel??null);
 const[title,setTitle]=useState(initialDraft?.title??'图表取数'),[xLabel,setXLabel]=useState(initialDraft?.xLabel??''),[yLabel,setYLabel]=useState(initialDraft?.yLabel??''),[notes,setNotes]=useState(initialDraft?.notes??'');
 const[recordId,setRecordId]=useState<string|null>(initialDraft?.recordId??null),[expectedRev,setExpectedRev]=useState(initialDraft?.expectedRevision??0);
 const canvasRef=useRef<HTMLCanvasElement>(null),docRef=useRef<pdfjsLib.PDFDocumentProxy|null>(null),regionStart=useRef<{x:number;y:number}|null>(null),[dragRect,setDragRect]=useState<[number,number,number,number]|null>(null);
 const renderGeneration=useRef(0);const[pageMeta,setPageMeta]=useState<ChartPageMeta|null>(null);
 // 同一论文/页“重新取数”也要重新渲染，否则 imgSize 被清空后永久停在“正在渲染”。
 const[renderNonce,setRenderNonce]=useState(0);

 const editGeneration=useRef(initialDraft?.editGeneration??0),submittedGeneration=useRef<number|null>(initialDraft?.submittedGeneration??null);
 const[pendingRequest,setPendingRequest]=useState<SaveRecordRequest|null>(initialDraft?.pending??null),[resetConfirm,setResetConfirm]=useState(false);
 const sourceKey=JSON.stringify([current?.paperVersionId??null,current?.sha256??null,local?.page_index??0]);
 const[exporting,setExporting]=useState(false),exportBusy=useRef(false),exportAlive=useRef(true);
 const visibleExport=useRef({key:'',generation:0});
 visibleExport.current={key:JSON.stringify([sourceKey,recordId,expectedRev]),generation:editGeneration.current};
 useEffect(()=>{exportAlive.current=true;return()=>{exportAlive.current=false;};},[]);
 useEffect(()=>{setExportMessage('');},[sourceKey,recordId,expectedRev]);
 function persistDraft(override:Partial<ChartFormDraft>={}):boolean{
  if(!local||recovered.status==='unavailable')return false;
  const draft:ChartFormDraft={version:1,source:current?{paper_version_id:current.paperVersionId,asset_sha256:current.sha256,page_index:local.page_index}:null,cal,picks,seriesName,region,imagePixel:imgSize,title,xLabel,yLabel,notes,recordId,expectedRevision:expectedRev,dirty,editGeneration:editGeneration.current,pending:pendingRequest,submittedGeneration:submittedGeneration.current,...override};
  const valid=ChartFormDraftSchema.safeParse(draft);if(!valid.success){session.setFormRecoveryReady(view.view_id,false);setError('取数恢复稿尚未保存：输入格式或范围无法核对，请保留视图。');return false;}
  const raw=latest.current as Record<string,unknown>;
  if(JSON.stringify(raw.form_draft)===JSON.stringify(draft)){session.setFormRecoveryReady(view.view_id,true);return true;}
  const accepted=onCommand({type:'UpdateViewState',view_id:view.view_id,local_state:{...raw,form_draft:draft}});
  session.setFormRecoveryReady(view.view_id,accepted);if(!accepted)setError('取数恢复稿尚未进入保存队列，请保留视图并重试。');return accepted;
 }
 const didHydrate=useRef(recovered.status!=='unavailable'),skipPersistence=useRef(false);
 useLayoutEffect(()=>{if(didHydrate.current||recovered.status!=='ready')return;const d=recovered.draft;didHydrate.current=true;skipPersistence.current=true;setCal(d.cal);setPicks(d.picks);setSeriesName(d.seriesName);setRegion(d.region);setImgSize(d.imagePixel);setTitle(d.title);setXLabel(d.xLabel);setYLabel(d.yLabel);setNotes(d.notes);setRecordId(d.recordId);setExpectedRev(d.expectedRevision);setDirty(d.dirty);setPendingRequest(d.pending);editGeneration.current=d.editGeneration;submittedGeneration.current=d.submittedGeneration;},[recovered.status,sourceKey]);
 useLayoutEffect(()=>{if(skipPersistence.current){skipPersistence.current=false;return;}if(recovered.status==='unavailable')return;session.setFormDirty(view.view_id,dirty||Boolean(pendingRequest));persistDraft();},[cal,picks,seriesName,region,imgSize,title,xLabel,yLabel,notes,recordId,expectedRev,dirty,pendingRequest,sourceKey]);
 function resetForm(source:Partial<ChartLocalState>={}){if(snap.busy||pendingRequest||snap.pending){setError('先确认原取数请求的回执，再清理或切换来源。');return false;}setCal(emptyCal());setPicks([]);setRegion(null);setRecordId(null);setExpectedRev(0);setTitle('图表取数');setXLabel('');setYLabel('');setNotes('');setSeriesName('系列 1');setImgSize(null);setRenderNonce(n=>n+1);setDirty(false);editGeneration.current++;setResetConfirm(false);session.setFormDirty(view.view_id,false);setError('');patch({...source,pick_mode:'region',form_draft:null});return true;}
 async function executeOriginal(request:SaveRecordRequest,generation:number){
  try{
   if(!persistDraft({pending:request,submittedGeneration:generation}))return;
   setPendingRequest(request);submittedGeneration.current=generation;
   if(onPersist)await onPersist();
   const result=snap.pending&&snap.pendingOwner===view.view_id?await session.retry():await session.run(()=>session.buildSaveRequest(structuredClone(request)),view.view_id);
   if(result.status==='saved'||result.status==='already_applied'){
    setPendingRequest(null);submittedGeneration.current=null;setRecordId(result.record.id);
    const expected=request.expectedRevision+1,advanced=result.record.revision!==expected,after=editGeneration.current!==generation;
    setExpectedRev(advanced?expected:result.record.revision);setDirty(after||advanced);session.setFormDirty(view.view_id,after||advanced);
    if(advanced)setError('原请求已确认，但该记录又有新修订；本地标定与点集保留，未自动改用新修订覆盖。');else if(after)setError('刚才的取数已保存；之后编辑的标定或点集仍需再次保存。');else setError('');
   }else if(result.status==='conflict'||result.status==='read_only'){setPendingRequest(null);submittedGeneration.current=null;setError(result.message);}
   else if('message'in result)setError(result.message);
  }catch{setError('原取数请求尚未确认写盘或提交，本地点集和原请求保留；请重试原请求。');}
 }

 useEffect(()=>{void session.refresh();},[session]);
 function patch(value:Partial<ChartLocalState>):boolean{if(!local)return false;const next={...latest.current as Record<string,unknown>,...value};if(!onCommand({type:'UpdateViewState',view_id:view.view_id,local_state:next})){setError('视图状态尚未保存，请保留窗口并重试。');return false;}pendingLocal.current={...pendingLocal.current,...value};latest.current=next;return true;}
 function markDirty(){setExportMessage('');session.setFormRecoveryReady(view.view_id,false);editGeneration.current++;setDirty(true);session.setFormDirty(view.view_id,true);}
 // Each request owns its raster. Only the current source may publish pixels and geometry.
 useEffect(()=>{
  let cancelled=false,doc:pdfjsLib.PDFDocumentProxy|null=null,task:pdfjsLib.RenderTask|null=null;
  let raster:HTMLCanvasElement|null=null;
  const token=++renderGeneration.current;setImgSize(null);setPageMeta(null);
  regionStart.current=null;setDragRect(null);
  (async()=>{
   if(!current){docRef.current=null;return;}
   try{
    const data=await window.paperbusWorkspace.readAsset(current.assetId);
    if(cancelled||token!==renderGeneration.current)return;
    doc=await pdfjsLib.getDocument({data,isEvalSupported:false}).promise;
    if(cancelled||token!==renderGeneration.current){await doc.destroy();return;}
    docRef.current=doc;
    const index=Math.min(Math.max(Math.floor(local?.page_index??0),0),doc.numPages-1),page=await doc.getPage(index+1),viewport=page.getViewport({scale:chartPageScale});
    if(cancelled||token!==renderGeneration.current)return;
    const rawView=(page as unknown as {view?:number[]}).view;
    const hasCrop=Array.isArray(rawView)&&rawView.length===4&&rawView.every(Number.isFinite)&&rawView[2]-rawView[0]>0&&rawView[3]-rawView[1]>0;
    const crop:PdfCropBox=hasCrop?{x:rawView![0],y:rawView![1],width:rawView![2]-rawView![0],height:rawView![3]-rawView![1]}:{x:0,y:0,width:viewport.width/chartPageScale,height:viewport.height/chartPageScale};
    if(![crop.x,crop.y,crop.width,crop.height].every(Number.isFinite)||crop.width<=0||crop.height<=0)throw Error('PDF 页面裁剪框无效');
    const rawTransform=(viewport as unknown as {transform?:number[]}).transform;
    const hasTransform=Array.isArray(rawTransform)&&rawTransform.length===6&&rawTransform.every(Number.isFinite);
    const transform:PdfMatrix=(hasTransform?rawTransform:[chartPageScale,0,0,-chartPageScale,0,viewport.height]) as unknown as PdfMatrix;
    const rotation=normalizeRotation(Number((page as unknown as {rotate?:number}).rotate??0));
    const basis={width:Math.max(1,Math.round(crop.width*chartPageScale)),height:Math.max(1,Math.round(crop.height*chartPageScale))};
    const meta:ChartPageMeta={token,paperVersionId:current.paperVersionId,assetSha256:current.sha256,pageIndex:index,scale:chartPageScale,rotation,crop,viewport:{width:viewport.width,height:viewport.height,transform,crop,rotation},basis};
    raster=document.createElement('canvas');raster.width=Math.round(viewport.width);raster.height=Math.round(viewport.height);
    const drawingContext=raster.getContext('2d');if(!drawingContext)throw Error('页面绘图环境不可用');
    task=page.render({canvasContext:drawingContext,viewport});await task.promise;
    if(cancelled||token!==renderGeneration.current)return;
    const canvas=canvasRef.current;if(!canvas)return;
    const context=canvas.getContext('2d');if(!context)throw Error('页面显示环境不可用');
    canvas.width=raster.width;canvas.height=raster.height;context.drawImage(raster,0,0);
    setPageMeta(meta);setImgSize(basis);
   }catch(e){
    if(!cancelled&&token===renderGeneration.current){docRef.current=null;setPageMeta(null);setImgSize(null);setError('无法渲染该页原件：'+String((e as Error).message||e)+'；点选功能不可用，已有记录保持。');}
   }finally{if(raster){raster.width=0;raster.height=0;}}
  })();
  return()=>{cancelled=true;task?.cancel();void Promise.resolve(doc?.destroy()).catch(()=>{});};
 },[current?.assetId,current?.paperVersionId,current?.sha256,local?.page_index,renderNonce]);
 const pageReady=Boolean(current&&local&&pageMeta&&imgSize&&pageMeta.token===renderGeneration.current&&pageMeta.paperVersionId===current.paperVersionId&&pageMeta.assetSha256===current.sha256&&pageMeta.pageIndex===local.page_index);
 function chartContentBox(){const canvas=canvasRef.current;if(!canvas)return null;const style=window.getComputedStyle(canvas),n=(v:string)=>Number.parseFloat(v)||0;return canvasContentBox(canvas.getBoundingClientRect(),{left:n(style.borderLeftWidth)+n(style.paddingLeft),top:n(style.borderTopWidth)+n(style.paddingTop),right:n(style.borderRightWidth)+n(style.paddingRight),bottom:n(style.borderBottomWidth)+n(style.paddingBottom)},{width:Number.parseFloat(style.width),height:Number.parseFloat(style.height),boxSizing:style.boxSizing});}
 function canvasCssPoint(event:React.MouseEvent<HTMLCanvasElement>){const box=chartContentBox();if(!box||!pointInsideContent(event.clientX,event.clientY,box))return null;return{x:event.clientX,y:event.clientY,box};}
 function canvasPx(event:React.MouseEvent<HTMLCanvasElement>){
  if(!pageReady||!pageMeta||!imgSize)return null;const point=canvasCssPoint(event);if(!point)return null;
  const basis=cssPointToBasis(point.x,point.y,point.box,pageMeta.viewport,pageMeta.basis);if(!basis)return null;
  return{x:Math.round(basis.x),y:Math.round(basis.y)};
 }
 function onCanvasClick(event:React.MouseEvent<HTMLCanvasElement>){
  if(!local)return;const px=canvasPx(event);if(!px)return;setError('');
  const mode=local.pick_mode;
  if(mode==='region')return;
  if(mode==='axis_x1'||mode==='axis_x2'){const slot=mode==='axis_x1'?'p1':'p2';setCal(c=>({...c,xAxis:{...c.xAxis,[slot]:{px,data:c.xAxis[slot]?.data??0}}} as CalDraft));markDirty();patch({pick_mode:mode==='axis_x1'?'axis_x2':'axis_y1'});return;}
  if(mode==='axis_y1'||mode==='axis_y2'){const slot=mode==='axis_y1'?'p1':'p2';setCal(c=>({...c,yAxis:{...c.yAxis,[slot]:{px,data:c.yAxis[slot]?.data??0}}} as CalDraft));markDirty();patch({pick_mode:mode==='axis_y1'?'axis_y2':'points'});return;}
  if(mode==='points'){setPicks(p=>[...p,{name:seriesName,px}]);markDirty();}
 }
 const transform=useMemo(()=>{
  if(!calComplete(cal))return null;
  try{return{t:makeTransform(calToEntity(cal)),err:null as string|null};}
  catch(e){if(e instanceof ChartTransformError)return{t:null,err:transformMessage(e.code)};throw e;}
 },[cal]);
 const rows=useMemo(()=>{
  if(!transform?.t)return[];
  return picks.map((p,i)=>{const v=transform.t!.forward(p.px);return{order:i,name:p.name,px:p.px,x:v.x,y:v.y};});
 },[picks,transform]);
 const records=session.records();
 function loadRecord(record:DigitizerRecord){
  if(dirty||pendingRequest||snap.busy||snap.pending){setError('当前标定或点集尚未确认，请先保存，或明确重新取数后再加载记录。');return;}
  const paper=papers.find(p=>p.paperVersionId===record.paperVersionId&&p.sha256===record.assetSha256),pageIndex=record.sourceAnchor.page_index;
  if(!paper||pageIndex<0||pageIndex>=paper.pageCount){setError('记录的原论文版本、SHA或页码不可核对，原记录保留，未换源。');return;}
  if(current?.paperVersionId!==paper.paperVersionId||local?.page_index!==pageIndex)setImgSize(null);editGeneration.current++;patch({selected_paper_version_id:paper.paperVersionId,page_index:pageIndex,pick_mode:'points',form_draft:null});
  setCal({xAxis:{scale:record.calibration.xAxis.scale,p1:{...record.calibration.xAxis.p1},p2:{...record.calibration.xAxis.p2}},yAxis:{scale:record.calibration.yAxis.scale,p1:{...record.calibration.yAxis.p1},p2:{...record.calibration.yAxis.p2}}});
  setPicks(record.series.flatMap(s=>s.points.map(p=>({name:s.name,px:{x:p.px.x,y:p.px.y}}))));
  setRegion([record.sourceAnchor.rectangles[0]?.[0]??0,record.sourceAnchor.rectangles[0]?.[1]??0,record.sourceAnchor.rectangles[0]?.[2]??1,record.sourceAnchor.rectangles[0]?.[3]??1]);
  setTitle(record.title);setXLabel(record.axesLabel.x??'');setYLabel(record.axesLabel.y??'');setNotes(record.notes);
  setRecordId(record.id);setExpectedRev(record.revision);setDirty(false);session.setFormDirty(view.view_id,false);setError('');
 }
 async function save(){
  if(!local||!current)return;if(pendingRequest){await retrySave();return;}setError('');
  if(!calComplete(cal)){setError('校准未完成：请先点选 X/Y 各两个参考点并填写数据值。');return;}
  if(!pageReady||!imgSize){setError('页面尚未成功渲染，无法确定图像像素尺寸；不能保存。');return;}
  const entityCal=calToEntity(cal);
  try{validateCalibrationShape(entityCal);makeTransform(entityCal);}catch(e){setError(transformMessage(e instanceof ChartTransformError?e.code:'CHART_CALIBRATION_INVALID')+'；请修正校准后再保存。');return;}
  const groups=new Map<string,{order:number;px:{x:number;y:number}}[]>();
  picks.forEach((p,i)=>{const list=groups.get(p.name)??[];list.push({order:i,px:{x:p.px.x,y:p.px.y}});groups.set(p.name,list);});
  const request:SaveRecordRequest={
   ...(recordId?{recordId}:{}),
   paperVersionId:current.paperVersionId,expectedRevision:recordId?expectedRev:0,requestId:'chart_'+crypto.randomUUID(),
   fields:{title:title.trim()||'图表取数',source_anchor:{paper_version_id:current.paperVersionId,asset_sha256:current.sha256,page_index:local.page_index,page_label:null,coordinate_space:'unrotated_crop_top_left_normalized',rectangles:[region??[0,0,1,1]],quote:'',prefix:'',suffix:''},image_pixel:imgSize,calibration:entityCal,axes_label:{x:xLabel.trim()||null,y:yLabel.trim()||null},series:[...groups.entries()].map(([name,points])=>({name,points})),notes},
  };
  if(!request.fields.series.length){setError('还没有点选任何数据点；图上点选后再保存。');return;}
  await executeOriginal(request,editGeneration.current);
 }
 async function retrySave(){if(pendingRequest){await executeOriginal(structuredClone(pendingRequest),submittedGeneration.current??editGeneration.current);return;}setError('当前视图没有原请求可重试；其他实例的请求保持。');}
 async function exportRecord(format:'csv'|'json'){
  if(exportBusy.current)return;
  if(!recordId){setExportMessage('先保存取数记录，再导出文件。');return;}
  if(dirty||pendingRequest||snap.busy||snap.pending||!session.prepareViewLeave(view.view_id)){setExportMessage('先保存当前改动、确认原请求或完成输入，再导出。原标定与点集保持。');return;}
  const captured={...visibleExport.current},revision=expectedRev;
  exportBusy.current=true;setExporting(true);setExportMessage('正在另存已提交的修订 '+revision+'…');
  try{
   let result:DigitizerExportResult;
   try{result=await session.api.exportDigitizerRecord({recordId,expectedRevision:revision,format});if(!result||typeof result.message!=='string'||!['saved','cancelled','error'].includes(result.status))throw Error('INVALID_EXPORT_RECEIPT');}
   catch{result={status:'error',message:'导出结果尚未确认，请核对目标文件后重试；原标定与点集保持。'};}
   if(!exportAlive.current||visibleExport.current.key!==captured.key)return;
   if(editGeneration.current!==captured.generation){setExportMessage(result.status==='saved'?'已导出已提交的修订 '+revision+'；当前改动尚未导出，请保存后重新导出。':'刚才的另存结果为：'+result.message+' 当前改动保留，请先保存再导出。');return;}
   setExportMessage(result.message);
  }finally{exportBusy.current=false;if(exportAlive.current)setExporting(false);}
 }
 if(recovered.status==='unavailable')return<section className="wb-chart" role="alert"><p>{recovered.message}</p><textarea aria-label="原取数恢复稿副本" readOnly value={JSON.stringify((latest.current as Record<string,unknown>).form_draft,null,2)}/></section>;
 if(!local)return<section className="wb-chart" role="alert">此图表取数视图状态暂不受支持，原状态保留，请勿覆盖。</section>;
 const step=PICK_STEPS.find(s=>s.mode===local!.pick_mode)?.label??'';
 return<section className="wb-chart" data-testid={'chart-tool-'+view.view_id} {...composition} data-view-id={view.view_id} aria-label="图表取数" data-draft-state={pendingRequest?'pending':dirty?'dirty':'clean'}>
  <div className="wb-chart-heading"><strong>图表取数（图像近似数字化）</strong><span>人工点选 · 两点校准换算 · 非作者原始数据</span></div>
  {snap.status!=='ready'&&<p role="status">{snap.status==='loading'?'正在读取取数记录…':snap.message}</p>}
  <p className="wb-chart-draft-hint">标定和点集随此独立视图保存；以底部布局保存状态为准，正式取数仍需点击保存。未保存时先保存或明确重新取数，再换论文或页。</p>
  <div className="wb-chart-controls">
   <label>文献 <select data-testid="chart-paper-select" value={local.selected_paper_version_id??''} disabled={dirty||Boolean(pendingRequest)||snap.busy||snap.pending} onChange={e=>resetForm({selected_paper_version_id:e.target.value||null,page_index:0})}>
    <option value="">请选择论文</option>
    {papers.map(p=><option key={p.paperVersionId} value={p.paperVersionId}>{p.fileName}</option>)}
   </select></label>
   {current&&<label>页 <input data-testid="chart-page-input" disabled={dirty||Boolean(pendingRequest)||snap.busy||snap.pending} type="number" min={1} max={current.pageCount} value={local.page_index+1} onChange={e=>{const v=Math.max(0,Math.min(current.pageCount-1,Math.floor(Number(e.target.value))-1));if(Number.isFinite(v))resetForm({page_index:v});}}/></label>}
   <button disabled={snap.busy||Boolean(pendingRequest)||snap.pending} onClick={()=>{if(dirty)setResetConfirm(true);else resetForm();}}>重新取数</button>{resetConfirm&&<div role="alert"><p>重新取数会清理本视图未提交的标定和点集，已保存记录不变。</p><button onClick={()=>resetForm()}>确认放弃本视图点集</button><button onClick={()=>setResetConfirm(false)}>保留当前点集</button></div>}
  </div>
  {current&&!pageReady&&<p role="status">正在渲染第 {local.page_index+1} 页…</p>}
  <div className="wb-chart-stage">
   <canvas ref={canvasRef} className="wb-chart-canvas nodrag nowheel nopan" data-testid="chart-canvas" onClick={onCanvasClick}
    onMouseDown={e=>{if(local?.pick_mode==='region'&&pageReady){const p=canvasCssPoint(e);regionStart.current=p?{x:p.x,y:p.y}:null;}else{regionStart.current=null;setDragRect(null);}}}
    onMouseMove={e=>{if(!pageReady){regionStart.current=null;setDragRect(null);return;}if(local?.pick_mode==='region'&&regionStart.current){const p=canvasCssPoint(e);if(p){const a=regionStart.current;setDragRect([(Math.min(a.x,p.x)-p.box.left)/p.box.width,(Math.min(a.y,p.y)-p.box.top)/p.box.height,(Math.max(a.x,p.x)-p.box.left)/p.box.width,(Math.max(a.y,p.y)-p.box.top)/p.box.height]);}}}}
    onMouseUp={e=>{
     const a=regionStart.current;regionStart.current=null;setDragRect(null);
     if(!pageReady||local?.pick_mode!=='region'||!a||!pageMeta)return;
     const p=canvasCssPoint(e);if(!p)return;
     const anchor=cssDragToAnchor(a,{x:p.x,y:p.y},p.box,pageMeta.viewport);if(!anchor)return;
     setRegion(Math.abs(anchor[2]-anchor[0])>0.002&&Math.abs(anchor[3]-anchor[1])>0.002?anchor:[0,0,1,1]);
     markDirty();patch({pick_mode:'axis_x1'});
    }}/>
   <div className="wb-chart-side">
    <div className="wb-chart-step-nav" role="toolbar" aria-label="取数步骤导航">
     {PICK_STEPS.map(s=><button key={s.mode} type="button" className={local!.pick_mode===s.mode?'active':''} onClick={()=>patch({pick_mode:s.mode})} title={s.label}>{s.label.split(' ')[0]}</button>)}
    </div>
    <p className="wb-chart-step" role="status">{step||'选择论文与页后开始。'}</p>
    <label>图表标题 <input value={title} maxLength={300} onChange={e=>{setTitle(e.target.value);markDirty();}}/></label>
    <div className="wb-chart-cal">
     {(['xAxis','yAxis'] as const).map(axis=><fieldset key={axis}><legend>{axis==='xAxis'?'X 轴':'Y 轴'}</legend>
      <label>刻度 <select value={cal[axis].scale} onChange={e=>{setCal(c=>({...c,[axis]:{...c[axis],scale:e.target.value as 'linear'|'log'}}));markDirty();}}><option value="linear">线性</option><option value="log">对数</option></select></label>
      {(['p1','p2'] as const).map(slot=><label key={slot}>{axis==='xAxis'?(slot==='p1'?'X1 数据值':'X2 数据值'):(slot==='p1'?'Y1 数据值':'Y2 数据值')}
       <input type="number" step="any" value={cal[axis][slot]?.data??''} onChange={e=>{const v=Number(e.target.value);if(!Number.isFinite(v))return;setCal(c=>({...c,[axis]:{...c[axis],[slot]:c[axis][slot]?{...c[axis][slot]!,data:v}:null}} as CalDraft));markDirty();}} disabled={!cal[axis][slot]}/>
       <small>{cal[axis][slot]?`像素 (${cal[axis][slot]!.px.x}, ${cal[axis][slot]!.px.y})`:'尚未点选'}</small></label>)}
     </fieldset>)}
    </div>
    <label>系列名 <input value={seriesName} maxLength={200} onChange={e=>{setSeriesName(e.target.value);markDirty();}}/></label>
    <label>X 轴标签 <input value={xLabel} maxLength={200} onChange={e=>{setXLabel(e.target.value);markDirty();}}/></label>
    <label>Y 轴标签 <input value={yLabel} maxLength={200} onChange={e=>{setYLabel(e.target.value);markDirty();}}/></label>
    <label>备注 <input value={notes} maxLength={4000} onChange={e=>{setNotes(e.target.value);markDirty();}}/></label>
    <div className="wb-chart-actions">
     <button data-testid="chart-save" disabled={snap.busy} onClick={()=>void save()}>保存取数记录</button>
     <button data-testid="chart-export-csv" disabled={!recordId||dirty||Boolean(pendingRequest)||snap.busy||Boolean(snap.pending)||exporting} onClick={()=>void exportRecord('csv')}>导出 CSV</button>
     <button data-testid="chart-export-json" disabled={!recordId||dirty||Boolean(pendingRequest)||snap.busy||Boolean(snap.pending)||exporting} onClick={()=>void exportRecord('json')}>导出 JSON</button>
     <small>{dirty?'先保存当前标定、点集或说明，再导出。':pendingRequest||snap.busy||snap.pending?'先确认原取数请求的保存结果，再导出。':exporting?'正在另存已提交的修订…':'导出当前已加载的已保存修订，不包含未保存改动。'}</small>
     {(pendingRequest||(snap.pending&&snap.pendingOwner===view.view_id))&&<><button onClick={()=>void retrySave()}>以原请求重试</button><button onClick={()=>{if(session.abandonPending()){setPendingRequest(null);submittedGeneration.current=null;setError('原点集保留。请核对实际记录后再保存；解除重试不表示原请求未保存。');}}}>解除重试</button></>}
    </div>
    {transform?.err&&<p className="wb-chart-error" role="alert">{transform.err}</p>}
    {error&&<p className="wb-chart-error" role="alert">{error}</p>}
    {exportMessage&&<p role="status">{exportMessage}</p>}
    <table className="wb-chart-points"><caption>点集与换算结果（近似值）</caption>
     <thead><tr><th>#</th><th>系列</th><th>像素</th><th>X 值</th><th>Y 值</th><th></th></tr></thead>
     <tbody>{rows.length?rows.map(r=><tr key={r.order}><td>{r.order+1}</td><td>{r.name}</td><td>({r.px.x},{r.px.y})</td><td>{r.x}</td><td>{r.y}</td><td><button aria-label={'删除点 '+(r.order+1)} onClick={()=>{setPicks(p=>p.filter((_,i)=>i!==r.order));markDirty();}}>删</button></td></tr>):<tr><td colSpan={6}>还没有数据点。</td></tr>}</tbody>
    </table>
    {records.length>0&&<details className="wb-chart-records"><summary>本库已有取数记录（{records.length}）</summary>
     <ul>{records.map(r=><li key={r.id}><button onClick={()=>loadRecord(r)}>{r.title} · 修订 {r.revision} · {r.series.reduce((n,s)=>n+s.points.length,0)} 点</button></li>)}</ul>
     <small>记录绑定论文版本、资产 SHA、页码与选区；导出文件带完整溯源与「图像近似数字化」标记。</small></details>}
   </div>
  </div>
 </section>;
}
function transformMessage(code:string){
 if(code==='CHART_CALIBRATION_SAME_PIXEL')return'两个 X（或 Y）参考点落在同一像素位置，无法标定。';
 if(code==='CHART_CALIBRATION_ZERO_SPAN')return'两个参考点数据值相同或跨度过小，无法标定。';
 if(code==='CHART_LOG_NONPOSITIVE_DATA')return'对数轴的数据值必须为正数；请改用线性刻度或修正数值。';
 if(code==='CHART_CALIBRATION_PIXEL_NOT_FINITE'||code==='CHART_PIXEL_NOT_FINITE')return'像素坐标无效，请重新点选。';
 if(code==='CHART_CALIBRATION_DATA_NOT_FINITE'||code==='CHART_DATA_NOT_FINITE')return'数据值无效，请检查输入。';
 return'校准无效：请检查参考点与数据值。';
}

/** T17/§13.1/A41：图表近似取数主进程服务（人工点选基线，无自动提取）。
 * 全部写入走 CommandService（base_revision CAS + 幂等键 + 实体 schema 门禁）；
 * 记录确定性 id = digest(paper_version + 资产 + 页码 + 选区矩形)，同一图表区域重复保存即修订同一记录；
 * 点集只存像素，数据坐标由当前标定实时换算；CSV/JSON 导出强制携带“图像近似数字化”标记。 */
import type{DigitizerRecord,DigitizerSeries,ChartDigitizerSnapshot,ChartDigitizerListResult,ChartDigitizerWriteResult,ChartDigitizerFailure,SaveRecordRequest,ChartDigitizerExportJson,ChartCalibration}from'../../shared/chart-digitizer-api';
import{SaveRecordSchema}from'../../shared/chart-digitizer-api';
import{assertJson}from'../../shared/workspace';
import{VaultStore,type Entity,type Snapshot}from'../store/VaultStore';
import{CommandService}from'../store/CommandService';
import{entityValidator}from'../store/EntityValidator';
import{digest,encode,StoreError}from'../store/storage-io';
import{makeTransform,validateCalibrationShape}from'./ChartTransform';

const CSV_HEADER='# PaperBus 图表近似取数（人工点选）· 非作者原始数据';
const EXPORT_NOTICE='图像近似数字化：数据由人工在图上点选并经两点校准换算，属近似读数，非作者原始数据；请以论文原图与正文为准。';

export class ChartDigitizerService{
 get exportRoot():string{return this.vault.root;}
 private readonly commands:CommandService;private readonly valid:(v:unknown)=>boolean;
 private constructor(private readonly vault:VaultStore,schema:Record<string,unknown>){this.commands=new CommandService(vault,schema);this.valid=entityValidator(schema);}
 static async open(root:string,schema:Record<string,unknown>){return new ChartDigitizerService(await VaultStore.open(root),schema);}
 private checked(state:Snapshot){
  if(state.recovered)throw new StoreError('CHART_DIGITIZER_READ_ONLY');
  const regions=new Set<string>();
  for(const e of Object.values(state.entities)){
   if(e.entity_type!=='digitizer_record')continue;
   if(!this.valid(e))throw new StoreError('CHART_DIGITIZER_READ_ONLY');
   try{validateCalibrationShape(e.calibration);makeTransform(e.calibration);}catch{throw new StoreError('CHART_DIGITIZER_READ_ONLY');}
   if(e.lifecycle==='active'){
    const key=encode([e.paper_version_id,e.asset_sha256,e.source_anchor.page_index,e.source_anchor.rectangles]);
    if(regions.has(key))throw new StoreError('CHART_DIGITIZER_READ_ONLY');
    regions.add(key);
   }
  }
  return state;
 }
 private failure(error:unknown):ChartDigitizerFailure{const code=(error as{code?:string}).code??'CHART_DIGITIZER_INVALID_INPUT',readonly=code.endsWith('_READ_ONLY');return{status:readonly?'read_only':'error',code,message:readonly?'当前库处于恢复审阅或包含未知图表取数记录，只读展示，原内容保持。':'图表取数尚未确认保存，请核对标定、点集与来源后保留原输入重试。'};}
 private recordDto(e:Entity):DigitizerRecord{return{id:e.id,revision:e.revision,title:e.title,paperVersionId:e.paper_version_id,paperId:e.paper_id,assetSha256:e.asset_sha256,sourceAnchor:e.source_anchor,imagePixel:e.image_pixel,calibration:e.calibration,axesLabel:e.axes_label,method:'manual_point_picking',approximate:true,series:e.series,notes:e.notes};}
 async list():Promise<ChartDigitizerListResult>{
  try{
   const s=this.checked(await this.vault.readSnapshot()),snapshot:ChartDigitizerSnapshot={storeRevision:s.revision,records:[]};
   for(const e of Object.values(s.entities))if(e.lifecycle==='active'&&e.entity_type==='digitizer_record')snapshot.records.push(this.recordDto(e));
   snapshot.records.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
   return{status:'ready',snapshot};
  }catch(e){return this.failure(e);}
 }
 private async commit(id:string,build:(state:Snapshot,prior:Entity|undefined)=>Entity,raw:SaveRecordRequest):Promise<ChartDigitizerWriteResult<DigitizerRecord>>{
  try{
   assertJson(raw);if(Buffer.byteLength(encode(raw))>256*1024)throw new StoreError('CHART_DIGITIZER_SIZE_LIMIT');
   const prefix='digitizer_'+digest(encode(raw.requestId)).slice(0,24)+'_',operation=prefix+digest(encode({paperVersionId:raw.paperVersionId,id,requestId:raw.requestId,expectedRevision:raw.expectedRevision,fields:raw.fields})).slice(0,32);
   for(let attempt=0;attempt<4;attempt++){
    const state=this.checked(await this.vault.readSnapshot()),prior=state.entities[id];
    const known=state.commit.ledger[operation];
    if(known?.receipt.status==='applied'&&known.receipt.affected_entity_ids.includes(id)){
     if(!prior||prior.entity_type!=='digitizer_record'||prior.lifecycle!=='active')throw new StoreError('CHART_DIGITIZER_REPLAY_TARGET_READ_ONLY');
     return{status:'already_applied',record:this.recordDto(prior),storeRevision:state.revision};
    }
    if(Object.keys(state.commit.ledger).some(k=>k.startsWith(prefix)))throw new StoreError('CHART_DIGITIZER_REQUEST_REUSE');
    if(prior&&(prior.entity_type!=='digitizer_record'||prior.lifecycle!=='active'))throw new StoreError('CHART_DIGITIZER_TARGET_READ_ONLY');
    if(prior?.revision!==raw.expectedRevision&&!(prior===undefined&&raw.expectedRevision===0))return{status:'conflict',current:prior?this.recordDto(prior):null,message:'其他窗口已更新这条取数记录；您的点选与标定保留，请核对后明确合并。'};
    const entity=build(state,prior);
    const receipt=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:operation,entities:[entity]});
    if(receipt.status==='applied')return{status:'saved',record:this.recordDto(entity),storeRevision:state.revision+1};
    if(receipt.error_code==='STALE_REVISION'||receipt.error_code==='IDEMPOTENCY_REUSE')continue;
    return{status:'error',code:receipt.error_code??'CHART_DIGITIZER_WRITE_FAILED',message:'图表取数写入回执未确认，请保留原输入并以原请求重试。'};
   }
   throw new StoreError('CHART_DIGITIZER_BUSY');
  }catch(e){return this.failure(e);}
 }
 async saveRecord(raw:unknown):Promise<ChartDigitizerWriteResult<DigitizerRecord>>{
  let r:SaveRecordRequest;
  try{r=SaveRecordSchema.parse(raw) as SaveRecordRequest;}catch(e){return this.failure(e);}
  try{
   const{fields}=r;
   const anchor=fields.source_anchor;
   for(const rect of anchor.rectangles){
    if(rect[0]<0||rect[1]<0||rect[2]>1||rect[3]>1||rect[0]>=rect[2]||rect[1]>=rect[3])throw new StoreError('CHART_DIGITIZER_REGION_OUT_OF_BOUNDS');
   }
   const calibration=validateCalibrationShape(structuredClone(fields.calibration));
   makeTransform(calibration);
   const within=(px:{x:number;y:number})=>{if(!(px.x>=0&&px.x<=fields.image_pixel.width&&px.y>=0&&px.y<=fields.image_pixel.height))throw new StoreError('CHART_PIXEL_OUT_OF_IMAGE');};
   within(calibration.xAxis.p1.px);within(calibration.xAxis.p2.px);within(calibration.yAxis.p1.px);within(calibration.yAxis.p2.px);
   for(const s of fields.series)for(const p of s.points)within(p.px);
   const id=r.recordId??'digitizer_'+digest(encode([r.paperVersionId,fields.source_anchor.asset_sha256,fields.source_anchor.page_index,fields.source_anchor.rectangles])).slice(0,32);
   const timestamp=new Date().toISOString();
   return await this.commit(id,(state,prior)=>{
    const version=state.entities[r.paperVersionId];
    if(!version||version.entity_type!=='paper_version'||version.lifecycle!=='active')throw new StoreError('CHART_DIGITIZER_VERSION_MISSING');
    const paper=state.entities[version.paper_id];
    if(!paper||paper.entity_type!=='paper'||paper.lifecycle!=='active')throw new StoreError('CHART_DIGITIZER_PAPER_MISSING');
    const asset=state.entities[version.asset_id];
    if(!asset||asset.entity_type!=='asset'||asset.lifecycle!=='active')throw new StoreError('CHART_DIGITIZER_ASSET_MISSING');
    const anchor=fields.source_anchor;
    if(anchor.paper_version_id!==r.paperVersionId)throw new StoreError('CHART_DIGITIZER_ANCHOR_VERSION_MISMATCH');
    if(anchor.asset_sha256!==asset.sha256)throw new StoreError('CHART_DIGITIZER_ANCHOR_ASSET_MISMATCH');
    if(!Number.isSafeInteger(version.page_count)||anchor.page_index>=version.page_count)throw new StoreError('CHART_DIGITIZER_ANCHOR_PAGE_OUT_OF_RANGE');
    if(prior&&(prior.paper_version_id!==r.paperVersionId||prior.paper_id!==paper.id))throw new StoreError('CHART_DIGITIZER_SCOPE_IMMUTABLE');
    const series:DigitizerSeries[]=fields.series.map((s,index)=>({id:s.id??'series_'+digest(encode([id,index,s.name])).slice(0,16),name:s.name,points:s.points.map(p=>({order:p.order,px:{x:p.px.x,y:p.px.y}}))}));
    return{...(prior??{schema_version:'1.0',entity_type:'digitizer_record',id,created_at:timestamp,lifecycle:'active'}),title:fields.title,paper_version_id:version.id,paper_id:paper.id,asset_sha256:asset.sha256,source_anchor:structuredClone(anchor),image_pixel:{width:fields.image_pixel.width,height:fields.image_pixel.height},calibration,axes_label:{x:fields.axes_label.x,y:fields.axes_label.y},method:'manual_point_picking',approximate:true,series,notes:fields.notes,revision:r.expectedRevision+1,updated_at:timestamp} as Entity;
   },r);
  }catch(e){return this.failure(e);}
 }
 buildCsv(record:DigitizerRecord):string{
  const t=makeTransform(record.calibration),lines=[CSV_HEADER,'series,x,y'];
  for(const s of record.series)for(const p of s.points){const v=t.forward(p.px);lines.push(`${csvField(s.name)},${csvNumber(v.x)},${csvNumber(v.y)}`);}
  return lines.join('\n')+'\n';
 }
 buildExportJson(record:DigitizerRecord,exportedAt:string):ChartDigitizerExportJson{
  const t=makeTransform(record.calibration);
  const series=record.series.map(s=>{
   const points=s.points.map(p=>{
    const v=t.forward(p.px);
    return{x:v.x,y:v.y,px:{x:p.px.x,y:p.px.y}};
   });
   return{name:s.name,points};
  });
  return{
   format:'paperbus-chart-digitizer-export-v1',approximate:true,method:'manual_point_picking',notice:EXPORT_NOTICE,exported_at:exportedAt,
   calibration:structuredClone(record.calibration),axes_label:{x:record.axesLabel.x,y:record.axesLabel.y},
   data:{series},
   record:structuredClone(record),
  };
 }
}
const csvNumber=(v:number)=>String(v);
const csvField=(v:string)=>/[",\n\r]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;

/** T17/§13.1/A41：图表近似取数共享契约。
 * 只做人工点选基线：方法恒为 manual_point_picking，approximate 恒为 true；
 * 点集只存像素坐标，数据坐标始终由当前标定实时换算（校准修正自动重算，不留陈旧数据）。 */
import{z}from'zod';import{SourceAnchorSchema}from'./evidence-api';

const text=(max:number)=>z.string().min(1).max(max);
export const ChartCalPointSchema=z.object({px:z.object({x:z.number(),y:z.number()}).strict(),data:z.number()}).strict();
export const ChartAxisSchema=z.object({axis:z.enum(['x','y']),scale:z.enum(['linear','log']),p1:ChartCalPointSchema,p2:ChartCalPointSchema}).strict();
export const ChartCalibrationSchema=z.object({xAxis:ChartAxisSchema,yAxis:ChartAxisSchema}).strict();
export const DigitizerSeriesInputSchema=z.object({id:z.string().max(80).optional(),name:text(200),points:z.array(z.object({order:z.number().int().min(0).max(999999),px:z.object({x:z.number(),y:z.number()}).strict()}).strict()).max(5000)}).strict();
export const DigitizerFieldsSchema=z.object({
 title:text(300),
 source_anchor:SourceAnchorSchema,
 image_pixel:z.object({width:z.number().int().min(1).max(1000000),height:z.number().int().min(1).max(1000000)}).strict(),
 calibration:ChartCalibrationSchema,
 axes_label:z.object({x:z.string().max(200).nullable(),y:z.string().max(200).nullable()}).strict(),
 series:z.array(DigitizerSeriesInputSchema).max(20),
 notes:z.string().max(4000),
}).strict();
export const SaveRecordSchema=z.object({
 recordId:z.string().min(1).max(80).optional(),
 paperVersionId:z.string().min(1).max(80),
 expectedRevision:z.number().int().min(0),
 requestId:z.string().min(4).max(120),
 fields:DigitizerFieldsSchema,
}).strict();
export type ChartCalPoint=z.infer<typeof ChartCalPointSchema>;
export type ChartAxis=z.infer<typeof ChartAxisSchema>;
export type ChartCalibration=z.infer<typeof ChartCalibrationSchema>;
export type DigitizerFields=z.infer<typeof DigitizerFieldsSchema>;
export type SaveRecordRequest=z.infer<typeof SaveRecordSchema>;
export interface DigitizerSeries{id:string;name:string;points:{order:number;px:{x:number;y:number}}[]}
export interface DigitizerRecord{id:string;revision:number;title:string;paperVersionId:string;paperId:string;assetSha256:string;sourceAnchor:z.infer<typeof SourceAnchorSchema>;imagePixel:{width:number;height:number};calibration:ChartCalibration;axesLabel:{x:string|null;y:string|null};method:'manual_point_picking';approximate:true;series:DigitizerSeries[];notes:string}
export interface ChartDigitizerSnapshot{storeRevision:number;records:DigitizerRecord[]}
export type ChartDigitizerFailure={status:'error'|'read_only';code:string;message:string};
export type ChartDigitizerListResult={status:'ready';snapshot:ChartDigitizerSnapshot}|ChartDigitizerFailure;
export type ChartDigitizerWriteResult<T>= {status:'saved';record:T;storeRevision:number}|{status:'conflict';current:T|null;message:string}|{status:'already_applied';record:T;storeRevision:number}|ChartDigitizerFailure;
export interface ChartDigitizerExportJson{
 format:'paperbus-chart-digitizer-export-v1';
 approximate:true;
 method:'manual_point_picking';
 notice:string;
 exported_at:string;
 calibration:ChartCalibration;
 axes_label:{x:string|null;y:string|null};
 data:{series:{name:string;points:{x:number;y:number;px:{x:number;y:number}}[]}[]};
 record:DigitizerRecord;
}
export type DigitizerExportFormat='csv'|'json';
export type DigitizerExportRequest={recordId:string;format:DigitizerExportFormat;expectedRevision?:number};
export type DigitizerExportResult={status:'saved'|'cancelled'|'error';path?:string;message:string};
export interface ChartDigitizerApi{
 listDigitizerRecords():Promise<ChartDigitizerListResult>;
 saveDigitizerRecord(request:SaveRecordRequest):Promise<ChartDigitizerWriteResult<DigitizerRecord>>;
 exportDigitizerRecord(request:DigitizerExportRequest):Promise<DigitizerExportResult>;
}

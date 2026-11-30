import type { PaperAsset } from './workspace-api';

export type ImportItemStatus='queued'|'importing'|'imported'|'duplicate'|'error'|'cancelled';
export interface ImportBatchItem {
  id:string;
  file_name:string;
  status:ImportItemStatus;
  paper?:PaperAsset;
  message?:string;
}
/** Renderer-safe projection. Original selected paths stay in the main process. */
export interface ImportBatchSnapshot {
  job_id:string;
  status:'running'|'completed'|'cancelled';
  items:ImportBatchItem[];
  total:number;
  finished:number;
  cancel_requested:boolean;
}

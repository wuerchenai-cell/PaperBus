import path from 'node:path';

export type ImportBatchRequest = {action:'choose'} | {action:'status';job_id:string} | {action:'cancel';job_id:string} | {action:'drop';paths:string[]};
/** This channel accepts PDF import operations, never arbitrary filesystem commands. */
export function parseImportBatchRequest(input:unknown):ImportBatchRequest {
 if(!input || typeof input!=='object' || Array.isArray(input))throw new Error('Invalid PDF import request');
 const v=input as Record<string,unknown>;
 const exact=(keys:string[])=>Object.keys(v).every(k=>keys.includes(k))&&keys.every(k=>Object.hasOwn(v,k));
 if(v.action==='choose'&&exact(['action']))return {action:'choose'};
 if((v.action==='status'||v.action==='cancel')&&exact(['action','job_id'])&&typeof v.job_id==='string'&&v.job_id.length>0&&v.job_id.length<=100&&!/[\x00-\x1f]/.test(v.job_id))return {action:v.action,job_id:v.job_id};
 if(v.action==='drop'&&exact(['action','paths'])&&Array.isArray(v.paths)&&v.paths.length>0&&v.paths.length<=100&&v.paths.every(p=>typeof p==='string'&&p.length<=32767&&path.isAbsolute(p)&&!/[\x00-\x1f]/.test(p)&&!/(^|[\\/])\.workbuddy([\\/]|$)/i.test(p)))return {action:'drop',paths:[...v.paths]};
 throw new Error('Invalid PDF import request');
}

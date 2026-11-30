import{z}from'zod';import type{ProjectContext}from'./project-context';
export const PROJECT_DISPLAY_FILE='project-display.json';
export const ProjectDisplayNameSchema=z.string().trim().min(1).max(120).refine(s=>!/[\u0000-\u001f\u007f]/.test(s),'name contains control characters');
export const ProjectDisplaySchema=z.object({version:z.literal(1),revision:z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),name:ProjectDisplayNameSchema}).strict();
export type ProjectDisplaySnapshot={status:'ready';revision:number;name:string;persisted:boolean}|{status:'read_only';name:string;message:string};
export type RenameProjectResult={status:'saved';revision:number;name:string}|{status:'conflict';current:ProjectDisplaySnapshot;message:string}|{status:'read_only'|'error';message:string};
export interface ProjectDisplayApi{onProjectDisplayChanged(listener:(context:ProjectContext)=>void):()=>void;readProjectDisplay():Promise<ProjectDisplaySnapshot>;renameProjectDisplay(request:{name:string;expectedRevision:number}):Promise<RenameProjectResult>}

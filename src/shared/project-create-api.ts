import type{OpenProjectResult,PackageFailure}from'./research-package-api';
export interface CreateProjectRequest{name:string}
export type CreateProjectResult={status:'created';creation_id:string;project_path:string}|{status:'cancelled'}|PackageFailure;
export interface ProjectCreationApi{createResearchProject(request:CreateProjectRequest):Promise<CreateProjectResult>;openCreatedProject(request:{creation_id:string}):Promise<OpenProjectResult>}

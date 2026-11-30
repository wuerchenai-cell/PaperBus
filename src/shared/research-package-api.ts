export interface PackageSummary{revision:number;commit_id:string;files:number;bytes:number;papers:number;notes:number;evidence:number;views:number;drafts:number}
export type PackageFailure={status:'error';code:string;message:string;partial_project_path?:string};
export type ExportPackageResult={status:'exported';file_path:string;bytes:number;sha256:string;summary:PackageSummary}|{status:'cancelled'}|PackageFailure;
export type RestorePackageResult={status:'restored';restore_id:string;project_path:string;summary:PackageSummary}|{status:'cancelled'}|PackageFailure;
export type OpenProjectResult={status:'requested';project_path:string}|{status:'cancelled'}|PackageFailure;
export interface ResearchPackageApi{exportResearchPackage():Promise<ExportPackageResult>;restoreResearchPackage():Promise<RestorePackageResult>;openRestoredProject(request:{restore_id:string}):Promise<OpenProjectResult>;openResearchProject():Promise<OpenProjectResult>}

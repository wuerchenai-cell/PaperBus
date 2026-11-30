/** Read-only path projection, not a canonical resource or movable project ID. */
export interface ProjectContext{folder_name:string;root_path:string;path_key:string;display_name?:string;display_revision?:number;display_read_only?:boolean}
export function isProjectContext(value:unknown):value is ProjectContext{const v=value as ProjectContext;return Boolean(v&&typeof v.folder_name==='string'&&v.folder_name.length>0&&typeof v.root_path==='string'&&v.root_path.length>0&&typeof v.path_key==='string'&&/^path_[a-f0-9]{24}$/.test(v.path_key));}
export function projectTitle(context:ProjectContext){return'PaperBus — '+(context.display_name??'未命名项目').replace(/[\x00-\x1f\x7f]/g,' ');}

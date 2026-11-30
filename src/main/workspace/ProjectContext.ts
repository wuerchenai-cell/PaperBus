import path from'node:path';import{createHash}from'node:crypto';import{projectTitle,type ProjectContext}from'../../shared/project-context';
export function projectContext(root:string):ProjectContext{if(!path.isAbsolute(root)||root.includes('\0'))throw Error('ABSOLUTE_PROJECT_ROOT_REQUIRED');const absolute=path.resolve(root);return Object.freeze({folder_name:path.basename(absolute)||path.parse(absolute).root,root_path:absolute,path_key:'path_'+createHash('sha256').update(absolute.toLowerCase()).digest('hex').slice(0,24)});}
export const projectWindowTitle=projectTitle;

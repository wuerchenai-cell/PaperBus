import{spawn}from'node:child_process';import{mkdirSync,lstatSync}from'node:fs';import path from'node:path';import{createHash}from'node:crypto';
export function projectLaunchPlan(root:string,options:{executable:string;packaged:boolean;mainEntry:string;environment:NodeJS.ProcessEnv}){
 if(!path.isAbsolute(root)||!path.isAbsolute(options.executable)||!path.isAbsolute(options.mainEntry))throw Error('INVALID_PROJECT_LAUNCH_PATH');
 const env={...options.environment,PAPERBUS_VAULT:path.resolve(root),PAPERBUS_PROJECT_PROFILE:'1'};for(const name of['NODE_OPTIONS','NODE_PATH','ELECTRON_RUN_AS_NODE'])delete(env as NodeJS.ProcessEnv)[name];
 return{executable:options.executable,args:options.packaged?[]:[options.mainEntry],options:{env,detached:true,stdio:'ignore' as const,windowsHide:true}};
}
export async function launchResearchProject(root:string,options:{executable:string;packaged:boolean;mainEntry:string;environment:NodeJS.ProcessEnv}):Promise<void>{
 const plan=projectLaunchPlan(root,options);await new Promise<void>((resolve,reject)=>{const child=spawn(plan.executable,plan.args,plan.options);child.once('error',reject);child.once('spawn',()=>{child.unref();resolve();});});
}
/** Restored/opened projects use separate Chromium profiles; no cookies copied. */
export function initializeProjectProfile(app:{getPath(name:'appData'):string;setPath(name:'userData',value:string):void},environment:NodeJS.ProcessEnv){
 if(environment.PAPERBUS_PROJECT_PROFILE!=='1')return;const root=environment.PAPERBUS_VAULT;if(!root||!path.isAbsolute(root))throw Error('INVALID_PROJECT_PROFILE');
 const key=createHash('sha256').update(path.resolve(root).toLowerCase()).digest('hex').slice(0,24),profile=path.join(app.getPath('appData'),'PaperBus','project-profiles',key);let cursor=path.parse(profile).root;
 for(const segment of profile.slice(cursor.length).split(path.sep)){cursor=path.join(cursor,segment);try{if(lstatSync(cursor).isSymbolicLink())throw Error('PROJECT_PROFILE_LINK_NOT_ALLOWED');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}}
 mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
}

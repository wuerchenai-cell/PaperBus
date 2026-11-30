import{z}from'zod';import{IdSchema,assertJson}from'./workspace';
export const APP_COMMAND_IDS=['file.new','file.open','file.import','file.package','file.agent','file.save','file.export','file.backup','file.restore','file.rename','view.close','view.sidebar','view.canvas','view.horizontal','view.vertical','view.writing','view.focus','view.return','view.all','edit.undo','edit.redo','edit.find','edit.projectFind','tools.browser','tools.note','tools.compare','tools.symbol','tools.chart','tools.tensor','tools.compute','tools.experiment','help.start','help.commands','help.shortcuts','help.agent','help.feedback','help.about']as const;
export type AppCommandId=typeof APP_COMMAND_IDS[number];
export const AppCommandScopeSchema=z.object({projectKey:z.string().regex(/^path_[a-f0-9]{24}$/),workspaceId:IdSchema}).strict();
export const AppCommandSchema=z.object({id:z.enum(APP_COMMAND_IDS),scope:AppCommandScopeSchema.optional(),targetViewId:IdSchema.optional()}).strict();
export type AppCommand=z.infer<typeof AppCommandSchema>;
export interface AppCommandContext{projectKey:string|null;workspaceId:string|null;focusedViewId:string|null}
export const AppCommandStateSchema=z.object({scope:AppCommandScopeSchema,focusedViewId:IdSchema.nullable(),available:z.array(z.enum(APP_COMMAND_IDS)).max(APP_COMMAND_IDS.length)}).strict().refine(v=>new Set(v.available).size===v.available.length,'duplicate commands');
export type AppCommandState=z.infer<typeof AppCommandStateSchema>;
export interface AppCommandApi{onAppCommand(listener:(command:AppCommand)=>void):()=>void;setAppCommandState(state:AppCommandState):Promise<void>}
export function parseAppCommand(raw:unknown){assertJson(raw);return AppCommandSchema.parse(raw);}

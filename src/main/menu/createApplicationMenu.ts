import type{MenuItemConstructorOptions}from'electron';
import type{AppCommand,AppCommandId,AppCommandState}from'../../shared/app-command';
/** Pure template builder: Electron owns native edit focus. Business commands
 * use fixed IDs and the renderer's scoped router, never script strings.
 */
export function createApplicationMenu(state:AppCommandState|null,send:(command:AppCommand)=>void,close:()=>void,isMainFocused:()=>boolean=()=>true,checkForUpdates?:()=>void):MenuItemConstructorOptions[]{
 const enabled=new Set(state?.available??[]),targeted=new Set<AppCommandId>(['file.save','file.export','view.focus','view.close','edit.find']);
 const action=(id:AppCommandId,label:string,accelerator?:string):MenuItemConstructorOptions=>({id,label:enabled.has(id)?label:label+'（当前不可用）',enabled:enabled.has(id),...(accelerator?{accelerator}:{}),click:()=>{if(!state||!enabled.has(id)||!isMainFocused())return;send({id,scope:state.scope,...(targeted.has(id)&&state.focusedViewId?{targetViewId:state.focusedViewId}:{})});}});
 const separator:MenuItemConstructorOptions={type:'separator'};
 return[
  {label:'文件(&F)',submenu:[action('file.new','新建研究项目…','Ctrl+N'),action('file.open','打开研究项目…','Ctrl+O'),separator,action('file.import','导入原始资料…','Ctrl+I'),action('file.package','导入论文成果包…','Ctrl+Shift+I'),action('file.agent','准备外部Agent任务…'),separator,action('file.save','保存当前编辑与现场','Ctrl+S'),action('file.export','导出当前成果…'),action('file.backup','备份研究包…','Ctrl+Shift+S'),action('file.restore','从研究包恢复…'),action('file.rename','修改项目显示名…'),action('view.close','关闭当前窗口','Ctrl+W'),separator,{label:'退出',click:()=>{if(isMainFocused())close();}}]},
  {label:'编辑(&E)',submenu:[enabled.has('edit.undo')?action('edit.undo','撤销画布操作','Ctrl+Z'):{role:'undo',label:'撤销'},enabled.has('edit.redo')?action('edit.redo','重做画布操作','Ctrl+Y'):{role:'redo',label:'重做'},separator,{role:'cut',label:'剪切'},{role:'copy',label:'复制'},{role:'paste',label:'粘贴'},{role:'selectAll',label:'全选'},separator,action('edit.find','当前内容中查找…','Ctrl+F'),action('edit.projectFind','检索项目资料…','Ctrl+Shift+F'),separator,action('help.commands','查找可用命令…','Ctrl+Shift+P')]},
  {label:'视图(&V)',submenu:[action('view.sidebar','侧栏显隐','Ctrl+Alt+B'),action('view.canvas','自由画布'),action('view.horizontal','左右对照'),action('view.vertical','上下对照'),action('view.writing','阅读与写作'),separator,action('view.focus','聚焦当前视图'),action('view.return','返回工作区'),action('view.all','显示全部视图')]},
  {label:'工具(&T)',submenu:[action('tools.browser','浏览器'),action('tools.note','独立笔记'),action('tools.compare','文献比较'),action('tools.symbol','符号与复习'),action('tools.chart','图表取数'),action('tools.tensor','张量核对'),action('tools.compute','受控计算'),action('tools.experiment','实验包'),separator,action('help.shortcuts','画布快捷键设置…')]},
  {label:'帮助(&H)',submenu:[action('help.start','开始使用','F1'),action('help.agent','Agent制作说明与模板…'),action('help.feedback','记录问题与反馈'),separator,...(checkForUpdates?[{id:'help.checkUpdates',label:'检查更新…',click:()=>{if(isMainFocused())checkForUpdates();}}]:[]),action('help.about','关于 PaperBus')]},
 ];
}

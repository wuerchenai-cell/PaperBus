import{z}from'zod';
export const DEFAULT_CANVAS_SHORTCUTS={all:'K',selected:'F',focus:'Enter',duplicate:'Ctrl+D'}as const;
const format = /^(?:[A-Z]|Enter|Ctrl\+(?:Shift\+)?[A-Z])$/;
const reserved = new Map<string,string>([
  ['Ctrl+A','全选'], ['Ctrl+B','正文粗体'], ['Ctrl+C','复制'], ['Ctrl+F','当前内容查找'],
  ['Ctrl+I','导入原始资料'], ['Ctrl+L','浏览器地址栏快捷键'], ['Ctrl+N','新建研究项目'],
  ['Ctrl+O','打开研究项目'], ['Ctrl+S','保存当前编辑与现场'], ['Ctrl+V','粘贴'],
  ['Ctrl+W','关闭当前窗口'], ['Ctrl+X','剪切'], ['Ctrl+Y','重做'], ['Ctrl+Z','撤销'],
  ['Ctrl+Shift+F','检索项目资料'], ['Ctrl+Shift+I','导入论文成果包'],
  ['Ctrl+Shift+S','备份研究包'], ['Ctrl+Shift+Z','编辑器重做键'], ['Ctrl+Shift+P','查找可用命令'],
]);

export function canvasShortcutKeyProblem(value:string) {
  if (!format.test(value)) return {kind:'format'} as const;
  const action = reserved.get(value);
  return action ? {kind:'reserved',action} as const : null;
}

const key=z.string().regex(format).refine(k=>!reserved.has(k),'This key is reserved for text, browser or desktop commands');
export const CanvasShortcutsSchema=z.object({all:key,selected:key,focus:key,duplicate:key}).strict().refine(v=>new Set(Object.values(v)).size===4,'Two canvas actions cannot share a key');
export type CanvasShortcuts=z.infer<typeof CanvasShortcutsSchema>;

import {DEFAULT_CANVAS_SHORTCUTS,type CanvasShortcuts} from '../../shared/canvas-shortcuts';
export function ShortcutReference({value}:{value?:CanvasShortcuts}){
 const keys={...DEFAULT_CANVAS_SHORTCUTS,...value};
 const rows=[
  ['文件与项目','Ctrl+N / Ctrl+O','新建 / 打开研究项目'],
  ['文件与项目','Ctrl+I / Ctrl+Shift+I','导入原始资料 / 导入论文成果包'],
  ['当前阅读窗口','Ctrl+S / Ctrl+W','保存当前编辑与现场 / 关闭当前窗口'],
  ['查找','Ctrl+F / Ctrl+Shift+F','当前已显示内容 / 项目资料检索'],
  ['命令与帮助','Ctrl+Shift+P / F1','查找可用命令 / 开始使用'],
  ['工作区','Ctrl+Alt+B','收起 / 展开侧栏'],
  ['画布标题或边框','Delete / Ctrl+Z / Ctrl+Y','关闭选中视图 / 撤销 / 重做画布操作'],
  ['画布标题或边框',`${keys.all} / ${keys.selected}`,'适应全部 / 适应所选'],
  ['画布标题或边框',`${keys.focus} / ${keys.duplicate}`,'聚焦 / 再开独立视图'],
  ['原文或阅读正文','滚轮 / Ctrl+滚轮','滚动正文 / 调整当前内容倍率'],
  ['画布空白处','滚轮；中键、右键或空格拖动','画布缩放；平移视野'],
  ['文本编辑框','Ctrl+Z / Ctrl+Y','编辑器自己的撤销 / 重做，不关闭或移动画布窗口'],
 ];
 return <details className="pb-shortcut-reference"><summary>查看全部常用快捷键与作用范围</summary><p>先看焦点在哪里。同一个组合可能由编辑器、网页或画布处理；正在组词时不会抢走输入。这里列出现有操作，下面四项可自定义；修改保存后生效。</p><table><thead><tr><th>作用范围</th><th>按键</th><th>动作</th></tr></thead><tbody>{rows.map(([scope,key,action])=><tr key={scope+key}><td>{scope}</td><td><kbd>{key}</kbd></td><td>{action}</td></tr>)}</tbody></table><p>窗口关闭不等于删除资料；资料回收需要影响预览与确认。不可用命令可查看菜单提示，或先完成当前保存。</p></details>;
}

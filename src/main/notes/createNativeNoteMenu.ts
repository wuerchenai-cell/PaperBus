import type {MenuItemConstructorOptions} from 'electron';
import type {NativeNoteUiCommand} from '../../shared/native-note-window-port';

export interface NativeNoteMenuNavigation {
  returnToWorkspace?: () => void;
  requestQuit?: () => void;
}

/** Editing targets this note. Application exit only requests the workspace's
 * existing close handshake; it must never become a direct app.quit role. */
export function createNativeNoteMenu(send: (command: NativeNoteUiCommand) => void, close: () => void, navigation: NativeNoteMenuNavigation = {}): MenuItemConstructorOptions[] {
  const action = (id: string, label: string, command: NativeNoteUiCommand, accelerator?: string): MenuItemConstructorOptions => ({
    id, label, ...(accelerator ? {accelerator} : {}), click: () => send(command),
  });
  return [
    {label: '文件(&F)', submenu: [
      action('native.save', '保存此笔记', 'save', 'CmdOrCtrl+S'),
      {type: 'separator'},
      {label: '导出与项目操作请回主工作台', enabled: false},
      ...(navigation.returnToWorkspace ? [{id: 'native.workspace', label: '返回阅读工作台', click: navigation.returnToWorkspace}] : []),
      {id: 'native.close', label: '关闭此窗口', accelerator: 'CmdOrCtrl+W', click: close},
      ...(navigation.requestQuit ? [{type: 'separator' as const}, {id: 'native.quit', label: '退出 PaperBus…', click: navigation.requestQuit}] : []),
    ]},
    {label: '编辑(&E)', submenu: [
      action('native.undo', '撤销笔记编辑', 'undo', 'CmdOrCtrl+Z'),
      action('native.redo', '重做笔记编辑', 'redo', 'CmdOrCtrl+Y'),
      {type: 'separator'},
      {role: 'cut', label: '剪切'}, {role: 'copy', label: '复制'},
      {role: 'paste', label: '粘贴'}, {role: 'selectAll', label: '全选'},
    ]},
    {label: '视图(&V)', submenu: [
      action('native.reading', '切换阅读排版与编辑', 'toggle-reading'),
      action('native.history', '笔记版本历史', 'history'),
    ]},
    {label: '帮助(&H)', submenu: [
      {label: '此窗口仅操作当前笔记', enabled: false},
      {label: '保存冲突时保留草稿，关闭仍需确认', enabled: false},
    ]},
  ];
}

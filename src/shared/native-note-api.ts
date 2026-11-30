/**
 * native-note-api.ts
 *
 * PaperBus 原生独立笔记窗口专用的数据契约与 IPC 通信协议。
 * 遵循最小特权原则：只暴露笔记编辑、共享正文 CAS 提交、关窗保护与主屏找回能力，
 * 绝不向独立窗口暴露通用 Command/文件/Shell 等越权通道。
 */

import type { VersionedBody } from './workspace';
import type { SaveNoteResult } from './workspace-api';

export interface NativeNoteWindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NativeNoteWindowInitData {
  windowId: string;
  noteId: string;
  viewId: string;
  title: string;
  revision: number;
  body: VersionedBody;
  bounds: NativeNoteWindowBounds;
  manualAnswerAvailable?: boolean;
}

export interface NativeNoteSaveRequest {
  noteId: string;
  viewId: string;
  expectedRevision: number;
  title: string;
  body: VersionedBody;
}

export interface NativeNoteUpdatedEvent {
  noteId: string;
  revision: number;
  title: string;
  body: VersionedBody;
}

export interface NativeNoteJumpEvidenceRequest {
  noteId: string;
  evidenceId: string;
}

export interface NativeNoteCloseReply {
  windowId: string;
  canClose: boolean;
  draftDirty?: boolean;
}

export interface NativeNoteResetToPrimaryRequest {
  windowId: string;
}

export interface NativeNoteSetDirtyRequest {
  windowId: string;
  isDirty: boolean;
}

/**
 * 原生独立笔记窗口在渲染进程（window.nativeNoteBridge）注入的最小特权 API
 */
export interface NativeNoteBridge {
  /** 获取初始笔记数据与窗口身份 */
  init(): Promise<NativeNoteWindowInitData>;
  /** 提交保存（带 expectedRevision CAS 保护） */
  saveNote(request: NativeNoteSaveRequest): Promise<SaveNoteResult>;
  /** 告知主进程当前窗口编辑状态脏标志（用于原生关闭拦截） */
  setDirty(isDirty: boolean): Promise<void>;
  /** 回跳主工作台并定位高亮证据 */
  jumpEvidence(evidenceId: string): Promise<boolean>;
  /** 将当前窗口位置重置回主显示器工作区中央 */
  resetToPrimary(): Promise<void>;
  /** 监听来自主进程的正文更新广播（其他独立窗口或主画布提交了同一笔记） */
  onNoteUpdated(callback: (event: NativeNoteUpdatedEvent) => void): () => void;
  /** 监听原生关窗请求（进行未保存脏状态拦截与询问） */
  onRequestClose(callback: () => Promise<boolean> | boolean): () => void;
  /** 响应关窗拦截判断（确认是否放行关闭） */
  replyClose(canClose: boolean): Promise<void>;
}

declare global {
  interface Window {
    nativeNoteBridge?: NativeNoteBridge;
  }
}

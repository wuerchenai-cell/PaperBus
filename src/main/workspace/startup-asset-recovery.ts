import path from 'node:path';
import type { AssetRecoveryGap, AssetRecoveryInspection } from '../../shared/asset-recovery-api';
import { MissingAssetRecoveryService } from '../store/MissingAssetRecoveryService';
import { VaultStore } from '../store/VaultStore';

export interface StartupAssetPrompt {
  inspection: Extract<AssetRecoveryInspection, { status: 'ready' }>;
  restored: number;
  lastError?: { code: string; message: string };
}

export interface StartupAssetDialogs {
  decide(prompt: StartupAssetPrompt): Promise<'find' | 'retry' | 'exit'>;
  choose(gap: AssetRecoveryGap): Promise<string | null>;
}

/** Before workbench services exist, offer explicit exact-content relinking.
 * Normal opening continues to verify the complete canonical snapshot. */
export async function openWorkspaceWithAssetRecovery<T>(
  root: string,
  open: () => Promise<T>,
  dialogs: StartupAssetDialogs,
): Promise<T | null> {
  let originalError: unknown;
  try {
    return await open();
  } catch (error) {
    originalError = error;
  }

  let service: MissingAssetRecoveryService;
  try {
    service = new MissingAssetRecoveryService(await VaultStore.assetRecoverySource(root));
  } catch {
    throw originalError;
  }
  let inspection = await service.inspect();
  if (inspection.status !== 'ready' || inspection.totalGaps === 0) throw originalError;

  let restored = 0;
  let lastError: StartupAssetPrompt['lastError'];
  while (true) {
    if (inspection.status !== 'ready') throw originalError;
    if (inspection.totalGaps === 0) return await open();

    const action = await dialogs.decide({ inspection, restored, ...(lastError ? { lastError } : {}) });
    if (action === 'exit') return null;
    if (action === 'find') {
      const gap = inspection.gaps.find(item => item.status === 'missing');
      if (!gap) throw originalError;
      const result = await service.restore({
        commitId: inspection.commitId,
        headSha256: inspection.headSha256,
        assetSha256: gap.assetSha256,
        kind: gap.kind,
      }, () => dialogs.choose(gap));
      if (result.status === 'error') {
        lastError = { code: result.code, message: result.message };
      } else {
        lastError = undefined;
        if (result.status !== 'cancelled') restored++;
      }
    }
    // Refresh authenticated HEAD after every action, including cancellation.
    // A stale picker never grants permission to repair a different commit.
    inspection = await service.inspect();
  }
}

interface NativeDialogs {
  showMessageBox(options: {
    type: 'warning'; title: string; message: string; detail: string;
    buttons: string[]; defaultId: number; cancelId: number; noLink: boolean;
  }): Promise<{ response: number }>;
  showOpenDialog(options: {
    title: string; defaultPath: string; properties: 'openFile'[];
    filters: { name: string; extensions: string[] }[];
  }): Promise<{ canceled: boolean; filePaths: string[] }>;
}

export function createStartupAssetDialogs(native: NativeDialogs): StartupAssetDialogs {
  return {
    async decide(prompt) {
      const gap = prompt.inspection.gaps.find(item => item.status === 'missing');
      const actions: ('find' | 'retry' | 'exit')[] = gap ? ['find', 'retry', 'exit'] : ['retry', 'exit'];
      const detail = [
        gap
          ? '下一份缺失原件：' + gap.fileName + '（' + gap.bytes.toLocaleString('zh-CN') + ' 字节）'
          : '库内已有内容不符或无法读取的文件，保留原状，不会覆盖。请从已有研究包恢复到新项目。',
        gap ? '请选择当初导入的原文件。仅在完整SHA-256与大小一致后补回缺失副本，原文件和提交不修改。' : '',
        prompt.restored ? '已确认找回 ' + prompt.restored + ' 份原件。' : '',
        prompt.lastError ? prompt.lastError.message + '（' + prompt.lastError.code + '）' : '',
        '可以退出后再处理。不要删除 HEAD、对象文件或原目录。',
      ].filter(Boolean).join('\n\n');
      const chosen = await native.showMessageBox({
        type: 'warning',
        title: 'PaperBus · 项目原件需要找回',
        message: '项目暂时无法打开：缺失或异常的原件 ' + prompt.inspection.totalGaps + ' 项',
        detail,
        buttons: gap ? ['查找这份原件…', '重新检查', '退出'] : ['重新检查', '退出'],
        defaultId: 0,
        cancelId: actions.length - 1,
        noLink: true,
      });
      return actions[chosen.response] ?? 'exit';
    },
    async choose(gap) {
      const chosen = await native.showOpenDialog({
        title: '找回原件：' + gap.fileName,
        defaultPath: path.basename(gap.fileName),
        properties: ['openFile'],
        filters: gap.kind === 'pdf'
          ? [{ name: 'PDF 原始文件', extensions: ['pdf'] }]
          : [{ name: '原始文件', extensions: ['*'] }],
      });
      return chosen.canceled || chosen.filePaths.length !== 1 ? null : chosen.filePaths[0];
    },
  };
}

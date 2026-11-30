/**
 * r2 导出运行时：真实宿主（vault/资产）驱动，项目既有写盘边界与错误码对齐。
 *
 * 与 r1 的差异：
 *  - 输入为真实 paperbus_ast_v1 快照（note-adapter 适配）；
 *  - 资产先按 asset_id 解析并**校验字节 SHA256**，不一致拒绝导出；
 *  - 项目错误码：EXPORT_INSIDE_VAULT / EXPORT_LINK_NOT_ALLOWED / EXPORT_BUSY /
 *    EXPORT_TARGET_EXISTS / EXPORT_VERIFY_FAILED / EXPORT_NOTE_CHANGED_DURING_EXPORT；
 *  - 写盘：临时文件('wx') + 独占发布；显式覆盖直接原子rename，不先删除目标；
 *  - revision 变化：默认拒绝（reject），可选“继续导出原快照并说明”。
 */
import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {checkedExportTarget} from '../export/export-target';
import {verifyExportFile,cleanupExportTemporary} from '../export/export-file-io';
import {publishExportFile} from '../export/publish-export-file';
import { renderDocx } from './writers/docx';
import { renderPptx } from './writers/pptx';
import { formatBibliography, type CitationStyleId } from './citation/gbt7714';
import { noteSnapshotToExportDocument, type RealNoteSnapshot } from './model/note-adapter';
import type { ExportDiagnostic, ExportDocument } from './model/types';

export type ExportFormat = 'docx' | 'pptx';
export type ExportStatus = 'saved' | 'cancelled' | 'error';

export interface OfficeExportRequest {
  format: ExportFormat;
  outputPath: string;
  overwrite?: boolean;
  vaultPath: string;
  snapshot: RealNoteSnapshot;
  loadAsset: (assetId: string) => Promise<Buffer | undefined>;
  isCancelled?: () => boolean;
  currentRevisionHash?: string;
  onRevisionChanged?: 'reject' | 'continue';
  citationStyle?: CitationStyleId;
}

export interface OfficeExportReceipt {
  status: ExportStatus;
  format: ExportFormat;
  noteId: string;
  revision: number;
  revisionHash: string;
  frozenAt: string;
  outputPath?: string;
  bytes?: number;
  sha256?: string;
  formulaCount?: number;
  bibliographyStyle?: string;
  bibliographyProcessor?: string;
  degraded: ExportDiagnostic[];
  diagnostics: ExportDiagnostic[];
  code?: string;
  message?: string;
}

const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

function hasSymlinkAncestor(target: string): boolean {
  let dir = path.dirname(path.resolve(target));
  const seen: string[] = [];
  while (true) {
    seen.push(dir);
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const candidate of seen) {
    try {
      if (fs.lstatSync(candidate).isSymbolicLink()) return true;
    } catch {
      /* 不存在的祖先：由后续 mkdir 报错 */
    }
  }
  return false;
}

export class OfficeExportRuntime {
  private busy = false;

  public async exportOffice(req: OfficeExportRequest): Promise<OfficeExportReceipt> {
    const base: OfficeExportReceipt = {
      status: 'error',
      format: req.format,
      noteId: req.snapshot.noteId,
      revision: req.snapshot.revision,
      revisionHash: req.snapshot.revisionHash,
      frozenAt: req.snapshot.frozenAt,
      degraded: [],
      diagnostics: [],
    };

    if (req.format !== 'docx' && req.format !== 'pptx') {
      return { ...base, code: 'OFFICE_BAD_FORMAT', message: `不支持的格式 ${String(req.format)}` };
    }
    if (!path.isAbsolute(req.outputPath)) {
      return { ...base, code: 'EXPORT_BAD_PATH', message: '输出路径必须是绝对路径' };
    }
    let target = path.resolve(req.outputPath);
    const vault = path.resolve(req.vaultPath);
    const relative = path.relative(vault, target);
    if (relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))) {
      return { ...base, code: 'EXPORT_INSIDE_VAULT', message: '输出路径位于工作库内' };
    }
    if (hasSymlinkAncestor(target)) {
      return { ...base, code: 'EXPORT_LINK_NOT_ALLOWED', message: '输出路径祖先含符号链接' };
    }
    if (this.busy) {
      return { ...base, code: 'EXPORT_BUSY', message: '已有导出在进行' };
    }
    if (req.isCancelled?.()) {
      return { ...base, status: 'cancelled', code: 'EXPORT_CANCELLED', message: '用户取消导出' };
    }

    const changed = req.currentRevisionHash !== undefined && req.currentRevisionHash !== req.snapshot.revisionHash;
    if (changed && (req.onRevisionChanged ?? 'reject') === 'reject') {
      return {
        ...base,
        code: 'EXPORT_NOTE_CHANGED_DURING_EXPORT',
        message: `当前 revisionHash=${req.currentRevisionHash} 与冻结的 ${req.snapshot.revisionHash} 不一致，拒绝导出以避免替换输入`,
      };
    }

    if (fs.existsSync(target) && req.overwrite !== true) {
      return { ...base, code: 'EXPORT_TARGET_EXISTS', message: '目标文件已存在，需显式确认覆盖' };
    }

    this.busy = true;
    let tmp: string | undefined;
    try {
      // The production service always has an existing authenticated vault.
      // Standalone render-only callers may supply an uncreated vault path.
      if(fs.existsSync(vault))target=await checkedExportTarget(vault,target);
      else if(fs.existsSync(target)&&fs.lstatSync(target).isSymbolicLink())throw Error('EXPORT_LINK_NOT_ALLOWED');
      const adapted = noteSnapshotToExportDocument(req.snapshot);
      if (adapted.fatal) {
        return { ...base, code: adapted.fatal, message: '正文不是 paperbus_ast_v1，拒绝导出' };
      }
      const document: ExportDocument = adapted.document;
      const bib = formatBibliography(document.citations, req.citationStyle ?? 'gbt7714-2015-numeric');
      document.diagnostics.push(...bib.diagnostics);
      // Both writers consume the same blocks: provenance belongs in the actual file,
      // not only in the runtime receipt or an unused formatter result.
      if (bib.entries.length) {
        document.blocks.push({ kind: 'heading', level: 1, text: '参考文献' });
        for (const entry of bib.entries) document.blocks.push({ kind: 'paragraph', inlines: [{ kind: 'text', text: entry.text }] });
      }
      if (document.sources.length) {
        document.blocks.push({ kind: 'heading', level: 1, text: '来源证据' });
        for (const source of document.sources) {
          const text = source.anchor ? [
            source.label, '证据ID '+source.evidenceId, source.paperTitle, source.fileName,
            '文献版本 '+source.anchor.paper_version_id,
            '文件第 '+(source.anchor.page_index+1)+' 页',
            source.anchor.page_label!==null?'页码标签 '+source.anchor.page_label:'',
            'SHA256='+source.anchor.asset_sha256,
            '坐标系 '+source.anchor.coordinate_space+' · 矩形 '+JSON.stringify(source.anchor.rectangles),
            '摘录：'+source.anchor.quote,
            source.sourceStatus==='available'&&source.verification==='source_checked'?'来源定位已核对':'来源定位未核验',
            source.sourceStatus==='recycled'?'来源已回收；旧锚点保持':source.sourceStatus==='unavailable'?'当前原件暂不可核对；旧锚点保持':'',
            '不代表论文结论已核验',
          ].filter(Boolean).join(' · ') : [source.label,'证据ID '+source.evidenceId,source.pageLabel??(source.pageIndex===undefined?'':'文件第 '+(source.pageIndex+1)+' 页'),source.assetSha256?'SHA256='+source.assetSha256:'',source.sourceStatus==='unavailable'?'来源记录缺失或不可用；仅保留引用ID':'未提供完整来源记录；请核对原始笔记'].filter(Boolean).join(' · ');
          document.blocks.push({ kind: 'paragraph', inlines: [{ kind: 'text', text }] });
        }
      }

      const assets = await this.resolveAssets(document, req.loadAsset);
      if (assets.error) return { ...base, diagnostics: document.diagnostics, code: assets.error.code, message: assets.error.message };

      const rendered =
        req.format === 'docx'
          ? await renderDocx(document, { get: (id) => assets.map.get(id) })
          : await renderPptx(document, { get: (id) => assets.map.get(id) });

      if (req.isCancelled?.()) {
        return { ...base, status: 'cancelled', code: 'EXPORT_CANCELLED', message: '渲染后取消，未写盘', diagnostics: [...document.diagnostics] };
      }

      await fsp.mkdir(path.dirname(target), { recursive: true });
      tmp = `${target}.paperbus-office-${process.pid}-${Date.now()}.tmp`;
      const handle = await fsp.open(tmp, 'wx');
      try {
        await handle.writeFile(rendered.buffer);
        await handle.sync();
      } finally {
        await handle.close();
      }

      const digest = sha256(rendered.buffer);
      await verifyExportFile(tmp,rendered.buffer.length,digest);

      if (req.overwrite === true) {
        // Rename replaces an existing regular file atomically on Windows. A failed
        // replacement must leave the user's previous output intact.
        await fsp.rename(tmp, target);
      } else {
        await publishExportFile(tmp, target);
      }
      await verifyExportFile(target,rendered.buffer.length,digest);

      const diagnostics: ExportDiagnostic[] = [...document.diagnostics];
      if (changed && req.onRevisionChanged === 'continue') {
        diagnostics.push({
          code: 'exported-original-snapshot',
          severity: 'warn',
          detail: `导出的是冻结快照 revisionHash=${req.snapshot.revisionHash}；当前已变为 ${String(req.currentRevisionHash)}`,
        });
      }

      return {
        ...base,
        status: 'saved',
        outputPath: target,
        bytes: rendered.buffer.length,
        sha256: digest,
        formulaCount: rendered.formulaCount,
        bibliographyStyle: bib.style,
        bibliographyProcessor: bib.processor,
        degraded: rendered.degradedFormulas,
        diagnostics,
      };
    } catch (error) {
      const info = classifyExportError(error);
      return { ...base, code: info.code, message: info.message };
    } finally {
      await cleanupExportTemporary(tmp??'');
      this.busy = false;
    }
  }

  private async resolveAssets(
    document: ExportDocument,
    loadAsset: (assetId: string) => Promise<Buffer | undefined>,
  ): Promise<{ map: Map<string, Buffer>; error?: { code: string; message: string } }> {
    const map = new Map<string, Buffer>();
    for (const block of document.blocks) {
      if (block.kind !== 'image') continue;
      const bytes = await loadAsset(block.assetId);
      if (!bytes) return { map, error: { code: 'EXPORT_ASSET_MISSING', message: `无法读取图片资产 ${block.assetId}` } };
      if (block.sha256 && sha256(bytes) !== block.sha256) {
        return { map, error: { code: 'EXPORT_ASSET_SHA_MISMATCH', message: `图片资产 ${block.assetId} 字节 SHA256 与笔记记录不一致` } };
      }
      map.set(block.assetId, bytes);
    }
    return { map };
  }
}

export function classifyExportError(error: unknown): { code: string; message: string } {
  const err = error as NodeJS.ErrnoException;
  const message = err?.message ?? String(error);
  if (message.startsWith('EXPORT_VERIFY_FAILED')) return { code: 'EXPORT_VERIFY_FAILED', message };
  if(['EXPORT_INSIDE_VAULT','EXPORT_LINK_NOT_ALLOWED','INVALID_EXPORT_PATH'].includes(message))return{code:message,message};
  const map: Record<string, string> = {
    EACCES: 'EXPORT_PERMISSION_DENIED',
    EPERM: 'EXPORT_PERMISSION_DENIED',
    ENOSPC: 'EXPORT_DISK_FULL',
    EEXIST: 'EXPORT_TARGET_EXISTS',
    ENOTDIR: 'EXPORT_BAD_PATH',
    ENOENT: 'EXPORT_BAD_PATH',
    EISDIR: 'EXPORT_BAD_PATH',
  };
  return { code: map[err?.code ?? ''] ?? 'EXPORT_UNKNOWN', message };
}

/** 用户可读提示（主进程与渲染层共用；纯函数，无宿主依赖）。 */
export function messageFor(code: string | undefined, fallback?: string): string {
  switch (code) {
    case 'EXPORT_INSIDE_VAULT': return '请导出到资料库以外的位置，原资料保持。';
    case 'EXPORT_LINK_NOT_ALLOWED': return '目标路径包含链接，请选择普通文件夹。';
    case 'EXPORT_BUSY': return '已有导出窗口，请先完成或取消。';
    case 'EXPORT_TARGET_EXISTS': return '目标文件已存在，请选择新文件名；原文件未覆盖。';
    case 'EXPORT_VERIFY_FAILED': return '文档已尝试写入，但最终核验未通过。请核对所选目标文件，再使用新文件名重新导出；原笔记保持。';
    case 'EXPORT_NOTE_CHANGED_DURING_EXPORT': return '导出期间正文、引用来源或题录已变更，已取消写盘；请核对后重新发起导出。';
    case 'EXPORT_ASSET_SHA_MISMATCH': return '图片资产与笔记记录不一致，未导出以防替换来源。';
    case 'EXPORT_ASSET_MISSING': return '图片资产读取失败，未导出；原资料保持。';
    case 'OFFICE_UNSUPPORTED_BODY_FORMAT': return '正文格式不是 paperbus_ast_v1，未导出。';
    default: return fallback ?? '笔记尚未导出，原正文和本地草稿保持，请另存重试。';
  }
}

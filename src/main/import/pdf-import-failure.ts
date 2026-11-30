/** Known import failures only; never expose native paths or exception text. */
export function pdfImportFailureMessage(error:unknown):string|undefined {
  const code=(error as {code?:unknown}|null)?.code;
  if(code==='PDF_CHANGED_DURING_IMPORT')return 'PDF 在导入期间发生变化，未登记这次导入。请等待文件写入结束后重试；原文件未改。';
  if(code==='PDF_TOO_LARGE_OR_NOT_FILE')return '请选择不超过 50 MiB 的普通 PDF 文件；此文件未导入，原文件未改。';
  if(code==='RECOVERY_REVIEW_REQUIRED')return '项目当前处于恢复只读状态，未登记这次导入。请先查看项目健康与恢复；原文件未改。';
  if(code==='CANONICAL_FORMAT_READ_ONLY')return '项目包含当前版本无法识别的资料，已停止这次导入。请使用兼容版本核对；原文件未改。';
  return undefined;
}

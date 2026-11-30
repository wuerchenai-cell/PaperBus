/** Deliberately excludes commands, bodies, URLs, paths, stacks and raw exception messages. */
export type CanvasFailureStage='request'|'lock'|'read'|'decode'|'apply'|'write'|'release'|'transport';
export interface CanvasDiagnostic{incident_id:string;at:string;operation:'load'|'commit';stage:CanvasFailureStage;code:string;io_operation?:string}
const stages=new Set<CanvasFailureStage>(['request','lock','read','decode','apply','write','release','transport']);
const ioOperations=new Set(['open','read','write','fsync','close','rename','unlink','mkdir','lstat','stat']);
const codes=new Set(['EACCES','EPERM','EROFS','ENOSPC','EDQUOT','EBUSY','EIO','EISDIR','ENOTDIR','ENOENT','EMFILE','ENFILE','LINK_NOT_ALLOWED','INVALID_PATH','WRITER_BUSY','CANVAS_REQUEST_INVALID','CANVAS_REQUEST_TOO_LARGE','CANVAS_FILE_INVALID','CANVAS_LEDGER_INVALID','CANVAS_COMMAND_INVALID','CANVAS_ACK_UNCONFIRMED','CANVAS_LOAD_UNCONFIRMED','CANVAS_REAPPLY_CONFLICT','CANVAS_LOCK_FAILED','CANVAS_READ_FAILED','CANVAS_WRITE_FAILED','CANVAS_RELEASE_FAILED','CANVAS_UNKNOWN_ERROR']);
export function safeCanvasDiagnostic(value:unknown):CanvasDiagnostic|null{
 if(!value||typeof value!=='object')return null;const d=value as CanvasDiagnostic;
 if(typeof d.incident_id!=='string'||!/^canvas_[a-f0-9-]{36}$/.test(d.incident_id)||typeof d.at!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(d.at)||!Number.isFinite(Date.parse(d.at))||!['load','commit'].includes(d.operation)||!stages.has(d.stage)||!codes.has(d.code))return null;
 return{incident_id:d.incident_id,at:d.at,operation:d.operation,stage:d.stage,code:d.code,...(typeof d.io_operation==='string'&&ioOperations.has(d.io_operation)?{io_operation:d.io_operation}:{})};
}
export function canvasFailure(operation:CanvasDiagnostic['operation'],stage:CanvasFailureStage,error:unknown):{code:string;message:string;diagnostic:CanvasDiagnostic}{
 const raw=error&&typeof error==='object'?(error as {code?:unknown}).code:undefined;
 const code=typeof raw==='string'&&codes.has(raw)?raw:stage==='request'?'CANVAS_REQUEST_INVALID':stage==='decode'?'CANVAS_FILE_INVALID':stage==='apply'?'CANVAS_COMMAND_INVALID':stage==='lock'?'CANVAS_LOCK_FAILED':stage==='read'?'CANVAS_READ_FAILED':stage==='write'?'CANVAS_WRITE_FAILED':stage==='release'?'CANVAS_RELEASE_FAILED':operation==='load'?'CANVAS_LOAD_UNCONFIRMED':'CANVAS_ACK_UNCONFIRMED';
 const detail=code==='WRITER_BUSY'?'另一项保存仍占用工作区，请等待该项完成后重试。':code==='ENOSPC'||code==='EDQUOT'?'保存位置的可用空间不足，请释放空间后重试。':['EACCES','EPERM','EROFS'].includes(code)?'保存位置当前不可写，请检查访问权限或只读设置后重试。':['EISDIR','ENOTDIR','INVALID_PATH','LINK_NOT_ALLOWED'].includes(code)?'布局文件路径不可用，请检查文件位置后重试。':code==='CANVAS_FILE_INVALID'||code==='CANVAS_LEDGER_INVALID'?'布局文件格式无法识别，请保留文件并查看诊断信息。':code==='CANVAS_REQUEST_INVALID'||code==='CANVAS_COMMAND_INVALID'||code==='CANVAS_REQUEST_TOO_LARGE'?'这项布局操作无法保存，请保留窗口并查看诊断信息。':stage==='transport'?'尚未收到保存确认，可以保留窗口后重试。':'布局保存遇到问题，请保留窗口后重试；若再次出现，请复制诊断信息。';
 const syscall=error&&typeof error==='object'?(error as {syscall?:unknown}).syscall:undefined;
 return{code,message:detail+' 原文件和未确认修改均保留。',diagnostic:{incident_id:'canvas_'+crypto.randomUUID(),at:new Date().toISOString(),operation,stage,code,...(typeof syscall==='string'&&ioOperations.has(syscall)?{io_operation:syscall}:{})}};
}
export function canvasDiagnosticText(state:{code?:string;diagnostic?:CanvasDiagnostic;pending:number;document?:{revision:number}|null}):string{
 const d=safeCanvasDiagnostic(state.diagnostic),code=d?.code??(state.code&&/^[A-Z][A-Z0-9_]{0,63}$/.test(state.code)?state.code:'UNKNOWN');
 return['PaperBus 布局保存诊断',`code=${code}`,...(d?[`incident=${d.incident_id}`,`time=${d.at}`,`operation=${d.operation}`,`stage=${d.stage}`,...(d.io_operation?[`io_operation=${d.io_operation}`]:[])]:[]),`pending=${state.pending}`,`layout_revision=${state.document?.revision??'unavailable'}`].join('\n');
}

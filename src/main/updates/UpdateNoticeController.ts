import type {ReleaseCheckResult, UpdateUnavailableReason} from './GitHubReleaseCheck';

type Notice = {
  message: string;
  detail: string;
  buttons: [string] | [string,string];
};
type Host<Window> = {
  lookup(): Promise<ReleaseCheckResult>;
  isActive(window: Window): boolean;
  show(window: Window, notice: Notice): Promise<number>;
  open(page: string): Promise<void>;
};
type CheckKind = 'startup' | 'manual';
type Pending<Window> = {window: Window; manual: boolean; done?: Promise<void>};

const failure:Record<UpdateUnavailableReason,string> = {
  network:'无法连接 GitHub，请检查网络后重试。',
  timeout:'连接 GitHub 超时，请稍后重试。',
  'rate-limited':'GitHub 暂时限制检查频率，请稍后重试。',
  'http-error':'GitHub 暂未返回可用的版本信息，请稍后重试。',
  'invalid-release':'无法读取此版本的正式发布信息。',
  'missing-download':'GitHub 上有更高版本，适用于本机的 Windows 下载包还未上传。',
};
function statusMessage(result:Exclude<ReleaseCheckResult,{status:'available'}>):string{
  if (result.status === 'disabled') return '此构建尚未配置可用的正式 GitHub 更新源。';
  if (result.status === 'current') return '当前已是最新可用版本。';
  if (result.status === 'no-release') return '当前未找到公开的正式发行版。';
  return failure[result.reason];
}

/** Shares a startup and manual lookup while keeping dialogs owned by the live window. */
export class UpdateNoticeController<Window> {
  private started = false;
  private pending:Pending<Window> | null = null;

  constructor(private readonly host: Host<Window>) {}

  check(kind:CheckKind, window:Window):Promise<void>{
    if (!this.host.isActive(window) || kind==='startup' && this.started) return Promise.resolve();
    if (kind==='startup') this.started=true;
    if (this.pending?.window===window) {
      this.pending.manual ||= kind==='manual';
      return this.pending.done!;
    }
    const entry:Pending<Window> = {window,manual:kind==='manual'};
    this.pending=entry;
    entry.done=Promise.resolve().then(() => this.run(entry)).catch(() => undefined).finally(() => {
      if (this.pending===entry) this.pending=null;
    });
    return entry.done;
  }

  private async run(entry:Pending<Window>):Promise<void>{
    const active=()=>this.pending===entry&&this.host.isActive(entry.window);
    let result:ReleaseCheckResult;
    try { result=await this.host.lookup(); }
    catch {
      if(entry.manual&&active())await this.host.show(entry.window,{message:'暂时无法检查更新，请稍后重试。',detail:'',buttons:['确定']});
      return;
    }
    if (!active()) return;
    const current='当前版本 '+result.currentVersion;
    if (result.status!=='available') {
      if(entry.manual)await this.host.show(entry.window,{message:statusMessage(result),detail:current,buttons:['确定']});
      return;
    }
    const choice=await this.host.show(entry.window,{
      message:'PaperBus 有新版本 '+result.latestVersion,
      detail:current+'\nWindows 下载包 '+result.assetName+'\n更新前请备份项目。将新版解压到新目录后，可从「文件 → 打开研究项目」继续使用原项目。',
      buttons:['稍后','去 GitHub 下载'],
    });
    if(choice!==1||!active())return;
    try { await this.host.open(result.releasePage); }
    catch {
      if(active())await this.host.show(entry.window,{
        message:'无法打开 GitHub 发布页',
        detail:result.releasePage,
        buttons:['确定'],
      });
    }
  }
}

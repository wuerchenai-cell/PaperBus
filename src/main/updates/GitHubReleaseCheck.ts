type Version = {parts: [number, number, number]; prerelease: boolean; text: string};
type ReleaseArchitecture = 'x64' | 'arm64';
export type UpdateUnavailableReason = 'network' | 'timeout' | 'rate-limited' | 'http-error' | 'invalid-release' | 'missing-download';
export type ReleaseCheckResult =
  | {status:'disabled'; currentVersion:string}
  | {status:'current'; currentVersion:string}
  | {status:'no-release'; currentVersion:string}
  | {status:'unavailable'; currentVersion:string; reason:UpdateUnavailableReason}
  | {status:'available'; currentVersion:string; latestVersion:string; releasePage:string; assetName:string};

type ReleaseCheckOptions = {
  repository: unknown;
  currentVersion: string;
  architecture: string;
  request?: typeof fetch;
  timeoutMs?: number;
};

const maxResponseBytes = 512 * 1024;

export function releaseRepository(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)\/([A-Za-z0-9_.-]{1,100})$/.exec(value);
  if (!match || match[2] === '.' || match[2] === '..' || /\.git$/i.test(match[2])) return null;
  return value;
}

function parseVersion(value: unknown): Version | null {
  if (typeof value !== 'string' || value.length > 100) return null;
  const match = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(value);
  if (!match) return null;
  return {parts:[Number(match[1]), Number(match[2]), Number(match[3])], prerelease:Boolean(match[4]), text:match.slice(1,4).join('.')};
}

function newerStable(current: Version, latest: Version): boolean {
  for (let index = 0; index < latest.parts.length; index++) {
    const order = latest.parts[index] - current.parts[index];
    if (order) return order > 0;
  }
  return current.prerelease;
}

async function readRelease(response: Response): Promise<Record<string, unknown> | null> {
  if (!response.body || Number(response.headers.get('content-length')) > maxResponseBytes) {
    void response.body?.cancel().catch(() => undefined);
    return null;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', {fatal:true});
  let received = 0;
  let text = '';
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      received += part.value.byteLength;
      if (received > maxResponseBytes) return null;
      text += decoder.decode(part.value, {stream:true});
    }
    const document:unknown = JSON.parse(text + decoder.decode());
    return document !== null && typeof document === 'object' && !Array.isArray(document) ? document as Record<string, unknown> : null;
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError && received > 0) return null;
    throw error;
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function uploadedWindowsAsset(assets: unknown, name: string): boolean {
  return Array.isArray(assets) && assets.some(asset => asset && typeof asset === 'object' &&
    asset.name === name && asset.state === 'uploaded' &&
    Number.isSafeInteger(asset.size) && asset.size > 0);
}

export async function checkGitHubRelease({repository, currentVersion, architecture, request=fetch, timeoutMs=5000}:ReleaseCheckOptions):Promise<ReleaseCheckResult>{
  const base = {currentVersion};
  const configured = releaseRepository(repository);
  const current = parseVersion(currentVersion);
  if (!configured || !current || (architecture !== 'x64' && architecture !== 'arm64')) return {...base, status:'disabled'};
  const arch:ReleaseArchitecture = architecture;
  const unavailable = (reason:UpdateUnavailableReason):ReleaseCheckResult => ({...base,status:'unavailable',reason});
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const response = await request('https://api.github.com/repos/' + configured + '/releases/latest', {
      method:'GET',
      credentials:'omit',
      redirect:'error',
      cache:'no-store',
      headers:{
        Accept:'application/vnd.github+json',
        'User-Agent':'PaperBus',
        'X-GitHub-Api-Version':'2026-03-10',
      },
      signal,
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      if (response.status === 404) return {...base,status:'no-release'};
      if (response.status === 429 || response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0') return unavailable('rate-limited');
      return unavailable('http-error');
    }
    const release = await readRelease(response);
    if (signal.aborted) return unavailable('timeout');
    if (!release || release.draft !== false || release.prerelease !== false || typeof release.tag_name !== 'string' || !release.tag_name.startsWith('v')) {
      return unavailable('invalid-release');
    }
    const latest = parseVersion(release.tag_name.slice(1));
    if (!latest || latest.prerelease || release.tag_name !== 'v' + latest.text) return unavailable('invalid-release');
    if (!newerStable(current, latest)) return {...base,status:'current'};
    const assetName = 'PaperBus-' + latest.text + '-windows-' + arch + '.zip';
    if (!uploadedWindowsAsset(release.assets, assetName)) return unavailable('missing-download');

    return {...base,status:'available',latestVersion:latest.text,assetName,releasePage:'https://github.com/' + configured + '/releases/tag/v' + latest.text};
  } catch {
    return unavailable(signal.aborted?'timeout':'network');
  }
}

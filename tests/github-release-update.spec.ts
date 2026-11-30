import {expect,it,vi} from 'vitest';
import {checkGitHubRelease, releaseRepository, type ReleaseCheckResult} from '../src/main/updates/GitHubReleaseCheck';
import {UpdateNoticeController} from '../src/main/updates/UpdateNoticeController';

const repo = 'paperbus-fixture/PaperBus';
const currentVersion = '0.9.0';
const options = {repository:repo, architecture:'x64', currentVersion};
const release = (version='0.10.0', additional:Record<string,unknown>={}) => ({
  tag_name:'v'+version, draft:false, prerelease:false,
  html_url:'https://outside.invalid/surprise',
  assets:[{name:'PaperBus-'+version+'-windows-x64.zip',state:'uploaded',size:1024,browser_download_url:'https://outside.invalid/file'}],
  ...additional,
});
const withRelease = (body:unknown) => vi.fn<typeof fetch>().mockImplementation(async () =>
  Response.json(body));
const offered:Extract<ReleaseCheckResult,{status:'available'}> = {
  status:'available', currentVersion, latestVersion:'0.10.0',
  assetName:'PaperBus-0.10.0-windows-x64.zip', releasePage:'https://github.com/'+repo+'/releases/tag/v0.10.0',
};

it('requests only anonymous release metadata and constructs the official browser destination locally',async()=>{
 const request=withRelease(release());
 expect(await checkGitHubRelease({...options,request})).toEqual(offered);
 const [url,config]=request.mock.calls[0];
 expect(url).toBe('https://api.github.com/repos/'+repo+'/releases/latest');
 expect(config).toMatchObject({method:'GET',credentials:'omit',redirect:'error',cache:'no-store'});
 expect(new Headers(config?.headers).has('authorization')).toBe(false);
});

it.each(['0.10.0','0.11.0','0.10.0+local'])('does not offer an equal or earlier stable release to %s',async local=>{
 expect(await checkGitHubRelease({...options,currentVersion:local,request:withRelease(release())})).toMatchObject({status:'current'});
});
it('offers a stable release over a candidate of the same numeric version',async()=>{
 expect(await checkGitHubRelease({...options,currentVersion:'0.10.0-candidate.20261119.151',request:withRelease(release())})).toMatchObject({status:'available',latestVersion:'0.10.0'});
});
it.each(['https://github.com/a/b','a/..','a/b.git','a/b?next','a/b/c','-a/b',null])('refuses an invalid source %s without contacting the network',async repository=>{
 const request=vi.fn<typeof fetch>();
 expect(releaseRepository(repository)).toBeNull();
 expect(await checkGitHubRelease({...options,repository,request})).toMatchObject({status:'disabled'});
 expect(request).not.toHaveBeenCalled();
});
it.each([
 [404,{}, {status:'no-release'}],
 [429,{}, {status:'unavailable',reason:'rate-limited'}],
 [403,{'x-ratelimit-remaining':'0'}, {status:'unavailable',reason:'rate-limited'}],
 [403,{}, {status:'unavailable',reason:'http-error'}],
 [503,{}, {status:'unavailable',reason:'http-error'}],
] as const)('keeps HTTP %s distinct from current version',async(status,headers,result)=>{
 const request=vi.fn<typeof fetch>().mockResolvedValue(new Response(null,{status,headers}));
 expect(await checkGitHubRelease({...options,request})).toMatchObject(result);
});
it.each([
 release('0.10.0',{draft:true}),
 release('0.10.0',{prerelease:true}),
 release('0.10.0-beta'),
 release('0.10.0',{tag_name:'v0.10.0/next'}),
 ['unexpected'],
])('does not turn malformed or prerelease metadata into a download',async payload=>{
 expect(await checkGitHubRelease({...options,request:withRelease(payload)})).toMatchObject({status:'unavailable',reason:'invalid-release'});
});
it('requires an uploaded archive for this Windows architecture',async()=>{
 expect(await checkGitHubRelease({...options,architecture:'arm64',request:withRelease(release())})).toMatchObject({status:'unavailable',reason:'missing-download'});
 expect(await checkGitHubRelease({...options,request:withRelease(release('0.10.0',{assets:[{name:offered.assetName,state:'open',size:1}]}))})).toMatchObject({status:'unavailable',reason:'missing-download'});
});
it('caps both declared and streaming response sizes',async()=>{
 for(const headers of [{}, {'content-length':'600000'}]){
  const request=vi.fn<typeof fetch>().mockResolvedValue(new Response('A'.repeat(600000),{headers}));
  expect(await checkGitHubRelease({...options,request})).toMatchObject({status:'unavailable',reason:'invalid-release'});
 }
});
it('distinguishes malformed JSON, offline transport and timeout',async()=>{
 const invalid=vi.fn<typeof fetch>().mockResolvedValue(new Response('{'));
 expect(await checkGitHubRelease({...options,request:invalid})).toMatchObject({status:'unavailable',reason:'invalid-release'});
 const offline=vi.fn<typeof fetch>().mockRejectedValue(Error('offline'));
 expect(await checkGitHubRelease({...options,request:offline})).toMatchObject({status:'unavailable',reason:'network'});
 const hanging=vi.fn<typeof fetch>().mockImplementation((_url,init)=>new Promise((_resolve,reject)=>{
  init?.signal?.addEventListener('abort',()=>reject(init.signal?.reason),{once:true});
 }));
 const keepAlive=setTimeout(()=>{},100);
 try{expect(await checkGitHubRelease({...options,request:hanging,timeoutMs:15})).toMatchObject({status:'unavailable',reason:'timeout'});}
 finally{clearTimeout(keepAlive);}
});

function host(result:ReleaseCheckResult){
 return {
  lookup:vi.fn<()=>Promise<ReleaseCheckResult>>().mockResolvedValue(result),
  isActive:vi.fn<(id:string)=>boolean>().mockReturnValue(true),
  show:vi.fn<(_:string,notice:{message:string;detail:string;buttons:string[]})=>Promise<number>>().mockResolvedValue(0),
  open:vi.fn<(_:string)=>Promise<void>>().mockResolvedValue(),
 };
}
it('checks once after startup and opens the public release only after the user selects Download',async()=>{
 const port=host(offered),check=new UpdateNoticeController(port);
 await check.check('startup','window');
 await check.check('startup','window');
 expect(port.lookup).toHaveBeenCalledOnce();
 expect(port.show).toHaveBeenCalledWith('window',expect.objectContaining({buttons:['稍后','去 GitHub 下载'],detail:expect.stringContaining('打开研究项目')}));
 expect(port.open).not.toHaveBeenCalled();
 port.show.mockResolvedValue(1);
 await check.check('manual','window');
 expect(port.open).toHaveBeenCalledExactlyOnceWith(offered.releasePage);
});
it('does not interrupt the reader on offline startup, and explains a manual check',async()=>{
 const port=host({status:'unavailable',reason:'network',currentVersion});
 const check=new UpdateNoticeController(port);
 await check.check('startup','window');
 expect(port.show).not.toHaveBeenCalled();
 await check.check('manual','window');
 expect(port.show).toHaveBeenCalledWith('window',expect.objectContaining({message:expect.stringContaining('无法连接')}));
});
it('merges a manual click into the in-flight startup request',async()=>{
 const port=host({status:'current',currentVersion});
 let finish!:(result:ReleaseCheckResult)=>void;
 port.lookup.mockImplementation(()=>new Promise(resolve=>finish=resolve));
 const check=new UpdateNoticeController(port);
 const automatic=check.check('startup','window'),manual=check.check('manual','window');
 expect(manual).toBe(automatic);
 await Promise.resolve();finish({status:'current',currentVersion});
 await manual;
 expect(port.lookup).toHaveBeenCalledOnce();
 expect(port.show).toHaveBeenCalledExactlyOnceWith('window',expect.objectContaining({message:'当前已是最新可用版本。'}));
});
it('rejects a dialog from a retired window and preserves an active manual retry',async()=>{
 const port=host(offered);
 let finish!:(result:ReleaseCheckResult)=>void;
 port.lookup.mockImplementationOnce(()=>new Promise(resolve=>finish=resolve));
 const check=new UpdateNoticeController(port);
 const earlier=check.check('startup','old');
 await Promise.resolve();
 await check.check('manual','new');
 finish(offered);await earlier;
 expect(port.show.mock.calls.map(([window])=>window)).toEqual(['new']);
});
it('presents the safe fallback URL when opening the browser fails after clicking',async()=>{
 const port=host(offered);port.show.mockResolvedValueOnce(1);
 port.open.mockRejectedValueOnce(Error('system browser unavailable'));
 await new UpdateNoticeController(port).check('manual','window');
 expect(port.show).toHaveBeenLastCalledWith('window',{message:'无法打开 GitHub 发布页',detail:offered.releasePage,buttons:['确定']});
});

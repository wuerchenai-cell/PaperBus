import{z}from'zod';
import{safeWebUrl}from'./web-tool-api';
export const BrowserBookmarkSchema=z.object({id:z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),title:z.string().trim().min(1).max(120),url:z.string().max(8192).refine(v=>{try{return safeWebUrl(v)!=='about:blank';}catch{return false;}},'请填写HTTP/HTTPS网址'),group:z.string().trim().min(1).max(40)}).strict();
export const BrowserBookmarksSchema=z.array(BrowserBookmarkSchema).max(64).refine(rows=>new Set(rows.map(r=>r.id)).size===rows.length,'书签标识重复');
export type BrowserBookmark=z.infer<typeof BrowserBookmarkSchema>;
export const defaultBrowserBookmarks:BrowserBookmark[]=[
 {id:'baidu',title:'百度',url:'https://www.baidu.com/',group:'搜索'},
 {id:'bing',title:'必应',url:'https://www.bing.com/',group:'搜索'},
 {id:'scholar',title:'Google Scholar',url:'https://scholar.google.com/',group:'学术'},
 {id:'arxiv',title:'arXiv',url:'https://arxiv.org/',group:'学术'},
 {id:'chatgpt',title:'ChatGPT',url:'https://chatgpt.com/',group:'网页版AI'},
 {id:'deepseek',title:'DeepSeek',url:'https://chat.deepseek.com/',group:'网页版AI'},
 {id:'gemini',title:'Gemini',url:'https://gemini.google.com/',group:'网页版AI'},
 {id:'doubao',title:'豆包',url:'https://www.doubao.com/chat/',group:'网页版AI'},
 {id:'kimi',title:'Kimi',url:'https://www.kimi.com/',group:'网页版AI'},
 {id:'qianwen',title:'千问',url:'https://www.qianwen.com/',group:'网页版AI'},
];
export const browserAddress=(url:string)=>url==='about:blank'?'':url;
/** Offer current defaults on legacy projects without writing over saved favorites. */
export function suggestedBrowserBookmarks(saved:readonly BrowserBookmark[]):BrowserBookmark[]{
 const urls=new Set(saved.map(item=>item.url.replace(/\/$/,'')));
 return defaultBrowserBookmarks.filter(item=>!urls.has(item.url.replace(/\/$/,'')));
}

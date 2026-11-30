import{safeWebUrl}from'./web-tool-api';
export function resolveBrowserInput(text:string,provider:'baidu'|'bing'='baidu'):{kind:'url'|'search';url:string}{
 if(typeof text!=='string'||text.length>8192||/[\u0000-\u001f\u007f\\]/.test(text)||!['baidu','bing'].includes(provider))throw Error('输入包含不支持的字符或搜索方式');
 const raw=text.trim();if(!raw)throw Error('请输入网址或搜索词');
 if(/^(?:localhost(?::\d+)?|(?:[a-z0-9\u0080-\uffff](?:[a-z0-9\u0080-\uffff.-]*[a-z0-9\u0080-\uffff])?\.[a-z\u0080-\uffff]{2,}|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?)(?:[/?#][^\s]*)?$/i.test(raw))return{kind:'url',url:safeWebUrl('https://'+raw)};
 if(/^[a-z][a-z0-9+.-]*:/i.test(raw)){if(!/^https?:\/\//i.test(raw))throw Error('仅支持HTTP或HTTPS网址');return{kind:'url',url:safeWebUrl(raw)};}
 if(raw.includes('@')||raw.startsWith('//'))throw Error('不支持内嵌凭据或含糊地址，请输入完整HTTP/HTTPS网址');
 return{kind:'search',url:provider==='bing'?'https://www.bing.com/search?'+new URLSearchParams({q:raw}).toString():'https://www.baidu.com/s?'+new URLSearchParams({wd:raw}).toString()};
}

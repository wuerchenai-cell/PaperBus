import{memo,useMemo,type ReactNode}from'react';import katex from'katex';
/** Presentation only: preserve the submitted AST and the original TeX on failure. */
export const ReadingFormula=memo(function ReadingFormula({source,display=false}:{source:string;display?:boolean}){
 const html=useMemo(()=>{try{if(source.length>8000)return null;return katex.renderToString(source,{throwOnError:true,trust:false,strict:'ignore',maxExpand:500,maxSize:20,displayMode:display});}catch{return null;}},[source,display]);
 return html===null?<code title="此公式暂不能排版，保留源文">{source}</code>:<span className="pb-reading-math" dangerouslySetInnerHTML={{__html:html}}/>;
});
export const ReadingText=memo(function ReadingText({value,code=false}:{value:string;code?:boolean}){
 if(code)return<>{value}</>;const parts:ReactNode[]=[],pattern=/(?<!\\)\$\$([\s\S]+?)\$\$|(?<!\\)\$([^$\n]+?)\$/g;let cursor=0;
 for(const match of value.matchAll(pattern)){
  const source=match[1]??match[2],display=match[1]!==undefined;
  // Currency and prose dollar signs remain ordinary text. The Agent guide asks
  // for explicit TeX delimiters or a math fence, never expression evaluation.
  if(!display&&!/[\\^_={}+*/]/.test(source)&&!/^\s*[A-Za-z]\w*\s*$/.test(source))continue;
  const index=match.index!;parts.push(value.slice(cursor,index),<ReadingFormula key={index} source={source} display={display}/>);cursor=index+match[0].length;
 }
 parts.push(value.slice(cursor));return<>{parts}</>;
});

type QuicklookTextItem = {str:string;hasEOL?:boolean}|{type:string};
export interface QuicklookDocument {
  numPages:number;
  getPage:(number:number)=>Promise<{getTextContent:()=>Promise<{items:readonly QuicklookTextItem[]}>}>;
}
export interface QuicklookBlock {kind:'first_page'|'abstract'|'conclusion';pageIndex:number;text:string;truncated:boolean}
export interface QuicklookCue {kind:'figure'|'table'|'references';pageIndex:number;label:string;text:string;truncated:boolean}
export interface PdfQuicklook {
  totalPages:number;sampledPages:number[];emptyPages:number[];failedPages:number[];blocks:QuicklookBlock[];cues:QuicklookCue[];
}
const PAGE_TEXT_LIMIT=12000,EXCERPT_LIMIT=1800;
// PDF small caps can split a heading into "C ONCLUSION". Match those
// separators without rewriting the original extracted text or page offsets.
const spacedWord=(word:string)=>word.split('').join('[ \\t]*');
const numberedHeading='^[ \\t]*(?:(?:\\d+(?:\\.\\d+)*\\.?|[IVX]+[.．]?)[ \\t]+)?';
const headings={
  abstract:/^[ \t]*(?:\d+[. \t]+)?(?:abstract|摘[ \t]*要)(?:[ \t]*[:：—–-][ \t]*|[ \t]*(?=\r?$))/im,
  conclusion:new RegExp(numberedHeading+'(?:'+spacedWord('conclusion')+'[ \\t]*s?|concluding remarks|summary and conclusions|结[ \\t]*论|总结)[ \\t]*[:：]?[ \\t]*\\r?$','im'),
};
const nextHeading=new RegExp(numberedHeading+'(?:'+[spacedWord('introduction'),spacedWord('keywords'),spacedWord('index terms'),spacedWord('references'),'acknowledg(?:e)?ments?','引[ \\t]*言','关键词','参考文献','致谢'].join('|')+')(?=[ \\t]|[:：.—–-]|\\r?$)','im');
const referencesHeading=new RegExp(numberedHeading+'(?:'+spacedWord('references')+'|'+spacedWord('bibliography')+'|参考文献)[ \\t]*[:：]?[ \\t]*\\r?$','im');
const captionHeading=/^[ \t]*(?:(?:fig(?:ure)?\.?[ \t]+|图[ \t]*)([1-9]\d{0,2})|(?:table[ \t]+|表[ \t]*)([1-9]\d{0,2}|[IVXLCDM]{1,6}))(?:(?:[ \t]*[.:：)）—–-][ \t]*)|[ \t]*$)/i;

function collectCues(text:string,pageIndex:number,current:QuicklookCue[],bounds={figure:3,table:2,total:Number.POSITIVE_INFINITY}):void {
  const lines=text.split(/\r?\n/);
  for(let index=0;index<lines.length;index++){
    if(current.length>=bounds.total)return;
    const heading=captionHeading.exec(lines[index]);if(!heading)continue;
    const kind=heading[1]?'figure':'table',limit=bounds[kind],label=(kind==='figure'?'图 ':'表 ')+(heading[1]??heading[2]);
    if(current.filter(cue=>cue.kind===kind).length>=limit||current.some(cue=>cue.kind===kind&&cue.label===label))continue;
    const parts=[lines[index]],inline=lines[index].slice(heading[0].length).trim();let more=false;
    for(let next=index+1;next<lines.length;next++){
      const line=lines[next];if(!line.trim()||captionHeading.test(line)||nextHeading.test(line)||headings.conclusion.test(line))break;
      if(parts.length>=3){more=true;break;}parts.push(line);
    }
    if(!inline&&parts.length===1)continue;
    let content=parts.join('\n').trim();
    // A cue is deliberately short. Stop after a complete caption sentence
    // before text-layer order can append body columns or nearby axis labels.
    const sentence=/[A-Za-z\u4e00-\u9fff）)][.!?。！？](?=[ \t\r\n]|$)/.exec(content.slice(heading[0].length));
    if(sentence){const end=heading[0].length+sentence.index+sentence[0].length;if(content.length>end){content=content.slice(0,end);more=true;}}
    current.push({kind,pageIndex,label,text:content.slice(0,900)+(content.length>900?'…':''),truncated:more||content.length>900});
  }
}

function checkCancelled(signal?:AbortSignal) {
  if(signal?.aborted)throw new DOMException('快览已关闭','AbortError');
}
function quicklookPageContent(document:QuicklookDocument,pageIndex:number,signal?:AbortSignal){
 checkCancelled(signal);
 return new Promise<{items:readonly QuicklookTextItem[]}>((resolve,reject)=>{
  let finished=false;
  const finish=()=>{finished=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);};
  const cancel=()=>{finish();reject(new DOMException('快览已关闭','AbortError'));};
  const timer=setTimeout(()=>{finish();reject(Error('QUICKLOOK_PAGE_TIMEOUT'));},6000);
  signal?.addEventListener('abort',cancel,{once:true});
  void Promise.resolve().then(async()=>{
   checkCancelled(signal);
   const page=await document.getPage(pageIndex+1);
   checkCancelled(signal);
   if(finished)throw Error('QUICKLOOK_PAGE_TIMEOUT');
   return page.getTextContent();
  }).then(value=>{finish();resolve(value);},error=>{finish();reject(error);});
 });
}
function excerpt(kind:QuicklookBlock['kind'],pageIndex:number,text:string):QuicklookBlock {
  const content=text.trim();
  return {kind,pageIndex,text:content.slice(0,EXCERPT_LIMIT)+(content.length>EXCERPT_LIMIT?'…':''),truncated:content.length>EXCERPT_LIMIT};
}
function section(text:string,kind:'abstract'|'conclusion'):string|null {
  const heading=headings[kind].exec(text);
  if(!heading)return null;
  const after=text.slice(heading.index+heading[0].length);
  const end=nextHeading.exec(after);
  const result=text.slice(heading.index,heading.index+heading[0].length+(end?.index??after.length)).trim();
  return result.length>heading[0].trim().length?result:null;
}

/** A bounded projection of original text. It never supplies a generated summary. */
export async function collectPdfQuicklook(document:QuicklookDocument,options:{signal?:AbortSignal;onProgress?:(completed:number,total:number)=>void}={}):Promise<PdfQuicklook> {
  const count=document.numPages;
  if(!Number.isSafeInteger(count)||count<1)throw Error('文献页数无法核对');
  const pages=[...new Set([...Array.from({length:Math.min(4,count)},(_,i)=>i),
    ...Array.from({length:Math.min(6,count)},(_,i)=>count-Math.min(6,count)+i)])];
  const result:PdfQuicklook={totalPages:count,sampledPages:[],emptyPages:[],failedPages:[],blocks:[],cues:[]};
  let referenceSectionStarted=false;
  for(const pageIndex of pages){
    checkCancelled(options.signal);
    try {
      const content=await quicklookPageContent(document,pageIndex,options.signal);
      checkCancelled(options.signal);
      let text='';
      for(const item of content.items){
        if(!('str'in item)||typeof item.str!=='string')continue;
        const remaining=PAGE_TEXT_LIMIT-text.length;
        if(remaining<=0)break;
        text+=(item.str+(item.hasEOL?'\n':' ')).slice(0,remaining);
      }
      if(!text.trim())result.emptyPages.push(pageIndex);
      else{
        if(pageIndex===0)result.blocks.push(excerpt('first_page',pageIndex,text));
        const reference=referencesHeading.exec(text),body=referenceSectionStarted?'':text.slice(0,reference?.index??text.length);
        for(const kind of ['abstract','conclusion']as const){
          if(result.blocks.some(block=>block.kind===kind))continue;
          const found=section(body,kind);
          if(found)result.blocks.push(excerpt(kind,pageIndex,found));
        }
        collectCues(body,pageIndex,result.cues);
        if(reference&&!referenceSectionStarted){
          const content=text.slice(reference.index).trim();
          result.cues.push({kind:'references',pageIndex,label:'参考文献',text:content.slice(0,900)+(content.length>900?'…':''),truncated:content.length>900});
          referenceSectionStarted=true;
        }
      }
    }catch(error){
      checkCancelled(options.signal);
      result.failedPages.push(pageIndex);
    }
    result.sampledPages.push(pageIndex);
    options.onProgress?.(result.sampledPages.length,pages.length);
    checkCancelled(options.signal);
  }
  return result;
}

export interface PdfPageCaptionsResult {pageIndex:number;cues:QuicklookCue[];noText:boolean;limited:boolean}
/** Explicitly requested text from exactly one already-open PDF page. The
 * result is a list of candidates, never a geometric figure/caption match. */
export async function readPdfPageCaptions(document:QuicklookDocument,pageIndex:number,options:{signal?:AbortSignal}={}):Promise<PdfPageCaptionsResult>{
 checkCancelled(options.signal);
 if(!Number.isSafeInteger(document.numPages)||!Number.isSafeInteger(pageIndex)||pageIndex<0||pageIndex>=document.numPages)throw Error('图注页码无法核对');
 const page=await document.getPage(pageIndex+1);checkCancelled(options.signal);
 const content=await page.getTextContent();checkCancelled(options.signal);
 let text='',limited=false,seen=0;
 for(const item of content.items){
  checkCancelled(options.signal);
  if(++seen>12000){limited=true;break;}
  if(!('str'in item)||typeof item.str!=='string')continue;
  const value=item.str+(item.hasEOL?'\n':' '),remaining=PAGE_TEXT_LIMIT-text.length;
  if(value.length>remaining)limited=true;text+=value.slice(0,remaining);
  if(text.length>=PAGE_TEXT_LIMIT){limited=true;break;}
 }
 const reference=referencesHeading.exec(text),cues:QuicklookCue[]=[];
 collectCues(text.slice(0,reference?.index??text.length),pageIndex,cues,{figure:10,table:10,total:10});
 checkCancelled(options.signal);
 return{pageIndex,cues,noText:!text.trim(),limited};
}

type NormalizedText={text:string;starts:ArrayLike<number>;ends:ArrayLike<number>};
/** Fast path when NFC is already stable: transformations preserve code-unit positions. */
function normalizeStableWithOffsets(value:string):NormalizedText{
 const parts:string[]=[],starts=new Int32Array(value.length),ends=new Int32Array(value.length);
 let out=0,pendingStart=-1,pendingEnd=-1;
 for(let i=0;i<value.length;i++){
  const code=value.charCodeAt(i);
  const whitespace=code===0x20||(code>=9&&code<=13)||code===0xa0||code===0x1680||
   (code>=0x2000&&code<=0x200a)||code===0x2028||code===0x2029||code===0x202f||code===0x205f||code===0x3000||code===0xfeff;
  if(whitespace){if(pendingStart<0)pendingStart=i;pendingEnd=i+1;continue;}
  if(pendingStart>=0&&out){parts.push(' ');starts[out]=pendingStart;ends[out++]=pendingEnd;}
  pendingStart=-1;pendingEnd=-1;
  const mapped=code>=0xff01&&code<=0xff5e?code-0xfee0:code;
  parts.push(String.fromCharCode(mapped));starts[out]=i;ends[out++]=i+1;
 }
 return{text:parts.join(''),starts:starts.subarray(0,out),ends:ends.subarray(0,out)};
}
/** Same text normalization as local search; offsets always point to original UTF-16. */
function normalizeWithOffsets(value:string):NormalizedText{
 const pieces:string[]=[],starts:number[]=[],ends:number[]=[];
 let pendingStart=-1,pendingEnd=-1,length=0;
 const Segmenter=(Intl as unknown as {Segmenter:new(locale:string|undefined,options:{granularity:'grapheme'})=>{segment:(text:string)=>Iterable<{segment:string;index:number}>}}).Segmenter;
 for(const part of new Segmenter(undefined,{granularity:'grapheme'}).segment(value)){
  const nfc=part.segment.normalize('NFC');let local=0;
  for(const char of nfc){
   const sameLength=nfc===part.segment;
   const from=sameLength?part.index+local:part.index,to=sameLength?from+char.length:part.index+part.segment.length;local+=char.length;
   let code=char.codePointAt(0)!,converted=char;
   if(code>=0xff01&&code<=0xff5e)converted=String.fromCodePoint(code-0xfee0);
   else if(code===0x3000)converted=' ';
   if(/\s/u.test(converted)){if(pendingStart<0)pendingStart=from;pendingEnd=to;continue;}
   if(pendingStart>=0&&length){pieces.push(' ');starts.push(pendingStart);ends.push(pendingEnd);length++;}
   pendingStart=-1;pendingEnd=-1;
   converted=converted.replace(/[A-Z]/g,c=>c.toLowerCase());
   pieces.push(converted);for(let i=0;i<converted.length;i++){starts.push(from);ends.push(to);}length+=converted.length;
  }
 }
 return {text:pieces.join(''),starts,ends};
}

/** Search only one rendered content root. No canonical edits, global selection,
 * injected markup or evaluation of the search string. */
export class ViewTextSearch{
 private ranges:Range[]=[];private index=-1;
 private fieldMatches:{start:number;end:number}[]=[];
 private fieldSelection:{start:number;end:number;direction:'forward'|'backward'|'none'}|null=null;
 private lastFieldSelection:{start:number;end:number}|null=null;
 constructor(private root:HTMLElement,private key='paperbus-current-find'){}
 search(query:string){
  this.clear();if(!query||query.length>256)return{count:0,limited:false};
  const field=this.readonlyField();
  const nodes:Text[]=[],starts:number[]=[];let value=field?.value??'',previousBlock:Element|null=null;
  if(value.length>2_000_000)return{count:0,limited:true};
  const walker=document.createTreeWalker(this.root,NodeFilter.SHOW_TEXT);let node:Node|null;
  while(!field&&(node=walker.nextNode())){const text=node as Text,parent=text.parentElement;if(!parent||parent.closest('script,style,button,[hidden],[aria-hidden="true"]'))continue;const block=parent.closest('p,h1,h2,h3,h4,h5,h6,li,pre,blockquote,div');if(previousBlock&&block!==previousBlock)value+='\n';previousBlock=block;starts.push(value.length);nodes.push(text);value+=text.data;if(value.length>2_000_000)return{count:0,limited:true};}
  const needle=query.normalize('NFC').replace(/[！-～]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0)).replace(/　/g,' ').replace(/[A-Z]/g,c=>c.toLowerCase()).replace(/\s+/g,' ').trim();if(!needle)return{count:0,limited:false};
  // Preserve the fast path unless normalization can change this particular match.
  const nfcStable=value===value.normalize('NFC');
  let needsNormalization=!nfcStable||(needle.includes(' ')&&/(?:\s{2}|[^\S ]|\u3000)/u.test(value));
  if(!needsNormalization){
   const checked=new Set<string>();
   for(const char of needle){
    if(char.length!==1)continue;
    for(const c of [char,char.toUpperCase()]){
     const code=c.charCodeAt(0);if(code<0x21||code>0x7e||checked.has(c))continue;checked.add(c);
     if(value.includes(String.fromCharCode(code+0xfee0))){needsNormalization=true;break;}
    }
    if(needsNormalization)break;
   }
  }
  const canSegment=typeof (Intl as unknown as {Segmenter?:unknown}).Segmenter==='function';
  const normalizationLimited=needsNormalization&&!nfcStable&&(value.length>200_000||!canSegment);
  const normalized=needsNormalization&&!normalizationLimited?(nfcStable?normalizeStableWithOffsets(value):normalizeWithOffsets(value)):null;
  const searchable=normalized?.text??value;
  // Match ASCII word case only, as the project index does. Unicode /i would
  // also merge distinct scientific variables such as Θ/θ and Σ/σ/ς.
  const escaped=needle.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/[a-z]/g,char=>'['+char+char.toUpperCase()+']'),pattern=new RegExp(escaped,'gu');let limited=normalizationLimited;
  const locate=(offset:number,end=false)=>{if(!nodes.length)return null;let low=0,high=starts.length-1,index=0;while(low<=high){const mid=(low+high)>>>1;if(starts[mid]<offset||starts[mid]===offset&&(!end||mid===0)){index=mid;low=mid+1;}else high=mid-1;}return{node:nodes[index],offset:Math.min(nodes[index].length,Math.max(0,offset-starts[index]))};};
  for(const match of searchable.matchAll(pattern)){
   if(this.ranges.length+this.fieldMatches.length>=2000){limited=true;break;}
   const start=normalized?normalized.starts[match.index!]!:match.index!,end=normalized?normalized.ends[match.index!+match[0].length-1]!:match.index!+match[0].length;
   if(field){this.fieldMatches.push({start,end});continue;}
   const from=locate(start),to=locate(end,true);if(!from||!to)continue;const range=document.createRange();range.setStart(from.node,from.offset);range.setEnd(to.node,to.offset);this.ranges.push(range);
  }
  this.paint();return{count:this.ranges.length+this.fieldMatches.length,limited};
 }
 move(direction=1){const count=this.ranges.length+this.fieldMatches.length;if(!count)return 0;this.index=(this.index+direction+count)%count;const field=this.readonlyField(),match=this.fieldMatches[this.index];
  if(field&&match){if(!this.fieldSelection)this.fieldSelection={start:field.selectionStart,end:field.selectionEnd,direction:field.selectionDirection};field.setSelectionRange(match.start,match.end,'forward');this.lastFieldSelection=match;field.scrollIntoView?.({block:'nearest',inline:'nearest'});}
  else this.ranges[this.index]?.startContainer.parentElement?.scrollIntoView?.({block:'nearest',inline:'nearest'});
  this.paint();return this.index+1;}
 private readonlyField(){return this.root instanceof HTMLTextAreaElement&&this.root.readOnly?this.root:null;}
 private paint(){const api=(globalThis as any).CSS?.highlights,HighlightCtor=(globalThis as any).Highlight;if(!api||!HighlightCtor)return;api.set(this.key,new HighlightCtor(...this.ranges));const active=this.ranges[this.index];if(active)api.set(this.key+'-active',new HighlightCtor(active));else api.delete(this.key+'-active');}
 clear(){const field=this.readonlyField(),prior=this.fieldSelection,last=this.lastFieldSelection;if(field&&prior&&last&&field.selectionStart===last.start&&field.selectionEnd===last.end)field.setSelectionRange(prior.start,prior.end,prior.direction);this.fieldMatches=[];this.fieldSelection=null;this.lastFieldSelection=null;this.ranges=[];this.index=-1;const api=(globalThis as any).CSS?.highlights;api?.delete(this.key);api?.delete(this.key+'-active');}
}

import {BibliographyFormSchema,type BibliographyForm} from './bibliography-recovery-api';
import {normalizeBibliography,type BibliographyRecord} from './bibliography-api';
import type {ReferenceDetails} from './reference-details';

export type BibliographyTextFormat='bibtex'|'ris';
export type BibliographyExportFormat='csl-json'|BibliographyTextFormat;
export type BibliographyImportEntry={key:string;type:string;patch:Partial<BibliographyForm>;warnings:string[]};
export const BIBLIOGRAPHY_TEXT_LIMIT=256*1024;
const MAX_RECORDS=100,MAX_FIELDS=64,MAX_VALUE=40200;
const fail=(reason:string):never=>{throw Error('BIB_IMPORT_'+reason);};
type RawEntry={type:string;key:string;fields:Map<string,string[]>};
const bibTypes:Record<string,ReferenceDetails['type']>={article:'article-journal',inproceedings:'paper-conference',conference:'paper-conference',book:'book',incollection:'chapter',inbook:'chapter',thesis:'thesis',phdthesis:'thesis',mastersthesis:'thesis',techreport:'report',report:'report',online:'webpage',dataset:'dataset',misc:'document',unpublished:'document'};
const risTypes:Record<string,ReferenceDetails['type']>={JOUR:'article-journal',CONF:'paper-conference',CPAPER:'paper-conference',BOOK:'book',CHAP:'chapter',THES:'thesis',RPRT:'report',ELEC:'webpage',DATA:'dataset',GEN:'document'};
const own=<T>(map:Record<string,T>,key:string):T|undefined=>Object.hasOwn(map,key)?map[key]:undefined;

/** This parser handles inert metadata. It never expands TeX, resolves crossrefs,
 * opens URLs/attachments, or guesses which paper an imported record belongs to. */
function parseBib(text:string):RawEntry[]{
 let at=0;const entries:RawEntry[]=[];
 const skip=()=>{while(at<text.length){if(/\s/.test(text[at])){at++;continue;}if(text[at]==='%'){while(at<text.length&&text[at]!=='\n')at++;continue;}break;}};
 const word=()=>{const start=at;while(at<text.length&&/[A-Za-z0-9_:-]/.test(text[at])){at++;if(at-start>64)fail('FIELD_NAME_LIMIT');}return text.slice(start,at);};
 function value():string{
  const first=text[at];
  if(first!=='{'&&first!=='"'){const start=at;while(/[0-9]/.test(text[at]??'')&&at<text.length)at++;if(at===start)fail('MACRO_UNSUPPORTED');return text.slice(start,at);}
  at++;const start=at;let depth=first==='{'?1:0;
  while(at<text.length){const c=text[at];if(c==='\\'){at+=2;continue;}
   if(c==='{'){depth++;if(depth>24)fail('NESTING_LIMIT');}
   if(c==='}'){depth--;if(depth<0)fail('UNBALANCED');if(first==='{'&&depth===0){const out=text.slice(start,at++);if(out.length>MAX_VALUE)fail('FIELD_LIMIT');return out;}}
   if(first==='"'&&c==='"'&&depth===0){const out=text.slice(start,at++);if(out.length>MAX_VALUE)fail('FIELD_LIMIT');return out;}
   at++;
  }
  return fail('UNFINISHED');
 }
 while(true){skip();if(at>=text.length)break;if(text[at++]!=='@')fail('SYNTAX');const type=word().toLowerCase();skip();const open=text[at++];if(!type||!['{','('].includes(open))fail('SYNTAX');const close=open==='{'?'}':')';
  if(type==='string'||type==='preamble')fail('MACRO_UNSUPPORTED');
  if(type==='comment'){let depth=1;while(at<text.length&&depth){const c=text[at++];if(c==='\\'){at++;continue;}if(c===open)depth++;if(c===close)depth--;if(depth>24)fail('NESTING_LIMIT');}if(depth)fail('UNFINISHED');continue;}
  const start=at;while(at<text.length&&text[at]!==','&&text[at]!==close)at++;const key=text.slice(start,at).trim();if(!/^[A-Za-z0-9_:.+/-]{1,100}$/.test(key))fail('CITATION_KEY');if(text[at++]!==',')fail('SYNTAX');const fields=new Map<string,string[]>();
  while(true){skip();if(at>=text.length)fail('UNFINISHED');if(text[at]===close){at++;break;}const name=word().toLowerCase();skip();if(!name||text[at++]!=='=')fail('SYNTAX');skip();const v=value();if(fields.has(name))fail('DUPLICATE_FIELD');fields.set(name,[v]);if(fields.size>MAX_FIELDS)fail('FIELD_LIMIT');skip();if(text[at]==='#')fail('MACRO_UNSUPPORTED');if(text[at]===','){at++;continue;}if(text[at]!==close)fail('SYNTAX');}
  entries.push({type,key,fields});if(entries.length>MAX_RECORDS)fail('RECORD_LIMIT');
 }
 return entries;
}

function parseRis(text:string):RawEntry[]{
 const entries:RawEntry[]=[];let active:RawEntry|null=null,last='';
 for(const line of text.split(/\r?\n/)){
  if(!line.trim())continue;if(line.length>MAX_VALUE)fail('FIELD_LIMIT');const match=/^([A-Z0-9]{2})  -(?: ?(.*))?$/.exec(line);
  if(!match){if(active&&last&&/^\s+\S/.test(line)){const values=active.fields.get(last)!;values[values.length-1]+=' '+line.trim();if(values[values.length-1].length>MAX_VALUE)fail('FIELD_LIMIT');continue;}fail('RIS_LINE');}
  const tag=match![1],v=(match![2]??'').trim();
  if(tag==='TY'){if(active||!v)fail('RIS_RECORD');active={type:v.toUpperCase(),key:'',fields:new Map()};last='';continue;}
  if(tag==='ER'){if(!active||v)fail('RIS_RECORD');entries.push(active!);if(entries.length>MAX_RECORDS)fail('RECORD_LIMIT');active=null;last='';continue;}
  if(!active)fail('RIS_RECORD');const values=active!.fields.get(tag)??[];if(values.length&& !['AU','A1'].includes(tag))fail('DUPLICATE_FIELD');if(values.length>=200)fail('AUTHOR_LIMIT');values.push(v);active!.fields.set(tag,values);last=tag;if(active!.fields.size>MAX_FIELDS)fail('FIELD_LIMIT');
 }
 if(active)fail('UNFINISHED');return entries;
}

function decodeBib(raw:string,warnings:string[]):string{
 if(/\\(?![{}&%_$#]|textbackslash\{\}|textasciitilde\{\}|textasciicircum\{\})/.test(raw)){warnings.push('含未展开的TeX命令，原表达保留；请人工核对。');return raw.replace(/\s+/g,' ').trim();}
 let out='';for(let at=0;at<raw.length;at++){
  if(raw.startsWith('\\textbackslash{}',at)){out+='\\';at+='\\textbackslash{}'.length-1;}
  else if(raw.startsWith('\\textasciitilde{}',at)){out+='~';at+='\\textasciitilde{}'.length-1;}
  else if(raw.startsWith('\\textasciicircum{}',at)){out+='^';at+='\\textasciicircum{}'.length-1;}
  else if(raw[at]==='\\'){out+=raw[++at]??'';}
  else if(raw[at]!=='{'&&raw[at]!=='}')out+=raw[at];
 }
 return out.replace(/\s+/g,' ').trim();
}
function authors(raw:string):string[]{
 let depth=0,start=0;const result:string[]=[];
 for(let at=0;at<raw.length;at++){
  if(raw[at]==='\\'){at++;continue;}if(raw[at]==='{')depth++;if(raw[at]==='}')depth--;
  if(depth!==0||!/\s/.test(raw[at]))continue;
  const boundary=at;while(at<raw.length&&/\s/.test(raw[at]))at++;
  if(raw.slice(at,at+3).toLowerCase()==='and'&&/\s/.test(raw[at+3]??'')){
   result.push(raw.slice(start,boundary));at+=3;while(at<raw.length&&/\s/.test(raw[at]))at++;start=at;
  }
  at--;
 }
 result.push(raw.slice(start));return result;
}
function convert(entry:RawEntry,format:BibliographyTextFormat,index:number):BibliographyImportEntry{
 const warnings:string[]=[],patch:Partial<BibliographyForm>={},used=new Set<string>(),get=(...names:string[])=>{
  const found=names.filter(n=>entry.fields.has(n));if(!found.length)return undefined;for(const name of found)used.add(name);
  const first=entry.fields.get(found[0])![0];if(found.some(name=>entry.fields.get(name)![0]!==first))warnings.push('同义标签 '+found.join('/')+' 的值不同，暂取 '+found[0]+'；请对照原文本核对。');return first;
 };
 const assign=(key:keyof BibliographyForm,raw:string|undefined)=>{if(raw===undefined||!raw.trim())return;const value=format==='bibtex'?decodeBib(raw,warnings):raw.trim();if(value)patch[key]=value;};
 const bib=format==='bibtex';patch.referenceType=own(bib?bibTypes:risTypes,entry.type)??'document';if(!own(bib?bibTypes:risTypes,entry.type))warnings.push('未识别文献类型 '+entry.type+'，请核对后选择类型。');
 assign('title',bib?get('title'):get('TI','T1'));assign('venue',bib?get('journal','journaltitle','booktitle'):get('JF','JO','T2'));
 const au=bib?get('author'):undefined;if(bib&&au!==undefined){const names=authors(au).map(v=>decodeBib(v,warnings)).filter(Boolean);if(names.length>200)fail('AUTHOR_LIMIT');patch.authors=names.join('\n');}
 if(!bib){const tags=['AU','A1'].filter(k=>entry.fields.has(k));if(tags.length>1)fail('AMBIGUOUS_ALIAS');if(tags.length){used.add(tags[0]);patch.authors=entry.fields.get(tags[0])!.filter(Boolean).join('\n');}}
 const year=bib?get('year'):get('PY','Y1');if(year!==undefined){const match=(bib?/^(\d{4})$/:/^(\d{4})(?:\/\d{0,2}(?:\/\d{0,2})?\/?)?$/).exec(year.trim());if(!match)fail('YEAR');patch.year=match![1];}
 assign('doi',bib?get('doi'):get('DO'));assign('volume',bib?get('volume'):get('VL'));assign('issue',bib?get('number','issue'):get('IS'));
 if(bib){const pages=get('pages');if(pages)assign('pages',pages.replace(/^(\w+)--(\w+)$/,'$1-$2'));}else{const start=get('SP'),end=get('EP');if(start)patch.pages=end?start+'-'+end:start;else if(end)warnings.push('只有终页EP，未自动补起页。');}
 assign('publisher',bib?get('publisher'):get('PB'));assign('publisherPlace',bib?get('address','location'):get('CY'));assign('url',bib?get('url'):get('UR'));
 const accessed=bib?get('urldate'):get('Y2');if(accessed)patch.accessedDate=bib?accessed:accessed.replace(/\//g,'-');
 const key=bib?entry.key:get('ID');if(key){if(!/^[A-Za-z0-9_:.+/-]{1,100}$/.test(key))warnings.push('引用键含当前不支持字符，未填入；可在原文件核对。');else patch.citationKey=key;}
 if(patch.doi)patch.doi=normalizeBibliography({title:'validation',authors:[],year:null,venue:null,doi:patch.doi}).doi!;
 BibliographyFormSchema.partial().parse(patch);
 // Validate known field semantics before offering a selectable candidate.
 normalizeBibliography({title:patch.title??'validation',authors:patch.authors?.split('\n')??[],year:patch.year?Number(patch.year):null,venue:patch.venue??null,doi:patch.doi??null,details:{version:1,type:patch.referenceType,volume:patch.volume??null,issue:patch.issue??null,pages:patch.pages??null,publisher:patch.publisher??null,publisher_place:patch.publisherPlace??null,url:patch.url??null,accessed_date:patch.accessedDate??null,...(patch.citationKey?{citation_key:patch.citationKey}:{})}});
 for(const field of entry.fields.keys())if(!used.has(field))warnings.push('未导入字段：'+field+'（保留在原文件中）。');
 if(!patch.title)warnings.push('本条缺题名，不会清空已有题名。');
 return{key:patch.citationKey??String(index+1),type:entry.type,patch,warnings:[...new Set(warnings)]};
}
export function parseBibliographyText(text:string,format:BibliographyTextFormat):BibliographyImportEntry[]{
 if(typeof text!=='string'||text.length>BIBLIOGRAPHY_TEXT_LIMIT||new TextEncoder().encode(text).length>BIBLIOGRAPHY_TEXT_LIMIT)fail('SIZE_LIMIT');
 if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))fail('CONTROL_CHARACTER');
 if(format!=='bibtex'&&format!=='ris')fail('FORMAT');const input=text.replace(/^\uFEFF/,'');const raw=format==='bibtex'?parseBib(input):parseRis(input);if(!raw.length)fail('EMPTY');
 const result=raw.map((r,i)=>convert(r,format,i)),keys=new Set<string>();for(const e of result){if(keys.has(e.key))e.warnings.push('同文件有重复引用键；条目分别保留，请人工区分。');keys.add(e.key);}return result;
}

const escapeBib=(value:string)=>value.replace(/[\\{}&%_$#~^]/g,c=>({'\\':'\\textbackslash{}','{':'\\{','}':'\\}','&':'\\&','%':'\\%','_':'\\_','$':'\\$','#':'\\#','~':'\\textasciitilde{}','^':'\\textasciicircum{}'}[c]!));
export function serializeBibliography(record:BibliographyRecord,format:BibliographyTextFormat):string{
 const f=normalizeBibliography(record.fields),d=f.details,key=d?.citation_key??record.paperId;if(!/^[A-Za-z0-9_:.+/-]{1,100}$/.test(key))throw Error('BIB_EXPORT_KEY');
 const type=d?.type??'document';
 if(format==='bibtex'){
  const types:Record<string,string>={'article-journal':'article','paper-conference':'inproceedings',book:'book',chapter:'incollection',thesis:'thesis',report:'techreport',webpage:'online',dataset:'dataset'};
  const rows:string[]=[];const put=(name:string,value:string|null|undefined,escaped=true)=>{if(value)rows.push('  '+name+' = {'+(escaped?escapeBib(value):value)+'}');};
  put('title',f.title);put('author',f.authors.map(a=>'{'+escapeBib(a)+'}').join(' and '),false);put('year',f.year===null?null:String(f.year));put(type==='paper-conference'||type==='chapter'?'booktitle':'journal',f.venue);put('doi',f.doi);put('volume',d?.volume);put('number',d?.issue);put('pages',d?.pages?.replace(/^(\w+)[–—-](\w+)$/,'$1--$2'));put('publisher',d?.publisher);put('address',d?.publisher_place);put('url',d?.url);put('urldate',d?.accessed_date);
  return '@'+(own(types,type)??'misc')+'{'+key+',\n'+rows.join(',\n')+'\n}\n';
 }
 if(format!=='ris')throw Error('BIB_EXPORT_FORMAT');const types:Record<string,string>={'article-journal':'JOUR','paper-conference':'CONF',book:'BOOK',chapter:'CHAP',thesis:'THES',report:'RPRT',webpage:'ELEC',dataset:'DATA'};const rows=['TY  - '+(own(types,type)??'GEN'),'ID  - '+key];const put=(tag:string,value:string|null|undefined)=>{if(value)rows.push(tag+'  - '+value);};
 put('TI',f.title);for(const a of f.authors)put('AU',a);put('PY',f.year===null?null:String(f.year));put('JF',f.venue);put('DO',f.doi);put('VL',d?.volume);put('IS',d?.issue);const pages=d?.pages,range=pages?/^(\w+)(?:--|[–—-])(\w+)$/.exec(pages):null;put('SP',range?range[1]:pages);if(range)put('EP',range[2]);put('PB',d?.publisher);put('CY',d?.publisher_place);put('UR',d?.url);put('Y2',d?.accessed_date?.replace(/-/g,'/'));rows.push('ER  -');return rows.join('\n')+'\n';
}

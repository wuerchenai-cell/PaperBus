import yauzl from'yauzl';import * as zlib from'node:zlib';import{DOMParser}from'@xmldom/xmldom';import{StoreError}from'../store/storage-io';import{DOCX_LIMITS}from'./DocxTypes';
/** No extraction to filesystem. Verify every decompressed byte before handing the ZIP to Mammoth. */
export async function inspectDocxArchive(bytes:Buffer):Promise<void>{
 if(!Buffer.isBuffer(bytes)||bytes.length<22||bytes.length>DOCX_LIMITS.bytes)throw new StoreError('DOCX_SIZE_LIMIT');
 const zip=await new Promise<yauzl.ZipFile>((resolve,reject)=>yauzl.fromBuffer(bytes,{lazyEntries:true,validateEntrySizes:true,strictFileNames:true},(e,z)=>e?reject(new StoreError('INVALID_DOCX_ARCHIVE')):resolve(z)));
 const names=new Set<string>();let total=0,count=0;const xmls:{name:string;text:string}[]=[];
 await new Promise<void>((resolve,reject)=>{let done=false;const fail=(e?:unknown)=>{if(done)return;done=true;zip.close();reject(e instanceof StoreError?e:new StoreError('INVALID_DOCX_ARCHIVE'));};zip.on('error',fail);zip.on('end',()=>{if(!done){done=true;resolve();}});zip.on('entry',(entry:yauzl.Entry)=>{
  const name=entry.fileName,key=name.normalize('NFC').toLowerCase();if(++count>DOCX_LIMITS.entries||names.has(key)||name.includes('\0')||name.includes('\\')||name.startsWith('/')||name.includes('//')||name.split('/').some(s=>s==='..'||s==='.')||((entry.externalFileAttributes>>>16)&0xf000)===0xa000||(entry.generalPurposeBitFlag&1)||![0,8].includes(entry.compressionMethod))return fail();names.add(key);
  // Mammoth's JSZip reads local headers; yauzl reads the central directory.
  // Both parsers must see the same entry name, flags, method and content range.
  const o=entry.relativeOffsetOfLocalHeader;if(!Number.isSafeInteger(o)||o<0||o+30>bytes.length||bytes.readUInt32LE(o)!==0x04034b50)return fail(new StoreError('DOCX_LOCAL_HEADER_MISMATCH'));
  const localFlags=bytes.readUInt16LE(o+6),nameLength=bytes.readUInt16LE(o+26),extraLength=bytes.readUInt16LE(o+28),nameEnd=o+30+nameLength,dataStart=nameEnd+extraLength;
  if(dataStart+entry.compressedSize>bytes.length||localFlags!==entry.generalPurposeBitFlag||bytes.readUInt16LE(o+8)!==entry.compressionMethod||!bytes.subarray(o+30,nameEnd).equals(Buffer.from(name,'utf8'))||(!(localFlags&0x800)&&/[^\x00-\x7f]/.test(name)))return fail(new StoreError('DOCX_LOCAL_HEADER_MISMATCH'));
  if(!(localFlags&8)&&(bytes.readUInt32LE(o+14)!==entry.crc32||bytes.readUInt32LE(o+18)!==entry.compressedSize||bytes.readUInt32LE(o+22)!==entry.uncompressedSize))return fail(new StoreError('DOCX_LOCAL_HEADER_MISMATCH'));
  for(let p=nameEnd;p<dataStart;){if(p+4>dataStart)return fail();const id=bytes.readUInt16LE(p),size=bytes.readUInt16LE(p+2);if(p+4+size>dataStart||id===0x7075)return fail(new StoreError('DOCX_LOCAL_HEADER_MISMATCH'));p+=4+size;}
  if(entry.extraFields.some(x=>x.id===0x7075))return fail(new StoreError('DOCX_LOCAL_HEADER_MISMATCH'));
  if(entry.uncompressedSize>DOCX_LIMITS.entryBytes||(total+=entry.uncompressedSize)>DOCX_LIMITS.totalBytes||entry.uncompressedSize>Math.max(1024,entry.compressedSize*DOCX_LIMITS.ratio))return fail(new StoreError('DOCX_EXPANSION_LIMIT'));
  if(/(?:^|\/)(?:vbaproject\.bin|activex|embeddings|charts|diagrams)(?:\/|$)/i.test(name))return fail(new StoreError('DOCX_UNSUPPORTED_CONTENT'));
  if(name.endsWith('/')){zip.readEntry();return;}
  zip.openReadStream(entry,(error,stream)=>{if(error||!stream)return fail();const chunks:Buffer[]=[];let received=0;stream.on('error',fail);stream.on('data',(b:Buffer)=>{received+=b.length;if(received>entry.uncompressedSize||received>DOCX_LIMITS.entryBytes){stream.destroy();fail(new StoreError('DOCX_EXPANSION_LIMIT'));return;}chunks.push(b);});stream.on('end',()=>{if(done)return;const content=Buffer.concat(chunks);const crc=(zlib as unknown as{crc32:(b:Buffer)=>number}).crc32(content);if(received!==entry.uncompressedSize||crc!==entry.crc32)return fail(new StoreError('DOCX_CHECKSUM_MISMATCH'));if(/\.(?:xml|rels)$/i.test(name)||name==='[Content_Types].xml'){let text:string;try{text=new TextDecoder('utf-8',{fatal:true}).decode(content);}catch{return fail(new StoreError('DOCX_XML_ENCODING'));}if(/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(text))return fail(new StoreError('DOCX_UNSAFE_XML'));if(/<(?:[\w-]+:)?(?:oMath|oMathPara|altChunk|OLEObject|object|AlternateContent)\b/i.test(text)||/macroEnabled/i.test(text))return fail(new StoreError('DOCX_UNSUPPORTED_CONTENT'));xmls.push({name,text});}zip.readEntry();});});
 });zip.readEntry();});
 if(!names.has('[content_types].xml')||!names.has('word/document.xml')||!names.has('_rels/.rels'))throw new StoreError('INVALID_DOCX_ARCHIVE');
 for(const{name,text}of xmls){
  const doc=new DOMParser({errorHandler:{warning:()=>{throw new StoreError('DOCX_INVALID_XML');},error:()=>{throw new StoreError('DOCX_INVALID_XML');},fatalError:()=>{throw new StoreError('DOCX_INVALID_XML');}}}).parseFromString(text,'application/xml');
  const elements=doc.getElementsByTagName('*');
  for(let i=0;i<elements.length;i++){
   const node=elements.item(i)!,local=node.localName??node.nodeName.split(':').at(-1)!;
   if(['oMath','oMathPara','altChunk','OLEObject','object','AlternateContent','chart','chartEx','diagram','control','shape','shapetype'].includes(local)||node.namespaceURI?.includes('/officeDocument/2006/math'))throw new StoreError('DOCX_UNSUPPORTED_CONTENT');
   if(local==='graphicData'&&node.getAttribute('uri')!=='http://schemas.openxmlformats.org/drawingml/2006/picture')throw new StoreError('DOCX_UNSUPPORTED_CONTENT');
   if(local==='Relationship'){
    const type=node.getAttribute('Type')??'';
    if(/\/(?:chart|chartEx|diagram[^/]*|oleObject|package|control|aFChunk|header|footer|vbaProject)$/i.test(type))throw new StoreError('DOCX_UNSUPPORTED_CONTENT');
    if(node.getAttribute('TargetMode')==='External'&&!type.endsWith('/hyperlink'))throw new StoreError('DOCX_EXTERNAL_RESOURCE');
   }
   const contentType=node.getAttribute('ContentType')??'';if(/(?:macroEnabled|drawingml\.chart|drawingml\.diagram|oleObject|vbaProject|wordprocessingml\.(?:header|footer))/i.test(contentType))throw new StoreError('DOCX_UNSUPPORTED_CONTENT');
  }
 }
}

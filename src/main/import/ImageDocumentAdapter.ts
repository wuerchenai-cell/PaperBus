import path from'node:path';import{PDFDocument}from'pdf-lib';import{StoreError}from'../store/storage-io';
import {IMAGE_LIMITS} from '../../shared/document-limits';
export {IMAGE_LIMITS} from '../../shared/document-limits';
export type ImageFormat='png'|'jpeg';export type ImageHeader={format:ImageFormat;mediaType:'image/png'|'image/jpeg';width:number;height:number};
export type ImageDecoder=(bytes:Buffer)=>{width:number;height:number}|null;
function bad(code='INVALID_IMAGE'):never{throw new StoreError(code);}
function dimensions(width:number,height:number){if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>IMAGE_LIMITS.dimension||height>IMAGE_LIMITS.dimension||width*height>IMAGE_LIMITS.pixels)bad('IMAGE_DIMENSION_LIMIT');}
const crcTable=Array.from({length:256},(_,value)=>{for(let n=0;n<8;n++)value=value&1?0xedb88320^(value>>>1):value>>>1;return value>>>0;});
function crc(bytes:Buffer){let value=0xffffffff;for(const byte of bytes)value=crcTable[(value^byte)&255]^(value>>>8);return(value^0xffffffff)>>>0;}
function png(bytes:Buffer):ImageHeader{
 if(bytes.length<45||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))bad();let offset=8,first=true,ended=false,idat=false,width=0,height=0;
 while(offset<bytes.length){if(offset+12>bytes.length)bad();const size=bytes.readUInt32BE(offset),end=offset+size+12;if(end>bytes.length)bad();const type=bytes.toString('ascii',offset+4,offset+8);if(!/^[A-Za-z]{4}$/.test(type)||crc(bytes.subarray(offset+4,end-4))!==bytes.readUInt32BE(end-4))bad('IMAGE_CHECKSUM_MISMATCH');
  if(first){if(type!=='IHDR'||size!==13)bad();width=bytes.readUInt32BE(offset+8);height=bytes.readUInt32BE(offset+12);dimensions(width,height);first=false;}else if(type==='IHDR')bad();
  if(type==='acTL')bad('ANIMATED_IMAGE_UNSUPPORTED');if(type==='IDAT')idat=true;if(type==='IEND'){if(size!==0||end!==bytes.length)bad();ended=true;}if(ended&&end!==bytes.length)bad();offset=end;
 }if(!ended||!idat)bad();return{format:'png',mediaType:'image/png',width,height};
}
function exifOrientation(segment:Buffer){if(segment.length<14||segment.toString('ascii',0,6)!=='Exif\0\0')return;const t=segment.subarray(6),little=t.toString('ascii',0,2)==='II';if(!little&&t.toString('ascii',0,2)!=='MM')bad('INVALID_IMAGE_EXIF');const u16=(p:number)=>{if(p<0||p+2>t.length)bad('INVALID_IMAGE_EXIF');return little?t.readUInt16LE(p):t.readUInt16BE(p);},u32=(p:number)=>{if(p<0||p+4>t.length)bad('INVALID_IMAGE_EXIF');return little?t.readUInt32LE(p):t.readUInt32BE(p);};if(u16(2)!==42)bad('INVALID_IMAGE_EXIF');const start=u32(4),count=u16(start);if(count>2048||start+2+count*12>t.length)bad('INVALID_IMAGE_EXIF');for(let i=0;i<count;i++){const p=start+2+i*12;if(u16(p)===0x112){if(u16(p+2)!==3||u32(p+4)!==1||u16(p+8)!==1)bad('IMAGE_ORIENTATION_REQUIRES_NORMALIZATION');}}
}
function jpeg(bytes:Buffer):ImageHeader{
 if(bytes.length<12||bytes[0]!==255||bytes[1]!==216||bytes[bytes.length-2]!==255||bytes.at(-1)!==217)bad();let offset=2,width=0,height=0,sos=false;
 while(offset<bytes.length-2){if(bytes[offset++]!==255)bad();while(bytes[offset]===255)offset++;const marker=bytes[offset++];if(marker===217)break;if(marker===1||marker>=208&&marker<=215)continue;if(offset+2>bytes.length)bad();const size=bytes.readUInt16BE(offset);if(size<2||offset+size>bytes.length)bad();if(marker===225)exifOrientation(bytes.subarray(offset+2,offset+size));if([192,193,194].includes(marker)){if(size<8)bad();height=bytes.readUInt16BE(offset+3);width=bytes.readUInt16BE(offset+5);dimensions(width,height);}if(marker===218){sos=true;break;}offset+=size;
 }if(!width||!height||!sos)bad();return{format:'jpeg',mediaType:'image/jpeg',width,height};
}
/** Bounded structural checks run before native decoding; never choose an adapter from extension alone. */
export function inspectImageHeader(bytes:Buffer,fileName:string):ImageHeader{
 if(!Buffer.isBuffer(bytes)||bytes.length<1||bytes.length>IMAGE_LIMITS.bytes)bad('IMAGE_SIZE_LIMIT');const extension=path.extname(fileName).toLowerCase();if(extension==='.png')return png(bytes);if(extension==='.jpg'||extension==='.jpeg')return jpeg(bytes);return bad('UNSUPPORTED_DOCUMENT_FORMAT');
}
export async function prepareImageDocument(bytes:Buffer,fileName:string,decode:ImageDecoder){
 const header=inspectImageHeader(bytes,fileName),native=decode(bytes);if(!native||native.width!==header.width||native.height!==header.height)bad('IMAGE_DECODE_FAILED');
 const pdf=await PDFDocument.create(),image=header.format==='png'?await pdf.embedPng(bytes):await pdf.embedJpg(bytes),scale=Math.min(1,1440/Math.max(header.width,header.height)),width=header.width*scale,height=header.height*scale;
 const page=pdf.addPage([width,height]);page.drawImage(image,{x:0,y:0,width,height});const rendered=Buffer.from(await pdf.save());if(rendered.length>IMAGE_LIMITS.pdfBytes)bad('READING_COPY_TOO_LARGE');
 return{...header,source:Buffer.from(bytes),pdf:rendered,pageCount:1 as const,adapter:'paperbus-image-pdf@1' as const};
}

import {isValidEntityId} from './domain';
export interface WriteAssetRequest{bytes:Uint8Array}
export type WriteAssetResult={status:'saved';assetId:string;sha256:string;mediaType:'image/png'|'image/jpeg';width:number;height:number}|{status:'error'|'conflict';code:string;message:string};
/** Fixed image-only capability. No arbitrary path, URL, filename or executable data. */
export interface NoteImageApi{writeAsset(request:WriteAssetRequest):Promise<WriteAssetResult>}
export type NoteImageAsset=Extract<WriteAssetResult,{status:'saved'}>;
export function validNoteImageAsset(image:unknown):image is NoteImageAsset{const v=image as NoteImageAsset;return Boolean(v&&v.status==='saved'&&isValidEntityId(v.assetId)&&/^[a-f0-9]{64}$/.test(v.sha256)&&['image/png','image/jpeg'].includes(v.mediaType)&&Number.isSafeInteger(v.width)&&Number.isSafeInteger(v.height)&&v.width>0&&v.height>0&&v.width<=16000&&v.height<=16000&&v.width*v.height<=16_000_000);}
export function noteImageAttributes(image:NoteImageAsset){if(!validNoteImageAsset(image))throw Error('图片身份或尺寸无效，未修改正文。');const scale=Math.min(1,600/image.width,800/image.height);return{asset_id:image.assetId,asset_sha256:image.sha256,width:String(Math.max(.1,Math.round(image.width*scale*10)/10)),height:String(Math.max(.1,Math.round(image.height*scale*10)/10)),media_type:image.mediaType};}

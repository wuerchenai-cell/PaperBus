import{isSha256}from'../../shared/domain';
/** A source is inert bin data; PDF remains the only directly rendered asset suffix. */
export function validAssetLocation(sha256:unknown,storedPath:unknown):storedPath is string{return typeof sha256==='string'&&isSha256(sha256)&&typeof storedPath==='string'&&(storedPath===`assets/${sha256}.pdf`||storedPath===`assets/${sha256}.bin`);}

/** Only original PDF records predate stored_path. An explicit invalid field
 * or a binary asset with an omitted location requires a visible error. */
export function assetEntityLocation(entity:{sha256?:unknown;stored_path?:unknown;media_type?:unknown}):string|null {
 const location=!Object.hasOwn(entity,'stored_path')&&entity.media_type==='application/pdf'
  ? `assets/${entity.sha256}.pdf` : entity.stored_path;
 return validAssetLocation(entity.sha256,location)?location:null;
}

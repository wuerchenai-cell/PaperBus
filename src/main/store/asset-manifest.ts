import { assetEntityLocation,validAssetLocation } from './asset-location';
import { StoreError } from './storage-io';

/** Each asset entity must be covered by the exact immutable file descriptor.
 * Checking only listed files would let a damaged/forged manifest omit originals.
 */
export function assertAssetManifest(entities: Iterable<Record<string, any>>, descriptors: unknown[]): void {
  const keys = new Set<string>();
  for (const value of descriptors) {
    const asset = value as Record<string, any> | null;
    if (!asset || !Number.isSafeInteger(asset.byte_size) || asset.byte_size < 0 || !validAssetLocation(asset.sha256, asset.stored_path)) {
      throw new StoreError('ASSET_MANIFEST_COVERAGE');
    }
    keys.add(JSON.stringify([asset.sha256, asset.byte_size, asset.stored_path]));
  }
  for (const entity of entities) {
    if (entity.entity_type !== 'asset') continue;
    const location = assetEntityLocation(entity);
    if (!location || !keys.has(JSON.stringify([entity.sha256, entity.byte_size, location]))) {
      throw new StoreError('ASSET_MANIFEST_COVERAGE');
    }
  }
}

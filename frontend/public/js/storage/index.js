// storage/index.js — İstemci tarafı depolama: IndexedDB varlık önbelleği, durum deposu, tercihler.
export { createAssetCache, AssetError } from './asset-cache.js';
export { ASSET_KEYS, assetSources, staticPathFor } from './asset-catalog.js';
export { createStateStore, LEGACY_STORAGE_KEY } from './state-store.js';
export { createPreferences } from './preferences.js';
export { getSharedAssetCache } from './shared-assets.js';
export { openDatabase, createStore, DB_NAME, DB_VERSION, STORE_ASSETS, STORE_STATE } from './indexed-db.js';

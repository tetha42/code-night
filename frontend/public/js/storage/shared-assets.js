// shared-assets.js — Uygulama genelinde TEK varlık önbelleği (tembel kurulur).
// API engine'in yerel sürücüsü ve haritanın yol geometrisi aynı IndexedDB kayıtlarını paylaşır.

import { createAssetCache } from './asset-cache.js';

let instance = null;

export function getSharedAssetCache() {
  instance ??= createAssetCache();
  return instance;
}

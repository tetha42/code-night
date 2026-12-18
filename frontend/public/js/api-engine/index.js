// api-engine/index.js — İstemci tarafı API motoru. Tek giriş: createApiEngine().
// Ekranlar yalnız bu yüzeyi kullanır (ctx.api); veri nereden gelirse gelsin imzalar aynıdır:
//   getGraph getMeta listSettlements getSettlement listRoads getRoad setRoadStatus
//   getRoadHistory getAllHistory getWeather getRisk getRoute  (+ kaynakTuru, driverName, ...)
// Sürücüler:
//   remote — aynı kökenli /api (fetch, zaman aşımı, yeniden deneme)
//   local  — tamamen tarayıcıda, tohum veri (IndexedDB varlık önbelleği) ile; GitHub Pages / çevrimdışı
// Seçim: mode 'auto' (varsayılan) → /health yoklanır, cevap yoksa local.
// GET'ler tekilleştirilir ve kısa süre bellekte tutulur; yazmalar belleği geçersiz kılar.

import { chooseDriverName } from './driver-select.js';
import { createRemoteDriver, ROUTES } from './remote-driver.js';
import { createLocalDriver } from './local-driver.js';
import { createRequestCache } from './request-cache.js';
import { createAssetCache } from '../storage/asset-cache.js';
import { createStateStore } from '../storage/state-store.js';

export * from './errors.js';
export { probeBackend } from './driver-select.js';
export const API_METHODS = Object.freeze(Object.keys(ROUTES));

/**
 * @param {object} [options]
 * @param {'auto'|'remote'|'local'} [options.mode]
 * @param {string} [options.baseUrl]           varsayılan 'api' (göreli)
 * @param {typeof fetch} [options.fetchImpl]
 * @param {ReturnType<typeof createAssetCache>} [options.assetCache]
 * @param {ReturnType<typeof createStateStore>} [options.stateStore]
 * @param {number} [options.memoTtlMs]         GET belleği süresi (0 = yalnız tekilleştirme)
 * @param {number} [options.probeTimeoutMs] @param {number} [options.timeoutMs] @param {number} [options.retries]
 * @param {(name: 'remote'|'local') => void} [options.onDriverSelected]
 */
export function createApiEngine(options = {}) {
  const {
    mode = 'auto', baseUrl = 'api', fetchImpl, memoTtlMs = 10_000, probeTimeoutMs = 2000,
    timeoutMs, retries, backoffMs, sleep, onDriverSelected, now,
  } = options;
  const assets = options.assetCache ?? createAssetCache({ fetchImpl, apiBase: `${baseUrl}/varliklar` });
  const stateStore = options.stateStore ?? createStateStore();
  const cache = createRequestCache({ ttlMs: memoTtlMs, now });

  let driverPromise = null;
  const driver = () => (driverPromise ??= (async () => {
    const name = await chooseDriverName(mode, { baseUrl, fetchImpl, timeoutMs: probeTimeoutMs });
    const chosen = name === 'remote'
      ? createRemoteDriver({ baseUrl, fetchImpl, timeoutMs, retries, backoffMs, sleep })
      : createLocalDriver({ assets, stateStore });
    onDriverSelected?.(name);
    return chosen;
  })());

  const engine = {};
  for (const [name, route] of Object.entries(ROUTES)) {
    engine[name] = async (...args) => {
      const d = await driver();
      if (route.write) {
        try { return await d[name](...args); } finally { cache.invalidate(); }
      }
      // İptal sinyali bellek anahtarına girmez; sinyalli çağrı paylaşılmaz
      const params = args.slice(0, route.arity);
      if (args[route.arity]?.signal) return d[name](...args);
      return cache.run(`${name}|${JSON.stringify(params)}`, () => d[name](...params));
    };
  }

  return Object.assign(engine, {
    /** 'remote' | 'local' (seçim yapılmadıysa yapar) */
    driverName: async () => (await driver()).name,
    /** M3 karar ajanı için eski ad: 'sunucu' | 'demo' */
    kaynakTuru: async () => ((await driver()).name === 'remote' ? 'sunucu' : 'demo'),
    /** Bellek önbelleğini elle boşaltır */
    invalidate: () => cache.invalidate(),
    /** Yerel sürücünün değişikliklerini siler (demo "Sıfırla") */
    resetLocalData: async () => { await stateStore.reset(); cache.invalidate(); },
    assets,
  });
}

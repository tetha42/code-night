// asset-cache.js — İndirilen dosyaların IndexedDB önbelleği ("kis-kalkani" / "assets").
//
// Akış (load):
//   1) IndexedDB'de kayıt var ve taze (ttlMs içinde doğrulandı) → doğrudan oradan ver.
//   2) Çevrimdışıysa → kayıt varsa (bayat da olsa) onu ver, yoksa hata.
//   3) Çevrimiçiyse → adresleri sırayla dene (önce /api/varliklar/<anahtar>, sonra statik yol);
//      kayıt varsa If-None-Match ile sor: 304 → kayıt geçerli; 200 → gövde+ETag+zaman damgası yazılır.
//   4) Ağ/sunucu hatası ama kayıt var → bayat kaydı ver (çevrimdışı çalışma).
// Her anahtar için YALNIZ en son sürüm tutulur (put aynı anahtarın üstüne yazar).
// Aynı anahtar için eşzamanlı istekler tek indirmede birleşir.

import { createStore, openDatabase, STORE_ASSETS } from './indexed-db.js';
import { assetSources } from './asset-catalog.js';

/** Varlık indirilemedi ve önbellekte de yok */
export class AssetError extends Error {
  constructor(message, key, cause) {
    super(message);
    this.name = 'AssetError';
    this.key = key;
    this.cause = cause;
  }
}

const KIND_BY_FORMAT = { json: 'text', text: 'text', arrayBuffer: 'binary' };

const isAbort = (err) => err?.name === 'AbortError';

/**
 * @param {object} [options]
 * @param {IDBFactory|null} [options.indexedDB]   varsayılan globalThis.indexedDB (null → bellek)
 * @param {typeof fetch} [options.fetchImpl]
 * @param {string} [options.apiBase]   '' → API'yi hiç deneme (yalnız statik)
 * @param {string} [options.staticBase]
 * @param {number} [options.ttlMs]     bu süre içinde doğrulanan kayıt ağa sorulmadan verilir
 * @param {() => number} [options.now]
 * @param {() => boolean} [options.isOnline]
 */
export function createAssetCache(options = {}) {
  const {
    indexedDB = globalThis.indexedDB,
    fetchImpl = (...a) => globalThis.fetch(...a),
    apiBase = 'api/varliklar',
    staticBase = '',
    ttlMs = 60_000,
    now = () => Date.now(),
    isOnline = () => globalThis.navigator?.onLine !== false,
  } = options;

  const store = createStore(openDatabase(indexedDB), STORE_ASSETS);
  const inflight = new Map();

  async function readRecord(key) {
    try { return (await store.get(key)) ?? null; } catch { return null; }
  }

  async function writeRecord(record) {
    try { await store.put(record); } catch { /* kota/iptal: gövde yine de çağırana verilir */ }
  }

  function describe(record, source, format) {
    const body = format === 'json' ? JSON.parse(record.body) : record.body;
    return {
      key: record.key, data: body, source, etag: record.etag ?? null,
      storedAt: record.storedAt, validatedAt: record.validatedAt, url: record.url,
    };
  }

  async function download(key, format, cached, signal) {
    const kind = KIND_BY_FORMAT[format];
    let lastError = null;
    for (const url of assetSources(key, { apiBase, staticBase })) {
      let res;
      try {
        const headers = cached?.etag ? { 'If-None-Match': cached.etag } : {};
        res = await fetchImpl(url, { headers, signal });
      } catch (err) {
        if (isAbort(err)) throw err;
        lastError = err;
        continue;
      }
      if (res.status === 304 && cached) {
        const record = { ...cached, validatedAt: now() };
        await writeRecord(record);
        return describe(record, 'revalidated', format);
      }
      if (!res.ok) { lastError = new Error(`${url}: HTTP ${res.status}`); continue; }
      const body = kind === 'binary' ? await res.arrayBuffer() : await res.text();
      if (format === 'json') {
        try { JSON.parse(body); } catch (err) { lastError = new Error(`${url}: geçersiz JSON`); continue; }
      }
      const record = {
        key, kind, body, etag: res.headers?.get?.('ETag') ?? null,
        contentType: res.headers?.get?.('Content-Type') ?? null,
        url, storedAt: now(), validatedAt: now(),
      };
      await writeRecord(record);
      return describe(record, 'network', format);
    }
    throw lastError || new Error('indirilecek adres yok');
  }

  async function loadOnce(key, format, force, signal) {
    const stored = await readRecord(key);
    const cached = stored && stored.kind === KIND_BY_FORMAT[format] ? stored : null;
    if (cached && !force && now() - cached.validatedAt < ttlMs) return describe(cached, 'cache', format);
    if (!isOnline()) {
      if (cached) return describe(cached, 'stale', format);
      throw new AssetError(`Çevrimdışı ve önbellekte yok: ${key}`, key);
    }
    try {
      return await download(key, format, cached, signal);
    } catch (err) {
      if (isAbort(err)) throw err;
      if (cached) return describe(cached, 'stale', format);
      throw new AssetError(`Varlık indirilemedi: ${key}`, key, err);
    }
  }

  /**
   * Varlığı getirir: { data, source: 'cache'|'network'|'revalidated'|'stale', etag, storedAt, ... }
   * @param {'json'|'text'|'arrayBuffer'} [opts.as]
   */
  function load(key, { as = 'json', force = false, signal } = {}) {
    const id = `${as}|${key}`;
    if (!force && inflight.has(id)) return inflight.get(id);
    const promise = loadOnce(key, as, force, signal).finally(() => inflight.delete(id));
    inflight.set(id, promise);
    return promise;
  }

  return {
    load,
    json: async (key, opts) => (await load(key, { ...opts, as: 'json' })).data,
    text: async (key, opts) => (await load(key, { ...opts, as: 'text' })).data,
    arrayBuffer: async (key, opts) => (await load(key, { ...opts, as: 'arrayBuffer' })).data,
    /** Kaydın üst bilgisi (gövdesiz) */
    async info(key) {
      const r = await readRecord(key);
      return r ? { key, etag: r.etag, storedAt: r.storedAt, validatedAt: r.validatedAt, size: r.body?.length ?? r.body?.byteLength ?? 0 } : null;
    },
    /** Birkaç anahtarı önceden indirir (hata veren anahtar diğerlerini durdurmaz) */
    prefetch: (keys, opts) => Promise.allSettled(keys.map((k) => load(k, opts))),
    remove: (key) => store.delete(key),
    clear: () => store.clear(),
    keys: async () => (await store.getAll()).map((r) => r.key),
  };
}

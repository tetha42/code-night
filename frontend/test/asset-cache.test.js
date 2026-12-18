// IndexedDB varlık önbelleği: indirme, ETag ile yeniden doğrulama, çevrimdışı, tek sürüm, geri dönüşler.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createAssetCache, AssetError } from '../public/js/storage/asset-cache.js';
import { assetSources, staticPathFor } from '../public/js/storage/asset-catalog.js';
import { DB_NAME } from '../public/js/storage/indexed-db.js';
import { createFakeIndexedDB } from './helpers/fake-indexeddb.js';
import { createFakeFetch, jsonResponse } from './helpers/fake-fetch.js';

const KEY = 'geo/yol-geometri.json';
const API = `api/varliklar/${KEY}`;

function setup(routes, opts = {}) {
  const idb = createFakeIndexedDB();
  const fetchImpl = createFakeFetch(routes);
  const clock = { t: 1000 };
  const cache = createAssetCache({ indexedDB: idb, fetchImpl, now: () => clock.t, ttlMs: 100, isOnline: () => true, ...opts });
  return { idb, fetchImpl, clock, cache };
}
const stored = (idb, key = KEY) => idb.databases.get(DB_NAME).stores.get('assets').get(key);

describe('adresler', () => {
  test('API → statik yedek sırası; seed/ → data/', () => {
    assert.deepEqual(assetSources('seed/yollar.json'), ['api/varliklar/seed/yollar.json', 'data/yollar.json']);
    assert.deepEqual(assetSources(KEY, { apiBase: '' }), [KEY]);
    assert.equal(staticPathFor('seed/hava.json'), 'data/hava.json');
  });
});

describe('indirme ve saklama', () => {
  test('ilk yükleme ağdan: gövde + ETag + zaman damgası IndexedDB\'ye yazılır', async () => {
    const { cache, idb } = setup({ [API]: jsonResponse(200, { Y01: [[1, 2]] }, { ETag: '"v1"' }) });
    const r = await cache.load(KEY);
    assert.equal(r.source, 'network');
    assert.deepEqual(r.data, { Y01: [[1, 2]] });
    const rec = stored(idb);
    assert.equal(rec.etag, '"v1"');
    assert.equal(rec.storedAt, 1000);
    assert.equal(rec.url, API);
  });

  test('taze kayıt (ttl içinde) ağa gitmeden verilir', async () => {
    const { cache, fetchImpl, clock } = setup({ [API]: jsonResponse(200, { a: 1 }, { ETag: '"v1"' }) });
    await cache.json(KEY); clock.t += 50;
    assert.equal((await cache.load(KEY)).source, 'cache');
    assert.equal(fetchImpl.calls.length, 1);
  });

  test('bayat kayıt If-None-Match ile sorulur; 304 → kayıt geçerli, validatedAt güncellenir', async () => {
    let etagSeen = null;
    const { cache, clock, idb } = setup({
      [API]: (c) => { etagSeen = c.headers['If-None-Match']; return etagSeen ? jsonResponse(304, '') : jsonResponse(200, { a: 1 }, { ETag: '"v1"' }); },
    });
    await cache.json(KEY); clock.t += 500;
    const r = await cache.load(KEY);
    assert.equal(etagSeen, '"v1"');
    assert.equal(r.source, 'revalidated');
    assert.deepEqual(r.data, { a: 1 });
    assert.equal(stored(idb).validatedAt, 1500);
    assert.equal(stored(idb).storedAt, 1000);
  });

  test('değişen içerik: yeni sürüm eskinin üstüne yazılır (anahtar başına tek kayıt)', async () => {
    let v = 1;
    const { cache, clock, idb } = setup({ [API]: () => jsonResponse(200, { v }, { ETag: `"v${v}"` }) });
    await cache.json(KEY); v = 2; clock.t += 500;
    assert.deepEqual(await cache.json(KEY), { v: 2 });
    assert.deepEqual(await cache.keys(), [KEY]);
    assert.equal(stored(idb).etag, '"v2"');
    assert.equal(idb.databases.get(DB_NAME).stores.get('assets').size, 1);
  });

  test('eşzamanlı yüklemeler tek indirmede birleşir', async () => {
    const { cache, fetchImpl } = setup({ [API]: jsonResponse(200, { a: 1 }) });
    await Promise.all([cache.json(KEY), cache.json(KEY), cache.json(KEY)]);
    assert.equal(fetchImpl.calls.length, 1);
  });

  test('force: taze kayıt olsa da ağa sorar', async () => {
    const { cache, fetchImpl } = setup({ [API]: jsonResponse(200, { a: 1 }) });
    await cache.json(KEY); await cache.json(KEY, { force: true });
    assert.equal(fetchImpl.calls.length, 2);
  });
});

describe('çevrimdışı ve yedekler', () => {
  test('API yok (404) → statik yola düşer ve oraya da kaydeder', async () => {
    const { cache, fetchImpl, idb } = setup({ [KEY]: jsonResponse(200, { s: 1 }, { ETag: '"st"' }) });
    assert.deepEqual(await cache.json(KEY), { s: 1 });
    assert.deepEqual(fetchImpl.calls.map((c) => c.url), [API, KEY]);
    assert.equal(stored(idb).url, KEY);
  });

  test('çevrimdışı: kayıt varsa bayat da olsa IndexedDB\'den verilir, ağa çıkılmaz', async () => {
    let online = true;
    const { cache, clock, fetchImpl } = setup({ [API]: jsonResponse(200, { a: 1 }) }, { isOnline: () => online });
    await cache.json(KEY); clock.t += 10_000; online = false;
    const r = await cache.load(KEY);
    assert.equal(r.source, 'stale');
    assert.deepEqual(r.data, { a: 1 });
    assert.equal(fetchImpl.calls.length, 1);
  });

  test('sunucu hatası/ağ düşmesi + kayıt var → bayat kayıt; kayıt yok → AssetError', async () => {
    let fail = false;
    const { cache, clock } = setup({ [API]: () => (fail ? new Error('down') : jsonResponse(200, { a: 1 })), [KEY]: () => new Error('down') });
    await cache.json(KEY); clock.t += 10_000; fail = true;
    assert.equal((await cache.load(KEY)).source, 'stale');
    const empty = setup({ [API]: new Error('down'), [KEY]: new Error('down') });
    await assert.rejects(empty.cache.json(KEY), AssetError);
  });

  test('çevrimdışı ve kayıt yok → AssetError', async () => {
    const { cache } = setup({}, { isOnline: () => false });
    await assert.rejects(cache.json(KEY), (e) => e instanceof AssetError && e.key === KEY);
  });

  test('bozuk JSON saklanmaz', async () => {
    const { cache, idb } = setup({ [API]: jsonResponse(200, '{bozuk'), [KEY]: jsonResponse(200, '{bozuk') });
    await assert.rejects(cache.json(KEY), AssetError);
    assert.equal(stored(idb), undefined);
  });

  test('"sayfa yenileme": yeni cache örneği aynı IndexedDB\'den okur', async () => {
    const a = setup({ [API]: jsonResponse(200, { a: 1 }, { ETag: '"v1"' }) });
    await a.cache.json(KEY);
    const reopened = createAssetCache({ indexedDB: a.idb, fetchImpl: createFakeFetch({}), isOnline: () => false });
    assert.deepEqual(await reopened.json(KEY), { a: 1 });
    assert.equal((await reopened.info(KEY)).etag, '"v1"');
  });

  test('IndexedDB yoksa bellek içi çalışır; remove/clear', async () => {
    const { cache } = setup({ [API]: jsonResponse(200, { a: 1 }) }, { indexedDB: null });
    await cache.json(KEY);
    assert.deepEqual(await cache.keys(), [KEY]);
    await cache.remove(KEY);
    assert.deepEqual(await cache.keys(), []);
  });

  test('ikili (arrayBuffer) varlık saklanır', async () => {
    const { cache } = setup({ [API]: jsonResponse(200, 'abc') });
    const buf = await cache.arrayBuffer(KEY);
    assert.equal(new TextDecoder().decode(buf), 'abc');
  });
});

// API engine: sürücü seçimi (/health yoklaması), GET tekilleştirme/bellek, yazma sonrası geçersiz kılma.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createApiEngine, API_METHODS } from '../public/js/api-engine/index.js';
import { createAssetCache } from '../public/js/storage/asset-cache.js';
import { createStateStore } from '../public/js/storage/state-store.js';
import { createFakeIndexedDB } from './helpers/fake-indexeddb.js';
import { createFakeFetch, jsonResponse, hang } from './helpers/fake-fetch.js';
import { staticSeedRoutes } from './helpers/seed-fixtures.js';

const noSleep = async () => {};
const engineWith = (routes, opts = {}) => {
  const fetchImpl = createFakeFetch(routes);
  const idb = createFakeIndexedDB();
  const engine = createApiEngine({
    fetchImpl, sleep: noSleep, probeTimeoutMs: 30, timeoutMs: 200, backoffMs: 1,
    assetCache: createAssetCache({ indexedDB: idb, fetchImpl }),
    stateStore: createStateStore({ indexedDB: idb, legacyStorage: null }),
    ...opts,
  });
  return { engine, fetchImpl };
};

describe('sürücü seçimi', () => {
  test('/health {ok:true} → remote; istekler api/ altına gider', async () => {
    const { engine, fetchImpl } = engineWith({
      'api/health': jsonResponse(200, { ok: true }),
      'api/meta': jsonResponse(200, { ilceler: ['Tatvan'] }),
    });
    assert.deepEqual(await engine.getMeta(), { ilceler: ['Tatvan'] });
    assert.equal(await engine.driverName(), 'remote');
    assert.equal(await engine.kaynakTuru(), 'sunucu');
    assert.ok(fetchImpl.calls.some((c) => c.url === 'api/meta'));
  });

  test('/health 404 → local (GitHub Pages)', async () => {
    const { engine } = engineWith(staticSeedRoutes());
    assert.equal(await engine.driverName(), 'local');
    assert.equal(await engine.kaynakTuru(), 'demo');
    assert.equal((await engine.getGraph()).kenarlar.length, 30);
  });

  test('/health ağ hatası, bozuk JSON, {ok:false} ve zaman aşımı → local', async () => {
    const cases = [
      { 'api/health': new Error('ECONNREFUSED') },
      { 'api/health': jsonResponse(200, '<html>') },
      { 'api/health': jsonResponse(200, { ok: false }) },
      { 'api/health': hang },
    ];
    for (const routes of cases) {
      const { engine } = engineWith({ ...routes, ...staticSeedRoutes() });
      assert.equal(await engine.driverName(), 'local');
    }
  });

  test("mode 'remote'/'local' yoklama yapmaz; onDriverSelected bir kez çağrılır", async () => {
    const seen = [];
    const { engine, fetchImpl } = engineWith({ 'api/meta': jsonResponse(200, {}) }, { mode: 'remote', onDriverSelected: (n) => seen.push(n) });
    await engine.getMeta(); await engine.getMeta();
    assert.deepEqual(seen, ['remote']);
    assert.ok(!fetchImpl.calls.some((c) => c.url === 'api/health'));
  });

  test('yüzey: UI\'nin kullandığı tüm yöntemler mevcut', async () => {
    const { engine } = engineWith({}, { mode: 'local' });
    for (const m of ['getGraph', 'getMeta', 'listSettlements', 'getSettlement', 'listRoads', 'getRoad',
      'setRoadStatus', 'getRoadHistory', 'getAllHistory', 'getWeather', 'getRisk', 'getRoute', 'kaynakTuru']) {
      assert.equal(typeof engine[m], 'function', m);
    }
    assert.equal(API_METHODS.length, 12);
  });
});

describe('GET tekilleştirme ve bellek', () => {
  const routes = () => ({
    'api/health': jsonResponse(200, { ok: true }),
    'api/yollar': () => jsonResponse(200, [{ id: 'Y01', durum: 'acik' }]),
    'api/yollar?durum=kapali': () => jsonResponse(200, []),
    'PATCH api/yollar/Y01/durum': () => jsonResponse(200, { yol: { id: 'Y01', durum: 'kapali' }, gecmis_kaydi: {} }),
  });
  const count = (f, url) => f.calls.filter((c) => c.url === url).length;

  test('eşzamanlı aynı GET tek istekte birleşir', async () => {
    const { engine, fetchImpl } = engineWith(routes());
    const [a, b, c] = await Promise.all([engine.listRoads(), engine.listRoads(), engine.listRoads()]);
    assert.deepEqual(a, b); assert.deepEqual(b, c);
    assert.equal(count(fetchImpl, 'api/yollar'), 1);
  });

  test('bellek: ikinci çağrı ağa gitmez; farklı parametre ayrı anahtar', async () => {
    const { engine, fetchImpl } = engineWith(routes());
    await engine.listRoads(); await engine.listRoads();
    await engine.listRoads({ durum: 'kapali' });
    assert.equal(count(fetchImpl, 'api/yollar'), 1);
    assert.equal(count(fetchImpl, 'api/yollar?durum=kapali'), 1);
  });

  test('çağırana kopya verilir: sonucu bozmak belleği bozmaz', async () => {
    const { engine } = engineWith(routes());
    (await engine.listRoads())[0].durum = 'BOZUK';
    assert.equal((await engine.listRoads())[0].durum, 'acik');
  });

  test('yazma (setRoadStatus) belleği geçersiz kılar', async () => {
    const { engine, fetchImpl } = engineWith(routes());
    await engine.listRoads();
    await engine.setRoadStatus('Y01', { durum: 'kapali', kim: 'a', gerekce: 'b' });
    await engine.listRoads();
    assert.equal(count(fetchImpl, 'api/yollar'), 2);
  });

  test('hata belleğe girmez: sonraki çağrı yeniden dener', async () => {
    let n = 0;
    const { engine, fetchImpl } = engineWith({
      'api/health': jsonResponse(200, { ok: true }),
      'api/meta': () => (++n === 1 ? jsonResponse(400, { hata: { kod: 400, mesaj: 'x' } }) : jsonResponse(200, { ok: 1 })),
    });
    await assert.rejects(engine.getMeta(), { status: 400 });
    assert.deepEqual(await engine.getMeta(), { ok: 1 });
    assert.equal(count(fetchImpl, 'api/meta'), 2);
  });

  test('memoTtlMs=0: yalnız tekilleştirme, bellek yok', async () => {
    const { engine, fetchImpl } = engineWith(routes(), { memoTtlMs: 0 });
    await engine.listRoads(); await engine.listRoads();
    assert.equal(count(fetchImpl, 'api/yollar'), 2);
  });
});

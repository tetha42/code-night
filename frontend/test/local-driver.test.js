// Yerel sürücü (tarayıcı içi): backend ile aynı biçimler, sıralar, hata kodları; durum IndexedDB'de kalıcı.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createApiEngine, NotFoundError, ValidationError } from '../public/js/api-engine/index.js';
import { createAssetCache } from '../public/js/storage/asset-cache.js';
import { createStateStore, LEGACY_STORAGE_KEY } from '../public/js/storage/state-store.js';
import { createFakeIndexedDB } from './helpers/fake-indexeddb.js';
import { createFakeFetch } from './helpers/fake-fetch.js';
import { staticSeedRoutes } from './helpers/seed-fixtures.js';

function boot(idb = createFakeIndexedDB(), legacyStorage = null) {
  const fetchImpl = createFakeFetch(staticSeedRoutes());
  const engine = createApiEngine({
    mode: 'local', fetchImpl, memoTtlMs: 0,
    assetCache: createAssetCache({ indexedDB: idb, fetchImpl, isOnline: () => true }),
    stateStore: createStateStore({ indexedDB: idb, legacyStorage }),
  });
  return { engine, idb, fetchImpl };
}
const kayit = { durum: 'kapali', kim: 'Ayşe', gerekce: 'Tipi' };

describe('okuma', () => {
  test('graf: 30 yol, uç adları dolu; meta ve filtreler', async () => {
    const { engine } = boot();
    const g = await engine.getGraph();
    assert.equal(g.kenarlar.length, 30);
    assert.ok(g.dugumler.length > 16);
    assert.ok(g.kenarlar.every((y) => y.baslangic_ad && y.bitis_ad));
    const meta = await engine.getMeta();
    assert.deepEqual(meta.durumlar, ['acik', 'riskli', 'kapali']);
    const toprak = await engine.listRoads({ tip: 'toprak' });
    assert.ok(toprak.length > 0 && toprak.every((y) => y.tip === 'toprak'));
  });

  test('yerleşim listesi: merkezler önce; nüfus sıralamasında nüfussuzlar sonda', async () => {
    const { engine } = boot();
    const list = await engine.listSettlements();
    assert.equal(list[0].tur, 'merkez');
    const byPop = await engine.listSettlements({ sirala: 'nufus', yon: 'desc' });
    assert.equal(byPop.at(-1).nufus, null);
  });

  test('getSettlement: bağlı yollar + komşular; getRisk 30 yol; getRoute hedef döner', async () => {
    const { engine } = boot();
    const s = await engine.getSettlement('K06');
    assert.ok(s.bagli_yollar.length > 0 && s.komsular.length === s.bagli_yollar.length);
    const r = await engine.getRisk('07');
    assert.equal(r.yollar.length, 30);
    assert.equal(r.saat_metni, '07:00');
    const rota = await engine.getRoute({ kaynak: 'K06', arac: '4x4', saat: '07' });
    assert.equal(rota.saat, 7);
    assert.ok('ulasilabilir' in rota);
  });

  test('tohum dosyaları IndexedDB\'ye indirildi (yalnız bir kez ağa gidildi)', async () => {
    const { engine, idb, fetchImpl } = boot();
    await engine.getGraph(); await engine.getRisk(7);
    const keys = [...idb.databases.get('kis-kalkani').stores.get('assets').keys()].sort();
    assert.deepEqual(keys, ['seed/hava.json', 'seed/yerlesimler.json', 'seed/yollar.json']);
    assert.equal(fetchImpl.calls.filter((c) => c.url === 'data/yollar.json').length, 1);
  });
});

describe('hatalar (backend ile aynı kod ve mesaj)', () => {
  test('404: yol/yerleşim yok', async () => {
    const { engine } = boot();
    await assert.rejects(engine.getRoad('Y99'), (e) => e instanceof NotFoundError && e.message === 'Yol bulunamadı: Y99');
    await assert.rejects(engine.getSettlement('Z'), (e) => e.status === 404 && /Yerleşim bulunamadı/.test(e.message));
    await assert.rejects(engine.getRoute({ kaynak: 'ZZ', saat: '07' }), NotFoundError);
  });

  test('400: geçersiz filtre/saat/durum/alan', async () => {
    const { engine } = boot();
    await assert.rejects(engine.listRoads({ durum: 'x' }), (e) => e instanceof ValidationError && /Geçersiz durum değeri: "x"/.test(e.message));
    await assert.rejects(engine.getRisk('25'), (e) => e.status === 400 && /Geçersiz saat/.test(e.message));
    await assert.rejects(engine.getRoute({ saat: '07' }), /"kaynak" parametresi zorunlu/);
    await assert.rejects(engine.setRoadStatus('Y01', { durum: 'x', kim: 'a', gerekce: 'b' }), ValidationError);
    await assert.rejects(engine.setRoadStatus('Y01', { durum: 'kapali', kim: ' ', gerekce: 'b' }), /"kim" alanı zorunludur/);
    await assert.rejects(engine.setRoadStatus('Y01', { durum: 'kapali', kim: 'a', gerekce: 'b'.repeat(501) }), /en fazla 500/);
    await assert.rejects(engine.setRoadStatus('Y99', kayit), NotFoundError);
  });
});

describe('yazma ve kalıcılık', () => {
  test('setRoadStatus: yol + geçmiş kaydı; aynı duruma geçiş 400; geçmiş en yeni üstte', async () => {
    const { engine } = boot();
    const eski = (await engine.getRoad('Y01')).durum;
    const yeni = eski === 'kapali' ? 'acik' : 'kapali';
    const r = await engine.setRoadStatus('Y01', { ...kayit, durum: yeni });
    assert.equal(r.yol.durum, yeni);
    assert.deepEqual([r.gecmis_kaydi.id, r.gecmis_kaydi.eski_durum, r.gecmis_kaydi.yeni_durum], [1, eski, yeni]);
    await assert.rejects(engine.setRoadStatus('Y01', { ...kayit, durum: yeni }), /zaten/);
    await engine.setRoadStatus('Y01', { ...kayit, durum: eski });
    const h = await engine.getRoadHistory('Y01');
    assert.deepEqual(h.map((x) => x.id), [2, 1]);
    const all = await engine.getAllHistory();
    assert.equal(all.length, 2);
    assert.ok(all[0].baslangic_ad);
  });

  test('"sayfa yenileme": durum IndexedDB\'den geri gelir; resetLocalData siler', async () => {
    const a = boot();
    await a.engine.setRoadStatus('Y02', kayit);
    const b = boot(a.idb);
    assert.equal((await b.engine.getRoad('Y02')).durum, 'kapali');
    assert.equal((await b.engine.getAllHistory()).length, 1);
    await b.engine.resetLocalData();
    const c = boot(a.idb);
    assert.equal((await c.engine.getAllHistory()).length, 0);
  });

  test('eski localStorage kaydı (demo.v1) ilk açılışta IndexedDB\'ye taşınır', async () => {
    const data = { durumlar: { Y03: 'kapali' }, gecmis: [{ id: 1, yol_id: 'Y03', kim: 'k', ne_zaman: '2027-01-15T00:00:00Z', eski_durum: 'acik', yeni_durum: 'kapali', gerekce: 'g' }], sonId: 1 };
    const store = new Map([[LEGACY_STORAGE_KEY, JSON.stringify(data)]]);
    const legacy = { getItem: (k) => store.get(k) ?? null, removeItem: (k) => store.delete(k) };
    const { engine, idb } = boot(undefined, legacy);
    assert.equal((await engine.getRoad('Y03')).durum, 'kapali');
    assert.equal(store.has(LEGACY_STORAGE_KEY), false);
    assert.equal(idb.databases.get('kis-kalkani').stores.get('state').size, 1);
  });

  test('getWeather: ilçe ve saat filtresi', async () => {
    const { engine } = boot();
    const all = await engine.getWeather();
    assert.equal(all.length, 168);
    assert.equal((await engine.getWeather({ saat: '07' })).length, 7);
  });
});

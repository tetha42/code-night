// Uzak sürücü: hata eşlemesi ({hata:{kod,mesaj}} → tipli hatalar), yeniden deneme, zaman aşımı, iptal.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createRemoteDriver } from '../public/js/api-engine/remote-driver.js';
import {
  ApiError, NotFoundError, ValidationError, NetworkError, TimeoutError, AbortedError, errorFromResponse,
} from '../public/js/api-engine/errors.js';
import { createFakeFetch, jsonResponse, hang } from './helpers/fake-fetch.js';

const driverFor = (routes, opts = {}) => {
  const fetchImpl = createFakeFetch(routes);
  const sleeps = [];
  const driver = createRemoteDriver({ fetchImpl, timeoutMs: 50, retries: 2, backoffMs: 10, sleep: async (ms) => { sleeps.push(ms); }, ...opts });
  return { driver, fetchImpl, sleeps };
};

describe('hata eşlemesi', () => {
  test('404 → NotFoundError (kod, Türkçe mesaj korunur)', async () => {
    const { driver } = driverFor({ 'api/yollar/Y99': jsonResponse(404, { hata: { kod: 404, mesaj: 'Yol bulunamadı: Y99' } }) });
    await assert.rejects(driver.getRoad('Y99'), (e) => e instanceof NotFoundError && e instanceof ApiError
      && e.status === 404 && e.kod === 404 && e.message === 'Yol bulunamadı: Y99');
  });

  test('400 → ValidationError', async () => {
    const { driver } = driverFor({ 'PATCH api/yollar/Y01/durum': jsonResponse(400, { hata: { kod: 400, mesaj: 'Geçersiz durum değeri' } }) });
    await assert.rejects(driver.setRoadStatus('Y01', { durum: 'x' }), (e) => e instanceof ValidationError && e.status === 400);
  });

  test('diğer kodlar ApiError; gövde yoksa genel mesaj', async () => {
    const { driver } = driverFor({ 'api/graf': jsonResponse(500, '') }, { retries: 0 });
    await assert.rejects(driver.getGraph(), (e) => e.constructor === ApiError && e.status === 500 && /HTTP 500/.test(e.message));
    assert.ok(errorFromResponse(409, { hata: { kod: 409, mesaj: 'm' } }) instanceof ApiError);
  });

  test('ağ hatası → NetworkError (status 0, kod AG_HATASI)', async () => {
    const { driver } = driverFor({ 'api/graf': new Error('boom') }, { retries: 0 });
    await assert.rejects(driver.getGraph(), (e) => e instanceof NetworkError && e.status === 0 && e.kod === 'AG_HATASI');
  });
});

describe('yeniden deneme / zaman aşımı / iptal', () => {
  test('GET: ağ hatasında üstel geri çekilmeyle 3 deneme', async () => {
    const { driver, fetchImpl, sleeps } = driverFor({ 'api/meta': new Error('down') });
    await assert.rejects(driver.getMeta(), NetworkError);
    assert.equal(fetchImpl.calls.length, 3);
    assert.deepEqual(sleeps, [10, 20]);
  });

  test('GET: 503 sonra 200 → başarılı', async () => {
    let n = 0;
    const { driver, fetchImpl } = driverFor({ 'api/meta': () => (++n < 3 ? jsonResponse(503, '') : jsonResponse(200, { ok: true })) });
    assert.deepEqual(await driver.getMeta(), { ok: true });
    assert.equal(fetchImpl.calls.length, 3);
  });

  test('4xx yeniden denenmez', async () => {
    const { driver, fetchImpl } = driverFor({ 'api/yollar/Y1': jsonResponse(404, { hata: { kod: 404, mesaj: 'x' } }) });
    await assert.rejects(driver.getRoad('Y1'), NotFoundError);
    assert.equal(fetchImpl.calls.length, 1);
  });

  test('yazma (PATCH) asla yeniden denenmez; gövde JSON gider', async () => {
    const { driver, fetchImpl } = driverFor({ 'PATCH api/yollar/Y01/durum': jsonResponse(503, '') });
    await assert.rejects(driver.setRoadStatus('Y01', { durum: 'kapali', kim: 'a', gerekce: 'b' }), ApiError);
    assert.equal(fetchImpl.calls.length, 1);
    assert.deepEqual(JSON.parse(fetchImpl.calls[0].body), { durum: 'kapali', kim: 'a', gerekce: 'b' });
    assert.equal(fetchImpl.calls[0].headers['Content-Type'], 'application/json');
  });

  test('zaman aşımı → TimeoutError', async () => {
    const { driver } = driverFor({ 'api/meta': hang }, { retries: 0, timeoutMs: 20 });
    await assert.rejects(driver.getMeta(), (e) => e instanceof TimeoutError && e.kod === 'ZAMAN_ASIMI');
  });

  test('çağıranın AbortSignal iptali → AbortedError, yeniden denenmez', async () => {
    const { driver, fetchImpl } = driverFor({ 'api/meta': hang }, { timeoutMs: 5000 });
    const ctl = new AbortController();
    const p = driver.getMeta({ signal: ctl.signal });
    setTimeout(() => ctl.abort(), 10);
    await assert.rejects(p, AbortedError);
    assert.equal(fetchImpl.calls.length, 1);
  });

  test('sorgu: boş parametreler düşer, değerler kodlanır', async () => {
    const { driver, fetchImpl } = driverFor({ 'api/yollar?durum=kapali': jsonResponse(200, []), 'api/yerlesimler/K 1': jsonResponse(200, {}), 'api/yerlesimler/K%201': jsonResponse(200, {}) });
    await driver.listRoads({ durum: 'kapali', tip: '', hava_bolgesi: undefined });
    await driver.getSettlement('K 1');
    assert.deepEqual(fetchImpl.calls.map((c) => c.url), ['api/yollar?durum=kapali', 'api/yerlesimler/K%201']);
  });
});

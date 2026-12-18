// =====================================================================
// Kış Kalkanı — Modül 3 çekirdek servis testleri (gerçek HTTP)
//   3.1 paylaşılan anahtar (401)   3.2 /ic/* araç uçları + gerekce_verisi
//   3.3 sayılar motordan: /ic/rota = /api/rota   3.4 /health
//   3.5 hava arızası (503) ve gövdede verilen hava (dizi / verilmemiş / null)
//   + /api/ajan/* vekili: küçük sahte ajan sunucusuyla
// Kendi geçici veritabanı + rastgele port; gerçek DB'ye ve ortam değişkenlerine
// bağlı değildir (anahtar ve ajan adresi sunucuya seçenekle verilir).
// =====================================================================
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dbAc, bossaIceAktar } from '../db.js';
import { sunucuOlustur } from '../server.js';
import { anahtarDogruMu, havaKayitlariCoz } from '../ic.js';

const ANAHTAR = 'test-anahtari-123';
let klasor, db, sunucu, taban;
let ajan, ajanTaban; // sahte ajan: gelen istekler ajanaGelen'e yazılır
let vekilSunucu, vekilTaban; // zaman aşımı 100 ms olan ikinci çekirdek
const ajanaGelen = [];

const dinle = (s) => new Promise((coz) => s.listen(0, '127.0.0.1', () => coz(`http://127.0.0.1:${s.address().port}`)));
const kapat = (s) => new Promise((coz) => s.close(coz));

// Sahte ajan: /sor gövdeyi yankılar ("bozuk" → 400, "yavas" → geç cevap, "metin" → JSON değil)
function sahteAjan() {
  return createServer((req, res) => {
    let govde = '';
    req.on('data', (p) => { govde += p; });
    req.on('end', () => {
      ajanaGelen.push({ yontem: req.method, url: req.url, anahtar: req.headers['x-servis-anahtari'], govde });
      const gonder = (kod, veri) => {
        res.writeHead(kod, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(veri));
      };
      if (req.url === '/health') return gonder(200, { ok: true, servis: 'ajan' });
      if (req.url.startsWith('/adimlar')) return gonder(200, [{ sira: 1, ad: 'soru_cozumle' }]);
      if (req.url !== '/sor') return gonder(404, { hata: { kod: 404, mesaj: 'yok' } });
      if (govde.includes('bozuk')) return gonder(400, { hata: { kod: 400, mesaj: 'soru yok' } });
      if (govde.includes('yavas')) return setTimeout(() => gonder(200, {}), 400);
      if (govde.includes('metin')) { res.writeHead(200); return res.end('<html>'); }
      return gonder(200, { soru: JSON.parse(govde).soru, cevap: 'tamam', rota: [], gerekce: [] });
    });
  });
}

before(async () => {
  klasor = mkdtempSync(join(tmpdir(), 'kiskalkani-m3-'));
  db = dbAc(join(klasor, 'test.db'));
  bossaIceAktar(db);
  ajan = sahteAjan();
  ajanTaban = await dinle(ajan);
  sunucu = sunucuOlustur(db, { servisAnahtari: ANAHTAR, ajanUrl: ajanTaban, havaArizasi: false });
  taban = await dinle(sunucu);
  vekilSunucu = sunucuOlustur(db, { servisAnahtari: ANAHTAR, ajanUrl: `${ajanTaban}/`, ajanZamanAsimiMs: 100 });
  vekilTaban = await dinle(vekilSunucu);
});

after(async () => {
  await Promise.all([kapat(sunucu), kapat(vekilSunucu), kapat(ajan)]);
  db.close();
  rmSync(klasor, { recursive: true, force: true });
});

// govde: nesne → JSON; metin → olduğu gibi. anahtar: null → başlık yok
async function istek(yontem, yol, govde, { anahtar = ANAHTAR, adres = taban } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (anahtar !== null) headers['X-Servis-Anahtari'] = anahtar;
  const secenekler = { method: yontem, headers };
  if (govde !== undefined) secenekler.body = typeof govde === 'string' ? govde : JSON.stringify(govde);
  const cevap = await fetch(adres + yol, secenekler);
  const metin = await cevap.text();
  return { durum: cevap.status, govde: metin ? JSON.parse(metin) : null };
}
const al = async (yol) => (await istek('GET', yol)).govde;
const gonder = async (yol, govde) => (await istek('POST', yol, govde)).govde;
const rota = (govde) => gonder('/ic/rota', govde);
const gerekcesiz = ({ gerekce_verisi, ...geri }) => geri;

function hataBekle(cevap, kod) {
  assert.equal(cevap.durum, kod);
  assert.equal(cevap.govde.hata.kod, kod);
  assert.ok(cevap.govde.hata.mesaj.length > 0);
}

// =====================================================================
describe('3.1 Paylaşılan anahtar', () => {
  test('anahtarsız ve yanlış anahtarla 401; 404/405 bilgisi bile sızmaz', async () => {
    for (const anahtar of [null, '', 'yanlis', `${ANAHTAR}x`, ANAHTAR.slice(0, -1)]) {
      hataBekle(await istek('GET', '/ic/yollar', undefined, { anahtar }), 401);
      hataBekle(await istek('POST', '/ic/rota', { kaynak: 'K06', arac: '4x4', saat: 10 }, { anahtar }), 401);
      hataBekle(await istek('GET', '/ic/olmayan-uc', undefined, { anahtar }), 401);
      hataBekle(await istek('GET', '/ic/rota', undefined, { anahtar }), 401);
    }
    const c = await istek('GET', '/ic/hava?saat=10', undefined, { anahtar: null });
    assert.equal(JSON.stringify(c.govde).includes('kar_cm'), false);
  });

  test('doğru anahtarla 200; anahtarla da olmayan uç 404, yanlış yöntem 405', async () => {
    assert.equal((await istek('GET', '/ic/yollar')).durum, 200);
    hataBekle(await istek('GET', '/ic/olmayan-uc'), 404);
    hataBekle(await istek('GET', '/ic/rota'), 405);
  });

  test('OPTIONS ön isteği anahtarsız 204; açık uçlar anahtar istemez', async () => {
    const c = await fetch(`${taban}/ic/rota`, { method: 'OPTIONS' });
    assert.equal(c.status, 204);
    assert.equal((await istek('GET', '/api/yollar', undefined, { anahtar: null })).durum, 200);
  });

  test('anahtar karşılaştırması: eşit/farklı/eksik', () => {
    assert.equal(anahtarDogruMu('abc', 'abc'), true);
    assert.equal(anahtarDogruMu('abd', 'abc'), false);
    assert.equal(anahtarDogruMu('abcd', 'abc'), false);
    assert.equal(anahtarDogruMu(undefined, 'abc'), false);
    assert.equal(anahtarDogruMu('', 'abc'), false);
  });
});

// =====================================================================
describe('3.4 /health ve veri uçları', () => {
  test('/health anahtarsız 200 { ok, servis: cekirdek }; /api/health aynen durur', async () => {
    const c = await istek('GET', '/health', undefined, { anahtar: null });
    assert.equal(c.durum, 200);
    assert.equal(c.govde.ok, true);
    assert.equal(c.govde.servis, 'cekirdek');
    assert.deepEqual(await al('/api/health'), { ok: true });
  });

  test('/ic/yerlesimler 23 kısa kayıt; /ic/yollar 30 yol, kayıtlı durumla', async () => {
    const yer = await al('/ic/yerlesimler');
    assert.equal(yer.length, 23);
    assert.deepEqual(Object.keys(yer[0]).sort(), ['ad', 'hastane', 'id', 'ilce', 'tur']);
    assert.deepEqual(yer.find((y) => y.id === 'K06'), { id: 'K06', ad: 'Taşlıyamaç', ilce: 'Mutki', tur: 'koy', hastane: false });
    const yollar = await al('/ic/yollar');
    assert.equal(yollar.length, 30);
    for (const alan of ['id', 'baslangic', 'bitis', 'baslangic_ad', 'bitis_ad', 'uzunluk_km', 'tip',
      'en_yuksek_rakim_m', 'hava_bolgesi', 'durum']) assert.ok(alan in yollar[0], alan);
  });
});

// =====================================================================
describe('3.5 Hava: /ic/hava ve arıza bayrağı', () => {
  test('saat=10 → 7 ilçe + saat bilgisi; saatsiz 168 kayıt; bozuk saat 400', async () => {
    const h = await al('/ic/hava?saat=10');
    assert.deepEqual([h.saat, h.saat_metni, h.zaman], [10, '10:00', '2027-01-15T10:00']);
    assert.equal(h.kayitlar.length, 7);
    assert.ok(h.kayitlar.every((k) => k.saat === 10 && typeof k.kar_cm === 'number'));
    assert.equal((await al('/ic/hava')).kayitlar.length, 168);
    hataBekle(await istek('GET', '/ic/hava?saat=24'), 400);
  });

  test('arıza açıkken /ic/hava ve havasız hesap 503; gövdede hava verilince hesap sürer', async () => {
    assert.deepEqual(await al('/ic/ariza'), { hava: false });
    const kayitlar = (await al('/ic/hava?saat=10')).kayitlar;
    assert.deepEqual(await gonder('/ic/ariza', { hava: true }), { hava: true });
    try {
      const c = await istek('GET', '/ic/hava?saat=10');
      hataBekle(c, 503);
      assert.equal(c.govde.hata.mesaj, 'Hava verisi alınamıyor.');
      hataBekle(await istek('POST', '/ic/rota', { kaynak: 'K06', arac: '4x4', saat: 10 }), 503);
      hataBekle(await istek('POST', '/ic/risk', { saat: 10 }), 503);
      const r = await rota({ kaynak: 'K06', arac: '4x4', saat: 10, hava: kayitlar });
      assert.equal(r.hedef.id, 'MUT');
      assert.equal(r.gerekce_verisi.hava_kaynagi, 'govde');
      // Açık uç aynı bayrağı gösterir; /health da
      assert.deepEqual((await istek('GET', '/api/ajan/ariza', undefined, { anahtar: null })).govde, { hava: true });
      assert.equal((await al('/health')).hava_arizasi, true);
    } finally {
      assert.deepEqual((await istek('POST', '/api/ajan/ariza', { hava: false }, { anahtar: null })).govde, { hava: false });
    }
    assert.equal((await istek('GET', '/ic/hava?saat=10')).durum, 200);
  });

  test('arıza bayrağı sunucu örneğine özel; bozuk gövde 400', async () => {
    await gonder('/ic/ariza', { hava: true });
    assert.deepEqual((await istek('GET', '/ic/ariza', undefined, { adres: vekilTaban })).govde, { hava: false });
    await gonder('/ic/ariza', { hava: false });
    for (const g of [{}, { hava: 'evet' }, { hava: 1 }, '[]', 'bozuk']) hataBekle(await istek('POST', '/ic/ariza', g), 400);
  });
});

// =====================================================================
describe('3.2/3.3 POST /ic/rota — hava kipleri', () => {
  const ORNEKLER = [
    { kaynak: 'K06', arac: '4x4', saat: 10 },
    { kaynak: 'K03', arac: '4x4', saat: 7 },
    { kaynak: 'K08', arac: '4x4', saat: 10 },
    { kaynak: 'K12', arac: 'standart', saat: 12 },
  ];

  test('hava verilmezse cevap /api/rota ile birebir aynı (+ gerekce_verisi)', async () => {
    for (const o of ORNEKLER) {
      const ic = await rota(o);
      const acik = await al(`/api/rota?kaynak=${o.kaynak}&arac=${o.arac}&saat=${o.saat}`);
      assert.deepEqual(gerekcesiz(ic), acik, o.kaynak);
      assert.equal(ic.gerekce_verisi.hava_kullanildi, true);
      assert.equal(ic.gerekce_verisi.hava_kaynagi, 'cekirdek');
    }
  });

  test('hava dizisi: aynı kayıtlar → aynı sonuç (7 kayıt da 168 kayıt da)', async () => {
    const hepsi = (await al('/ic/hava')).kayitlar;
    for (const o of ORNEKLER) {
      const saatlik = (await al(`/ic/hava?saat=${o.saat}`)).kayitlar;
      const beklenen = gerekcesiz(await rota(o));
      for (const hava of [saatlik, hepsi]) {
        const r = await rota({ ...o, hava });
        assert.deepEqual(gerekcesiz(r), beklenen, `${o.kaynak} ${hava.length}`);
        assert.equal(r.gerekce_verisi.hava_kaynagi, 'govde');
      }
    }
  });

  test('değiştirilmiş kayıt farklı sonuç: Mutki karı 35 cm → Y18 riskli, maliyet 22', async () => {
    const r = await rota({ kaynak: 'K06', arac: '4x4', saat: 10, hava: [{ ilce: 'Mutki', kar_cm: 35, ruzgar_kmh: 10, sicaklik_c: -2 }] });
    assert.deepEqual([r.hedef.id, r.maliyet, r.toplam_km], ['MUT', 22, 17]);
    const y18 = r.gerekce_verisi.rota_yollari[0];
    assert.deepEqual([y18.id, y18.skor, y18.durum], ['Y18', 3, 'riskli']);
    assert.deepEqual(y18.hava, { kar_cm: 35, ruzgar_kmh: 10, sicaklik_c: -2 });
    assert.equal(r.gerekce_verisi.rota_yollari[1].skor, 2); // Y17 asfalt, aynı bölge: yalnız kar +2
    // Kaydı verilmeyen bölge: hava etkisi yok
    const risk = await gonder('/ic/risk', { saat: 10, hava: [{ ilce: 'Mutki', kar_cm: 35, ruzgar_kmh: 10, sicaklik_c: -2 }] });
    assert.ok(risk.yollar.every((y) => (y.hava_bolgesi === 'Mutki') === (y.hava !== null)));
    assert.deepEqual(r.gerekce_verisi.engeller.map((e) => [e.id, e.neden, e.kullanilabilir]), [['Y18', 'ideal_rotada', true]]);
  });

  test('hava null → hava etkisi yok: yalnız tip + rakım (+ S4 gece), hava_kullanildi false', async () => {
    const r = await rota({ kaynak: 'K06', arac: '4x4', saat: 10, hava: null });
    assert.deepEqual([r.hedef.id, r.maliyet], ['MUT', 17]);
    assert.equal(r.gerekce_verisi.hava_kullanildi, false);
    assert.equal(r.gerekce_verisi.hava_kaynagi, 'yok');
    for (const y of r.gerekce_verisi.rota_yollari) {
      assert.equal(y.hava, null);
      assert.deepEqual([y.bilesenler.kar, y.bilesenler.ruzgar, y.bilesenler.buzlanma, y.bilesenler.camur], [0, 0, 0, 0]);
      assert.equal(y.skor, y.bilesenler.tip + y.bilesenler.rakim + y.bilesenler.gece);
    }
    // Saat 03'te hava ile ULAŞILAMAZ olan K06, havasız hesapta ulaşılabilir
    assert.equal((await rota({ kaynak: 'K06', arac: '4x4', saat: 3 })).ulasilabilir, false);
    assert.equal((await rota({ kaynak: 'K06', arac: '4x4', saat: 3, hava: null })).ulasilabilir, true);
  });
});

// =====================================================================
describe('3.2 gerekce_verisi', () => {
  test('rota_yollari sırayla tam risk kaydı; ideal rota; riskli yol ideal_rotada engel', async () => {
    const r = await rota({ kaynak: 'K08', arac: '4x4', saat: 10 });
    const g = r.gerekce_verisi;
    assert.deepEqual(r.yollar, ['Y19', 'Y18', 'Y17']);
    assert.deepEqual(g.rota_yollari.map((y) => y.id), r.yollar);
    for (const alan of ['id', 'baslangic_ad', 'bitis_ad', 'uzunluk_km', 'tip', 'en_yuksek_rakim_m', 'hava_bolgesi',
      'hava', 'skor', 'bilesenler', 'gerekceler', 'hesaplanan_durum', 'manuel_durum', 'durum']) {
      assert.ok(alan in g.rota_yollari[0], alan);
    }
    assert.deepEqual(g.ideal, { hedef: { id: 'MUT', ad: 'Mutki' }, toplam_km: g.ideal.toplam_km, yollar: ['Y20'] });
    assert.equal(g.engeller.length, 1);
    const [e] = g.engeller;
    assert.deepEqual([e.id, e.durum, e.neden, e.kullanilabilir], ['Y20', 'riskli', 'ideal_rotada', true]);
    assert.ok(e.skor >= 3 && e.skor <= 4 && e.gerekceler.length > 0);
  });

  test('ideal rota = gerçek rota ve hepsi açık → engel yok (K06 4x4 10:00)', async () => {
    const g = (await rota({ kaynak: 'K06', arac: '4x4', saat: 10 })).gerekce_verisi;
    assert.deepEqual(g.ideal.yollar, ['Y18', 'Y17']);
    assert.deepEqual(g.engeller, []);
  });

  test('ULAŞILAMAZ: K03 4x4 07:00 → sınırdaki kapalı Y09/Y10/Y12, ideal rotadaki Y08', async () => {
    const r = await rota({ kaynak: 'K03', arac: 'ambulans', saat: '07:00' });
    assert.deepEqual([r.ulasilabilir, r.sonuc, r.hedef, r.maliyet, r.arac], [false, 'ULAŞILAMAZ', null, null, '4x4']);
    assert.deepEqual(r.engelleyen_yollar.map((y) => y.id), ['Y09', 'Y10', 'Y12']);
    const g = r.gerekce_verisi;
    assert.deepEqual(g.rota_yollari, []);
    assert.ok(g.ideal && g.ideal.yollar.length > 0);
    const sinir = g.engeller.filter((e) => e.neden === 'sinirda');
    assert.deepEqual(sinir.map((e) => [e.id, e.durum, e.kullanilabilir]),
      [['Y09', 'kapali', false], ['Y10', 'kapali', false], ['Y12', 'kapali', false]]);
    assert.ok(sinir.every((e) => e.skor >= 5 || e.manuel_durum === 'kapali'));
    assert.deepEqual(g.engeller.filter((e) => e.neden === 'ideal_rotada').map((e) => e.id), ['Y08']);
    assert.equal(new Set(g.engeller.map((e) => e.id)).size, g.engeller.length);
  });
});

// =====================================================================
describe('/ic/risk ve /ic/koyler', () => {
  test('/ic/risk saat 03: 30 yol, sayılar /api/risk özetiyle aynı', async () => {
    const r = await gonder('/ic/risk', { saat: '03:00' });
    assert.deepEqual([r.saat, r.saat_metni, r.zaman, r.hava_kullanildi], [3, '03:00', '2027-01-15T03:00', true]);
    assert.equal(r.yollar.length, 30);
    assert.deepEqual(r.sayilar, { acik: 6, riskli: 9, kapali: 15 }); // S4 gece: Y26 riskli → kapali
    assert.deepEqual(r.yollar, (await al('/api/risk?saat=03')).yollar);
    const yok = await gonder('/ic/risk', { saat: 3, hava: null });
    assert.equal(yok.hava_kullanildi, false);
    assert.equal(yok.sayilar.acik + yok.sayilar.riskli + yok.sayilar.kapali, 30);
    assert.ok(yok.sayilar.kapali < 15);
  });

  test('/ic/koyler 16 köy; ulaşılamayanlar /api/rota/koyler ile aynı', async () => {
    for (const [arac, saat] of [['standart', 7], ['4x4', 3], ['4x4', 10]]) {
      const k = await gonder('/ic/koyler', { arac, saat });
      const m2 = await al(`/api/rota/koyler?arac=${arac}&saat=${saat}`);
      assert.equal(k.koyler.length, 16);
      assert.deepEqual([k.arac, k.saat, k.hava_kullanildi], [arac, saat, true]);
      assert.deepEqual(k.ozet, { toplam: 16, ulasilamayan: m2.ozet.ulasilamaz, ulasilamayan_nufus: m2.ozet.ulasilamayan_nufus });
      for (const koy of k.koyler) {
        const eski = m2.koyler.find((x) => x.koy.id === koy.id);
        assert.deepEqual([koy.ulasilabilir, koy.hedef?.id ?? null, koy.maliyet, koy.yollar],
          [eski.ulasilabilir, eski.hedef?.id ?? null, eski.maliyet, eski.yollar], koy.id);
      }
    }
    const k = await gonder('/ic/koyler', { arac: 'standart', saat: 7 });
    assert.deepEqual(Object.keys(k.koyler[0]).sort(), ['ad', 'hedef', 'id', 'ilce', 'maliyet', 'nufus', 'ulasilabilir', 'yollar']);
  });
});

// =====================================================================
describe('Hatalı girdiler', () => {
  test('/ic/rota: bilinmeyen kaynak 404 (diğer alanlar bozuk olsa bile), sonra 400', async () => {
    hataBekle(await istek('POST', '/ic/rota', { kaynak: 'K99', arac: '4x4', saat: 10 }), 404);
    hataBekle(await istek('POST', '/ic/rota', { kaynak: 'K99', arac: 'kamyon', saat: 99 }), 404);
    assert.equal((await rota({ kaynak: 'k06', arac: '4X4', saat: 10 })).kaynak.id, 'K06');
    const hatalar = [
      {}, { arac: '4x4', saat: 10 }, { kaynak: 5, arac: '4x4', saat: 10 },
      { kaynak: 'K06', saat: 10 }, { kaynak: 'K06', arac: 'kamyon', saat: 10 },
      { kaynak: 'K06', arac: '4x4' }, { kaynak: 'K06', arac: '4x4', saat: 24 }, { kaynak: 'K06', arac: '4x4', saat: '10:30' },
      { kaynak: 'K06', arac: '4x4', saat: 10, hava: 'güncel' }, { kaynak: 'K06', arac: '4x4', saat: 10, hava: {} },
      { kaynak: 'K06', arac: '4x4', saat: 10, hava: [{ ilce: 'Mutki' }] },
      { kaynak: 'K06', arac: '4x4', saat: 10, hava: [null] },
      { kaynak: 'K06', arac: '4x4', saat: 10, hava: [{ ilce: 'Mutki', kar_cm: '5', ruzgar_kmh: 0, sicaklik_c: 0 }] },
      { kaynak: 'K06', arac: '4x4', saat: 10, hava: [{ ilce: 'Mutki', saat: 30, kar_cm: 5, ruzgar_kmh: 0, sicaklik_c: 0 }] },
    ];
    for (const g of hatalar) hataBekle(await istek('POST', '/ic/rota', g), 400);
    for (const g of ['', 'bozuk', '[]', 'null']) hataBekle(await istek('POST', '/ic/rota', g), 400);
  });

  test('/ic/risk ve /ic/koyler: eksik/bozuk saat ve araç 400', async () => {
    for (const g of [{}, { saat: -1 }, { saat: 'öğlen' }, { saat: 10, hava: 7 }]) hataBekle(await istek('POST', '/ic/risk', g), 400);
    for (const g of [{ saat: 7 }, { arac: '4x4' }, { arac: 'bisiklet', saat: 7 }]) hataBekle(await istek('POST', '/ic/koyler', g), 400);
  });

  test('hava kayıtları: aynı ilçe iki kez 400; başka saatin kaydı atlanır; Türkçe harf farkı önemsiz', () => {
    const k = (ilce, saat) => ({ ilce, saat, kar_cm: 1, ruzgar_kmh: 2, sicaklik_c: 3 });
    assert.throws(() => havaKayitlariCoz([k('Mutki', 10), k('mutki', 10)], 10), /birden fazla/);
    assert.throws(() => havaKayitlariCoz(Array(501).fill(k('Mutki')), 10), /en fazla/);
    const h = havaKayitlariCoz([k('Guroymak', 10), k('Mutki', 9), { ...k('Hizan'), zaman: '2027-01-15T10:00' }], 10);
    assert.deepEqual([...h.keys()], ['guroymak', 'hizan']);
  });
});

// =====================================================================
describe('/api/ajan/* vekili (sahte ajan)', () => {
  test('POST /api/ajan/sor gövdeyi aynen, anahtarı ekleyerek iletir; cevap aynen döner', async () => {
    ajanaGelen.length = 0;
    const govde = JSON.stringify({ soru: "Saat 10:00'da Taşlıyamaç'tan ambulans çıkarsa?", saat: 10 });
    const c = await istek('POST', '/api/ajan/sor', govde, { anahtar: null });
    assert.equal(c.durum, 200);
    assert.deepEqual(c.govde, { soru: "Saat 10:00'da Taşlıyamaç'tan ambulans çıkarsa?", cevap: 'tamam', rota: [], gerekce: [] });
    assert.equal(ajanaGelen.length, 1);
    assert.deepEqual(ajanaGelen[0], { yontem: 'POST', url: '/sor', anahtar: ANAHTAR, govde });
  });

  test('ajanın hata kodu aynen; durum ve adımlar (sorgu iletilir)', async () => {
    hataBekle(await istek('POST', '/api/ajan/sor', { bozuk: true }, { anahtar: null }), 400);
    assert.deepEqual((await istek('GET', '/api/ajan/durum', undefined, { anahtar: null })).govde, { ok: true, servis: 'ajan' });
    ajanaGelen.length = 0;
    const a = await istek('GET', '/api/ajan/adimlar?son=5', undefined, { anahtar: null });
    assert.deepEqual(a.govde, [{ sira: 1, ad: 'soru_cozumle' }]);
    assert.deepEqual([ajanaGelen[0].url, ajanaGelen[0].anahtar], ['/adimlar?son=5', ANAHTAR]);
  });

  test('zaman aşımı ve JSON olmayan cevap 502 (ajan adresi sondaki / ile de çalışır)', async () => {
    const yavas = await istek('POST', '/api/ajan/sor', { soru: 'yavas' }, { adres: vekilTaban, anahtar: null });
    hataBekle(yavas, 502);
    assert.match(yavas.govde.hata.mesaj, /cevap vermedi/);
    hataBekle(await istek('POST', '/api/ajan/sor', { soru: 'metin' }, { adres: vekilTaban }), 502);
    assert.equal((await istek('GET', '/api/ajan/durum', undefined, { adres: vekilTaban })).durum, 200);
  });

  test('ajan kapalıyken 502 "Ajan servisine ulaşılamıyor."', async () => {
    const gecici = createServer();
    const bosAdres = await dinle(gecici);
    await kapat(gecici);
    const s = sunucuOlustur(db, { servisAnahtari: ANAHTAR, ajanUrl: bosAdres });
    const adres = await dinle(s);
    try {
      for (const [y, yol, g] of [['POST', '/api/ajan/sor', { soru: 'x' }], ['GET', '/api/ajan/durum'], ['GET', '/api/ajan/adimlar']]) {
        const c = await istek(y, yol, g, { adres, anahtar: null });
        hataBekle(c, 502);
        assert.equal(c.govde.hata.mesaj, 'Ajan servisine ulaşılamıyor.');
      }
    } finally {
      await kapat(s);
    }
  });
});

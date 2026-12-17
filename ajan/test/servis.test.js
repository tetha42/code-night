// =====================================================================
// Kış Kalkanı — Ajan servisi HTTP testleri (ajan/test/servis.test.js)
// Ajan gerçek bir süreç gibi rastgele portta başlar ve SAHTE çekirdeğe
// (sahte-cekirdek.js, sözleşmedeki /ic/* uçları) bağlanır. Yapay zeka kapalı.
//   ister 3.1  anahtar gönderiliyor mu, anahtarsız istek reddediliyor mu
//   ister 3.2  doğal dil → araç çağrısı → JSON { soru, cevap, rota, gerekce, hava_verisi }
//   ister 3.3  sayılar motordan: rota ve maliyet çekirdeğin cevabıyla aynı
//   ister 3.4  /health, her adım tek satır JSON log + GET /adimlar, anahtar loglanmaz
// =====================================================================
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  sahteCekirdekBaslat, ajanBaslat, istek, sor, uctakiler, klasorSil, rotaHesapla, kapaliAdres, geciciKlasor,
} from './sahte-cekirdek.js';
import { dbAc, bossaIceAktar } from '../../backend/db.js';
import { sunucuOlustur } from '../../backend/server.js';

const ANAHTAR = 'test-anahtari-cok-gizli-1234';
const ORNEK = "Saat 10:00'da Taşlıyamaç'tan ambulans çıkarsa hangi hastaneye gider, hangi yoldan?";
let sahte;
let ajan;

before(async () => {
  sahte = await sahteCekirdekBaslat({ anahtar: ANAHTAR });
  ajan = await ajanBaslat({ cekirdekUrl: sahte.url, anahtar: ANAHTAR });
});
after(async () => {
  await ajan.kapat();
  await sahte.kapat();
  klasorSil(ajan.veriKlasoru);
});
beforeEach(() => sahte.sifirla());

describe('sağlık ve kimlik doğrulama (3.1, 3.4)', () => {
  test('GET /health anahtarsız açık; çekirdek erişilebilir, yapay zeka kapalı', async () => {
    const { kod, veri } = await istek(ajan.taban, '/health');
    assert.equal(kod, 200);
    assert.equal(veri.ok, true);
    assert.equal(veri.servis, 'ajan');
    assert.equal(veri.cekirdek, 'erisilebilir');
    assert.equal(veri.yapay_zeka, 'kapali');
  });

  test('/sor anahtarsız ve yanlış anahtarla 401', async () => {
    assert.equal((await sor(ajan.taban, undefined, ORNEK)).kod, 401);
    const yanlis = await sor(ajan.taban, 'yanlis', ORNEK);
    assert.equal(yanlis.kod, 401);
    assert.match(yanlis.veri.hata.mesaj, /X-Servis-Anahtari/);
    assert.equal((await istek(ajan.taban, '/adimlar')).kod, 401);
  });

  test('ajan çekirdeğe giden HER istekte paylaşılan anahtarı gönderir', async () => {
    await sor(ajan.taban, ANAHTAR, ORNEK);
    const ic = sahte.istekler.filter((i) => i.yol.startsWith('/ic/'));
    assert.ok(ic.length >= 2);
    for (const i of ic) assert.equal(i.anahtar, ANAHTAR, i.yol);
  });
});

describe('POST /sor — görev örneği (3.2, 3.3)', () => {
  test('cevap biçimi: beş zorunlu alan ve motorun sayıları', async () => {
    const { kod, veri } = await sor(ajan.taban, ANAHTAR, ORNEK);
    assert.equal(kod, 200);
    for (const alan of ['soru', 'cevap', 'rota', 'gerekce', 'hava_verisi']) assert.ok(alan in veri, alan);
    assert.equal(veri.soru, ORNEK);
    assert.match(veri.cevap, /^Mutki, 17 birim maliyetle ulaşılır/);
    assert.deepEqual(veri.rota, ['Y18', 'Y17']);
    assert.ok(Array.isArray(veri.gerekce) && veri.gerekce.length >= 2);
    assert.equal(veri.hava_verisi, 'güncel');
    assert.equal(veri.niyet, 'rota');
    assert.equal(veri.gerekce_yazari, 'sablon');
    assert.deepEqual(veri.cozumleme.kaynak, { id: 'K06', ad: 'Taşlıyamaç' });
    assert.equal(veri.cozumleme.yontem, 'kural');
    // Sayılar motordan: aynı girdiyle çekirdeğin kendi hesabı
    const motor = rotaHesapla('K06', '4x4', 10);
    assert.equal(veri.sonuc.maliyet, motor.maliyet);
    assert.equal(veri.sonuc.toplam_km, motor.toplam_km);
    assert.deepEqual(veri.rota, motor.yollar);
  });

  test('hava ayrı araçla alınır ve rota çağrısına GÖVDEDE verilir (saat alanları çıkarılmış)', async () => {
    await sor(ajan.taban, ANAHTAR, ORNEK);
    assert.equal(uctakiler(sahte, '/ic/hava').length, 1);
    const [rota] = uctakiler(sahte, '/ic/rota');
    assert.deepEqual({ ...rota.govde, hava: undefined }, { kaynak: 'K06', arac: '4x4', saat: 10, hava: undefined });
    assert.equal(rota.govde.hava.length, 7);
    for (const k of rota.govde.hava) assert.deepEqual(Object.keys(k).sort(), ['ilce', 'kar_cm', 'ruzgar_kmh', 'sicaklik_c']);
  });

  test('soruda saat yoksa gövdedeki saat kullanılır ve varsayımda söylenir', async () => {
    const { veri } = await sor(ajan.taban, ANAHTAR, "Sarıçiçek'ten ambulans hangi hastaneye gider?", 10);
    assert.equal(veri.cozumleme.saat, 10);
    assert.deepEqual(veri.rota, ['Y19', 'Y18', 'Y17']);
    assert.ok(veri.cozumleme.varsayimlar.some((v) => v.includes('10:00')));
    assert.ok(veri.gerekce.some((g) => g.startsWith('Varsayım:')));
  });

  test('ULAŞILAMAZ: rota boş, gerekçe hangi yolların kapalı olduğunu söyler', async () => {
    const { veri } = await sor(ajan.taban, ANAHTAR, "Çatakbaşı'ndan saat 7'de ambulans hangi hastaneye gider?");
    assert.match(veri.cevap, /^ULAŞILAMAZ/);
    assert.deepEqual(veri.rota, []);
    assert.equal(veri.sonuc.ulasilabilir, false);
    assert.ok(veri.gerekce.some((g) => g.startsWith('Y12') && g.includes('elle kapatıldı')));
  });

  test('diğer niyetler: kapalı yollar, yol durumu, ulaşılamayan köyler', async () => {
    const k = await sor(ajan.taban, ANAHTAR, "Saat 7'de hangi yollar kapalı?");
    assert.equal(k.veri.niyet, 'kapali_yollar');
    assert.ok(k.veri.cevap.includes(`${k.veri.sonuc.sayilar.kapali} yol kapalı`));
    const y = await sor(ajan.taban, ANAHTAR, "Y12 saat 5'te açık mı?");
    assert.equal(y.veri.niyet, 'yol_durumu');
    assert.match(y.veri.cevap, /KAPALI/);
    const kv = await sor(ajan.taban, ANAHTAR, "Saat 10'da standart araçla hangi köyler hastaneye ulaşamıyor?");
    assert.equal(kv.veri.niyet, 'ulasilamayan_koyler');
    assert.deepEqual(kv.veri.sonuc.ulasilamayan, ['K03', 'K04', 'K08', 'K10', 'K12', 'K15', 'K16']);
  });

  test('anlaşılamayan soru: 200, yardım metni, motor çağrılmaz', async () => {
    const { kod, veri } = await sor(ajan.taban, ANAHTAR, 'Bugün hava nasıl, kahve içelim mi?');
    assert.equal(kod, 200);
    assert.equal(veri.niyet, 'anlasilamadi');
    assert.deepEqual([veri.rota, veri.gerekce], [[], []]);
    assert.match(veri.cevap, /Örnek:/);
    assert.match(veri.hava_verisi, /^kullanılmadı/);
    assert.equal(uctakiler(sahte, '/ic/rota').length + uctakiler(sahte, '/ic/hava').length, 0);
  });
});

describe('gövde doğrulama ve HTTP ayrıntıları', () => {
  test('bozuk JSON, soru yok, boş soru, geçersiz saat → 400', async () => {
    const bozuk = await istek(ajan.taban, '/sor', { yontem: 'POST', anahtar: ANAHTAR, ham: '{soru:' });
    assert.equal(bozuk.kod, 400);
    assert.match(bozuk.veri.hata.mesaj, /JSON/);
    assert.equal((await istek(ajan.taban, '/sor', { yontem: 'POST', anahtar: ANAHTAR, govde: {} })).kod, 400);
    assert.equal((await istek(ajan.taban, '/sor', { yontem: 'POST', anahtar: ANAHTAR, govde: { soru: '  ' } })).kod, 400);
    assert.equal((await istek(ajan.taban, '/sor', { yontem: 'POST', anahtar: ANAHTAR, govde: [] })).kod, 400);
    assert.equal((await sor(ajan.taban, ANAHTAR, ORNEK, 25)).kod, 400);
    assert.equal((await sor(ajan.taban, ANAHTAR, 'x'.repeat(501))).kod, 400);
    assert.equal((await sor(ajan.taban, ANAHTAR, ORNEK, '10:00')).kod, 200);
  });

  test('yanlış yöntem 405, bilinmeyen yol 404, OPTIONS 204 + CORS', async () => {
    assert.equal((await istek(ajan.taban, '/sor', { anahtar: ANAHTAR })).kod, 405);
    assert.equal((await istek(ajan.taban, '/yok')).kod, 404);
    const o = await istek(ajan.taban, '/sor', { yontem: 'OPTIONS' });
    assert.equal(o.kod, 204);
    assert.equal(o.basliklar.get('access-control-allow-origin'), '*');
    assert.match(o.basliklar.get('access-control-allow-headers'), /X-Servis-Anahtari/);
  });
});

describe('adım logu (3.4)', () => {
  test('her adım tek satır JSON; zorunlu adımlar sırayla; cevapta ve /adimlar\'da aynı', async () => {
    const once = ajan.loglar.length;
    const { veri } = await sor(ajan.taban, ANAHTAR, ORNEK);
    const satirlar = ajan.loglar.slice(once).map((s) => JSON.parse(s)).filter((k) => k.izleme === veri.izleme);
    const adlar = satirlar.map((k) => k.ad);
    const beklenen = ['soru_alindi', 'cozumleme', 'arac:hava_getir', 'arac:rota_hesapla', 'gerekce_yazimi', 'sayi_denetimi', 'cevap'];
    let son = -1;
    for (const ad of beklenen) {
      const yer = adlar.indexOf(ad);
      assert.ok(yer > son, `${ad} sırası (${adlar.join(' → ')})`);
      son = yer;
    }
    for (const k of satirlar) {
      for (const alan of ['zaman', 'izleme', 'sira', 'ad', 'sure_ms']) assert.ok(alan in k, `${k.ad}.${alan}`);
    }
    assert.deepEqual(veri.adimlar.map((a) => a.ad), adlar);
    assert.deepEqual(satirlar.map((k) => k.sira), adlar.map((_, i) => i + 1));
    const soruAdimi = satirlar.find((k) => k.ad === 'soru_alindi');
    assert.equal(soruAdimi.soru, ORNEK); // soru metni loglanır
    const rotaAdimi = satirlar.find((k) => k.ad === 'arac:rota_hesapla');
    assert.deepEqual(rotaAdimi.ozet.yollar, ['Y18', 'Y17']); // araç çıktısının özeti
    assert.equal(rotaAdimi.girdi.kaynak, 'K06'); // araç girdisi

    const { kod, veri: liste } = await istek(ajan.taban, '/adimlar?son=500', { anahtar: ANAHTAR });
    assert.equal(kod, 200);
    assert.ok(liste.adimlar.filter((k) => k.izleme === veri.izleme).length === adlar.length);
    assert.equal((await istek(ajan.taban, '/adimlar?son=0', { anahtar: ANAHTAR })).kod, 400);
  });

  test('anahtar ASLA loglanmaz (stdout ve /adimlar)', async () => {
    await sor(ajan.taban, ANAHTAR, ORNEK);
    await sor(ajan.taban, ANAHTAR, `${ANAHTAR} Taşlıyamaç'tan saat 10`); // soruya yazılsa bile
    for (const satir of ajan.loglar) assert.ok(!satir.includes(ANAHTAR), satir.slice(0, 120));
    const { veri } = await istek(ajan.taban, '/adimlar?son=500', { anahtar: ANAHTAR });
    assert.ok(!JSON.stringify(veri).includes(ANAHTAR));
  });

  test('açılışta geliştirme anahtarı uyarısı yalnız varsayılan anahtarda verilir', () => {
    const olaylar = ajan.loglar.map((s) => JSON.parse(s)).filter((k) => k.izleme === 'servis');
    assert.ok(olaylar.some((k) => k.ad === 'baslangic'));
    assert.ok(!olaylar.some((k) => k.ad === 'uyari'));
  });
});

describe('eşzamanlılık ve izleme kimliği', () => {
  test('aynı anda gelen sorular karışmaz; her birinin kendi izleme kimliği var', async () => {
    const sorular = ["Taşlıyamaç'tan saat 10", "Sarıçiçek'ten saat 10", "Çatakbaşı'ndan saat 7", "Saat 7'de hangi yollar kapalı?"];
    const cevaplar = await Promise.all(sorular.map((q) => sor(ajan.taban, ANAHTAR, q)));
    const izler = new Set(cevaplar.map((c) => c.veri.izleme));
    assert.equal(izler.size, sorular.length);
    assert.deepEqual(cevaplar[0].veri.rota, ['Y18', 'Y17']);
    assert.deepEqual(cevaplar[1].veri.rota, ['Y19', 'Y18', 'Y17']);
    for (const c of cevaplar) assert.ok(c.veri.adimlar.every((a, i) => a.sira === i + 1));
  });

  test('X-Izleme başlığı verilirse izleme kimliği olarak kullanılır', async () => {
    const cevap = await fetch(`${ajan.taban}/sor`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Servis-Anahtari': ANAHTAR, 'X-Izleme': 'deneme-42' },
      body: JSON.stringify({ soru: ORNEK }),
    });
    assert.equal((await cevap.json()).izleme, 'deneme-42');
  });
});

// =====================================================================
// UÇTAN UCA — GERÇEK çekirdek (backend/server.js, geçici veritabanı) ile
// tarayıcının yolu: çekirdek /api/ajan/sor → ajan /sor → çekirdek /ic/*
// =====================================================================
describe('gerçek çekirdekle uçtan uca (vekil zinciri)', () => {
  let klasor;
  let db;
  let cekirdek;
  let cekirdekUrl;
  let gercekAjan;

  before(async () => {
    klasor = geciciKlasor();
    db = dbAc(join(klasor, 'e2e.db'));
    bossaIceAktar(db);
    cekirdekUrl = await kapaliAdres(); // boş bir port ayır
    gercekAjan = await ajanBaslat({ cekirdekUrl, anahtar: ANAHTAR });
    cekirdek = sunucuOlustur(db, { servisAnahtari: ANAHTAR, ajanUrl: gercekAjan.taban });
    await new Promise((c) => cekirdek.listen(Number(new URL(cekirdekUrl).port), '127.0.0.1', c));
  });
  after(async () => {
    await gercekAjan.kapat();
    cekirdek.closeAllConnections?.();
    await new Promise((c) => cekirdek.close(c));
    db.close();
    klasorSil(klasor);
    klasorSil(gercekAjan.veriKlasoru);
  });

  test('görev sorusu tarayıcı yolundan: Mutki, Y18 → Y17, maliyet 17', async () => {
    const { kod, veri } = await istek(cekirdekUrl, '/api/ajan/sor', { yontem: 'POST', govde: { soru: ORNEK } });
    assert.equal(kod, 200);
    assert.deepEqual(veri.rota, ['Y18', 'Y17']);
    assert.equal(veri.sonuc.maliyet, 17);
    assert.equal(veri.hava_verisi, 'güncel');
  });

  test('K08: ideal Y20 riskli olduğu için başka rota; K03 saat 7 ULAŞILAMAZ', async () => {
    const a = await istek(cekirdekUrl, '/api/ajan/sor', { yontem: 'POST', govde: { soru: "Sarıçiçek'ten saat 10'da ambulans" } });
    assert.deepEqual(a.veri.rota, ['Y19', 'Y18', 'Y17']);
    assert.ok(a.veri.gerekce.some((g) => g.startsWith('Y20') && g.includes('riskli')));
    const b = await istek(cekirdekUrl, '/api/ajan/sor', { yontem: 'POST', govde: { soru: "Çatakbaşı'ndan saat 7'de ambulans" } });
    assert.match(b.veri.cevap, /^ULAŞILAMAZ/);
    assert.ok(b.veri.gerekce.some((g) => g.startsWith('Y12') && g.includes('elle kapatıldı')));
  });

  test('hava kesintisi benzetimi (/api/ajan/ariza) → son bilinen veriyle cevap', async () => {
    await istek(cekirdekUrl, '/api/ajan/sor', { yontem: 'POST', govde: { soru: ORNEK } }); // önbellek dolsun
    assert.equal((await istek(cekirdekUrl, '/api/ajan/ariza', { yontem: 'POST', govde: { hava: true } })).veri.hava, true);
    const { kod, veri } = await istek(cekirdekUrl, '/api/ajan/sor', { yontem: 'POST', govde: { soru: ORNEK } });
    await istek(cekirdekUrl, '/api/ajan/ariza', { yontem: 'POST', govde: { hava: false } });
    assert.equal(kod, 200);
    assert.match(veri.hava_verisi, /^son bilinen \(10:00 verisi/);
    assert.deepEqual(veri.rota, ['Y18', 'Y17']);
  });

  test('/api/ajan/durum ve /api/ajan/adimlar vekilleri çalışır', async () => {
    const d = await istek(cekirdekUrl, '/api/ajan/durum');
    assert.equal(d.veri.servis, 'ajan');
    assert.equal(d.veri.cekirdek, 'erisilebilir');
    const a = await istek(cekirdekUrl, '/api/ajan/adimlar?son=5');
    assert.equal(a.kod, 200);
    assert.equal(a.veri.adimlar.length, 5);
  });
});
